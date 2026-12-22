const encoder = new TextEncoder();

function bytesToHex(bytes) {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex) {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || /[^0-9a-f]/i.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function hmacSha256(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return new Uint8Array(signature);
}

function timingSafeEqual(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function signedPayload(timestamp, rawBody) {
  return `${timestamp}.${rawBody}`;
}

export async function hmacSha256Hex(secret, message) {
  return bytesToHex(await hmacSha256(secret, message));
}

export async function signWebhookBody(secret, rawBody, timestamp = Math.floor(Date.now() / 1000)) {
  const t = String(timestamp);
  const v1 = await hmacSha256Hex(secret, signedPayload(t, rawBody));
  return {
    timestamp: t,
    signature: v1,
    header: `t=${t},v1=${v1}`,
  };
}

export function parseSignatureHeader(header) {
  if (typeof header !== "string" || header.trim() === "") return null;
  const parts = Object.create(null);
  for (const piece of header.split(",")) {
    const idx = piece.indexOf("=");
    if (idx <= 0) return null;
    const key = piece.slice(0, idx).trim();
    const value = piece.slice(idx + 1).trim();
    if (!key || !value) return null;
    parts[key] = value;
  }
  if (!parts.t || !parts.v1) return null;
  if (!/^\d+$/.test(parts.t)) return null;
  return { t: parts.t, v1: parts.v1 };
}

export async function verifyWebhookSignature(
  secret,
  header,
  rawBody,
  { now = Math.floor(Date.now() / 1000), toleranceSec = 300 } = {},
) {
  const parsed = parseSignatureHeader(header);
  if (!parsed) return false;
  const age = Math.abs(now - Number(parsed.t));
  if (!Number.isFinite(age) || age > toleranceSec) return false;
  const expected = await hmacSha256(secret, signedPayload(parsed.t, rawBody));
  const actual = hexToBytes(parsed.v1);
  if (!actual) return false;
  return timingSafeEqual(expected, actual);
}
