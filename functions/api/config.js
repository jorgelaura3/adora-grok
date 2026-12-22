import { json, isMockMode } from "../_lib/http.js";
import { isTurnstileEnabled } from "../_lib/turnstile.js";

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "GET") {
    return json({ error: "Method not allowed." }, 405);
  }

  const mock = isMockMode(env);
  return json({
    mock,
    // Empty when Turnstile is disabled (TURNSTILE_ENABLED is not "1" or keys are missing).
    turnstileSiteKey:
      mock || !isTurnstileEnabled(env) ? "" : env.TURNSTILE_SITE_KEY,
  });
}
