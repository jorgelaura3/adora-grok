import { afterEach, describe, expect, it, vi } from "vitest";
import { isTurnstileEnabled } from "../functions/_lib/turnstile.js";
import { onRequest as configRequest } from "../functions/api/config.js";
import { onRequest as requestHandler } from "../functions/api/request.js";

const keys = {
  TURNSTILE_SECRET_KEY: "secret",
  TURNSTILE_SITE_KEY: "0xsitekey",
};

function getConfig(env) {
  return configRequest({
    request: new Request("https://example.com/api/config"),
    env,
  });
}

function postRequest(env, body) {
  return requestHandler({
    request: new Request("https://example.com/api/request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    env,
    waitUntil() {},
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("isTurnstileEnabled", () => {
  it("is off unless TURNSTILE_ENABLED is \"1\" and both keys are set", () => {
    expect(isTurnstileEnabled({})).toBe(false);
    expect(isTurnstileEnabled(keys)).toBe(false);
    expect(isTurnstileEnabled({ ...keys, TURNSTILE_ENABLED: "true" })).toBe(false);
    expect(isTurnstileEnabled({ TURNSTILE_ENABLED: "1" })).toBe(false);
    expect(
      isTurnstileEnabled({ TURNSTILE_ENABLED: "1", TURNSTILE_SITE_KEY: "0xsitekey" }),
    ).toBe(false);
    expect(isTurnstileEnabled({ ...keys, TURNSTILE_ENABLED: "1" })).toBe(true);
  });
});

describe("GET /api/config", () => {
  it("returns an empty site key when Turnstile is disabled", async () => {
    const res = await getConfig(keys);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ mock: false, turnstileSiteKey: "" });
  });

  it("returns the site key when Turnstile is enabled", async () => {
    const res = await getConfig({ ...keys, TURNSTILE_ENABLED: "1" });
    expect(await res.json()).toEqual({ mock: false, turnstileSiteKey: "0xsitekey" });
  });

  it("returns an empty site key in mock mode", async () => {
    const res = await getConfig({ ...keys, TURNSTILE_ENABLED: "1", MOCK_WEBHOOK: "1" });
    expect(await res.json()).toEqual({ mock: true, turnstileSiteKey: "" });
  });
});

describe("POST /api/request Turnstile gate", () => {
  it("does not require a token when Turnstile is disabled", async () => {
    // No R2 credentials, so the handler stops at 502 after the Turnstile gate.
    const res = await postRequest(keys, { prompt: "a red kite" });
    expect(res.status).toBe(502);
  });

  it("rejects a missing token when Turnstile is enabled", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const res = await postRequest({ ...keys, TURNSTILE_ENABLED: "1" }, { prompt: "a red kite" });
    expect(res.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("accepts a verified token when Turnstile is enabled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 })),
    );
    const res = await postRequest(
      { ...keys, TURNSTILE_ENABLED: "1" },
      { prompt: "a red kite", turnstileToken: "tok" },
    );
    expect(res.status).toBe(502);
  });
});
