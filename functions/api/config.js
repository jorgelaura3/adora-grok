import { json, isMockMode } from "../_lib/http.js";

// Public Turnstile site key for adora-grok.pages.dev. Safe to ship to the browser.
export const DEFAULT_TURNSTILE_SITE_KEY = "0x4AAAAAAG8L6pvCvNf87Ju5";

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "GET") {
    return json({ error: "Method not allowed." }, 405);
  }

  const mock = isMockMode(env);
  return json({
    mock,
    turnstileSiteKey: mock
      ? ""
      : env.TURNSTILE_SITE_KEY || DEFAULT_TURNSTILE_SITE_KEY,
  });
}
