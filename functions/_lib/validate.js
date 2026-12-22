export const UUID_V4_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const PROMPT_MIN = 1;
export const PROMPT_MAX = 500;

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F]/g;

export function isUuidV4(value) {
  return typeof value === "string" && UUID_V4_RE.test(value);
}

export function sanitizePrompt(raw) {
  if (typeof raw !== "string") return "";
  return raw.replace(CONTROL_CHARS_RE, "").trim();
}

export function validatePrompt(raw) {
  if (typeof raw !== "string") {
    return { ok: false, error: "Prompt is required." };
  }
  const prompt = sanitizePrompt(raw);
  if (prompt.length < PROMPT_MIN) {
    return { ok: false, error: "Prompt must be between 1 and 500 characters." };
  }
  if (prompt.length > PROMPT_MAX) {
    return { ok: false, error: "Prompt must be between 1 and 500 characters." };
  }
  return { ok: true, prompt };
}
