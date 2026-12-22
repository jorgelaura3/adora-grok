import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  hmacSha256Hex,
  parseSignatureHeader,
  signWebhookBody,
  signedPayload,
  verifyWebhookSignature,
} from "../functions/_lib/sign.js";

const SECRET = "whsec_test_secret";
const BODY = JSON.stringify({
  job_id: "550e8400-e29b-41d4-a716-446655440000",
  prompt: "a kite",
});

describe("webhook HMAC", () => {
  it("matches Node's HMAC-SHA256 hex digest", async () => {
    const message = signedPayload("1710000000", BODY);
    const expected = createHmac("sha256", SECRET).update(message).digest("hex");
    await expect(hmacSha256Hex(SECRET, message)).resolves.toBe(expected);
  });

  it("builds a Stripe-style X-Signature header", async () => {
    const signed = await signWebhookBody(SECRET, BODY, 1710000000);
    expect(signed.header).toMatch(/^t=1710000000,v1=[0-9a-f]{64}$/);
    const expected = createHmac("sha256", SECRET)
      .update(`1710000000.${BODY}`)
      .digest("hex");
    expect(signed.signature).toBe(expected);
  });

  it("parses and verifies a valid header", async () => {
    const signed = await signWebhookBody(SECRET, BODY, 1710000000);
    expect(parseSignatureHeader(signed.header)).toEqual({
      t: "1710000000",
      v1: signed.signature,
    });
    await expect(
      verifyWebhookSignature(SECRET, signed.header, BODY, {
        now: 1710000000,
      }),
    ).resolves.toBe(true);
  });

  it("rejects a tampered body, wrong secret, or stale timestamp", async () => {
    const signed = await signWebhookBody(SECRET, BODY, 1710000000);
    await expect(
      verifyWebhookSignature(SECRET, signed.header, `${BODY} `, {
        now: 1710000000,
      }),
    ).resolves.toBe(false);
    await expect(
      verifyWebhookSignature("other", signed.header, BODY, { now: 1710000000 }),
    ).resolves.toBe(false);
    await expect(
      verifyWebhookSignature(SECRET, signed.header, BODY, {
        now: 1710000000 + 301,
      }),
    ).resolves.toBe(false);
    expect(parseSignatureHeader("nope")).toBeNull();
  });
});
