import { json, isMockMode } from "../_lib/http.js";
import { completeMockJob } from "../_lib/mock.js";
import { hasR2Credentials, presignPutUrl } from "../_lib/r2.js";
import { signWebhookBody } from "../_lib/sign.js";
import { isTurnstileEnabled, verifyTurnstile } from "../_lib/turnstile.js";
import { validatePrompt } from "../_lib/validate.js";

const WEBHOOK_TIMEOUT_MS = 10_000;

async function postWebhook(url, rawBody, signatureHeader) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Signature": signatureHeader,
      },
      body: rawBody,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "Request body must be JSON." }, 400);
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return json({ error: "Request body must be JSON." }, 400);
  }

  const promptCheck = validatePrompt(payload.prompt);
  if (!promptCheck.ok) {
    return json({ error: promptCheck.error }, 400);
  }

  const mock = isMockMode(env);

  if (!mock && isTurnstileEnabled(env)) {
    const token = payload.turnstileToken;
    const ip = request.headers.get("CF-Connecting-IP") || undefined;
    const ok = await verifyTurnstile(env.TURNSTILE_SECRET_KEY, token, ip);
    if (!ok) {
      return json({ error: "Turnstile verification failed." }, 403);
    }
  }

  const jobId = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  if (mock) {
    context.waitUntil(completeMockJob(env, request, jobId, promptCheck.prompt));
    return json({ job_id: jobId, status: "processing" }, 202);
  }

  if (!hasR2Credentials(env)) {
    return json({ error: "Video service unavailable, try again" }, 502);
  }
  if (!env.GROK_BOT_WEBHOOK_URL || !env.GROK_BOT_SIGNING_SECRET) {
    return json({ error: "Video service unavailable, try again" }, 502);
  }

  let uploadUrl;
  let errorUrl;
  try {
    uploadUrl = await presignPutUrl(env, `${jobId}.mp4`, "video/mp4");
    errorUrl = await presignPutUrl(env, `${jobId}.error.json`, "application/json");
  } catch {
    return json({ error: "Video service unavailable, try again" }, 502);
  }

  const webhookBody = JSON.stringify({
    job_id: jobId,
    prompt: promptCheck.prompt,
    upload_url: uploadUrl,
    error_url: errorUrl,
    created_at: createdAt,
  });

  const signed = await signWebhookBody(env.GROK_BOT_SIGNING_SECRET, webhookBody);

  let webhookResponse;
  try {
    webhookResponse = await postWebhook(
      env.GROK_BOT_WEBHOOK_URL,
      webhookBody,
      signed.header,
    );
  } catch {
    return json({ error: "Video service unavailable, try again" }, 502);
  }

  if (!webhookResponse.ok) {
    return json({ error: "Video service unavailable, try again" }, 502);
  }

  return json({ job_id: jobId, status: "processing" }, 202);
}
