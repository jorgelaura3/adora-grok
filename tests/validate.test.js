import { describe, expect, it } from "vitest";
import {
  isUuidV4,
  sanitizePrompt,
  validatePrompt,
} from "../functions/_lib/validate.js";

describe("isUuidV4", () => {
  it("accepts a lowercase UUID v4", () => {
    expect(isUuidV4("550e8400-e29b-41d4-a716-446655440000")).toBe(true);
  });

  it("accepts uppercase hex", () => {
    expect(isUuidV4("550E8400-E29B-41D4-A716-446655440000")).toBe(true);
  });

  it("rejects non-v4 UUIDs and junk", () => {
    expect(isUuidV4("550e8400-e29b-11d4-a716-446655440000")).toBe(false);
    expect(isUuidV4("not-a-uuid")).toBe(false);
    expect(isUuidV4("")).toBe(false);
    expect(isUuidV4(null)).toBe(false);
  });
});

describe("validatePrompt", () => {
  it("trims and accepts a normal prompt", () => {
    expect(validatePrompt("  a red kite over the sea  ")).toEqual({
      ok: true,
      prompt: "a red kite over the sea",
    });
  });

  it("strips control characters", () => {
    expect(sanitizePrompt("hello\u0000\nworld\u007F")).toBe("helloworld");
    expect(validatePrompt("ok\u0001 prompt")).toEqual({
      ok: true,
      prompt: "ok prompt",
    });
  });

  it("rejects empty, missing, and overlong prompts", () => {
    expect(validatePrompt("").ok).toBe(false);
    expect(validatePrompt("   ").ok).toBe(false);
    expect(validatePrompt(null).ok).toBe(false);
    expect(validatePrompt("x".repeat(501)).ok).toBe(false);
    expect(validatePrompt("x".repeat(500)).ok).toBe(true);
  });
});
