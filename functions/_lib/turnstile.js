const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function verifyTurnstile(secret, token, remoteIp) {
  if (!secret || typeof token !== "string" || token.trim() === "") {
    return false;
  }
  const body = new URLSearchParams();
  body.set("secret", secret);
  body.set("response", token);
  if (remoteIp) body.set("remoteip", remoteIp);

  const response = await fetch(SITEVERIFY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) return false;
  const result = await response.json();
  return result?.success === true;
}

// Turnstile is optional: it is enforced only when TURNSTILE_ENABLED is "1"
// and both the secret key and the site key are configured.
export function isTurnstileEnabled(env) {
  return (
    String(env?.TURNSTILE_ENABLED ?? "").trim() === "1" &&
    Boolean(env?.TURNSTILE_SECRET_KEY) &&
    Boolean(env?.TURNSTILE_SITE_KEY)
  );
}
