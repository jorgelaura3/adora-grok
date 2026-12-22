import { json, isMockMode } from "../_lib/http.js";

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "GET") {
    return json({ error: "Method not allowed." }, 405);
  }

  const mock = isMockMode(env);
  return json({
    mock,
    turnstileSiteKey: mock ? "" : env.TURNSTILE_SITE_KEY || "",
  });
}
