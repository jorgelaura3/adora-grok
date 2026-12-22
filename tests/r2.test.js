import { describe, expect, it } from "vitest";
import {
  downloadFilename,
  presignGetUrl,
  presignPutUrl,
  r2ObjectUrl,
} from "../functions/_lib/r2.js";

const env = {
  R2_ACCOUNT_ID: "abc123account",
  R2_ACCESS_KEY_ID: "AKIAEXAMPLE",
  R2_SECRET_ACCESS_KEY: "secretExampleKey",
  R2_BUCKET_NAME: "grok-videos",
};

const jobId = "550e8400-e29b-41d4-a716-446655440000";

describe("R2 URL helpers", () => {
  it("builds the S3-style object URL", () => {
    expect(r2ObjectUrl(env.R2_ACCOUNT_ID, env.R2_BUCKET_NAME, `${jobId}.mp4`)).toBe(
      `https://abc123account.r2.cloudflarestorage.com/grok-videos/${jobId}.mp4`,
    );
  });

  it("presigns a PUT URL with the expected shape", async () => {
    const signed = await presignPutUrl(env, `${jobId}.mp4`, "video/mp4", 3600);
    const url = new URL(signed);
    expect(url.origin).toBe("https://abc123account.r2.cloudflarestorage.com");
    expect(url.pathname).toBe(`/grok-videos/${jobId}.mp4`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(url.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]+$/i);
    expect(url.searchParams.get("X-Amz-Credential")).toContain("AKIAEXAMPLE");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toContain("content-type");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toContain("host");
  });

  it("presigns a GET URL with attachment disposition", async () => {
    const filename = downloadFilename(jobId);
    expect(filename).toBe("grok-video-550e8400.mp4");
    const signed = await presignGetUrl(env, `${jobId}.mp4`, {
      expiresSec: 300,
      downloadFilename: filename,
    });
    const url = new URL(signed);
    expect(url.pathname).toBe(`/grok-videos/${jobId}.mp4`);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(url.searchParams.get("response-content-disposition")).toBe(
      `attachment; filename="${filename}"`,
    );
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]+$/i);
  });
});
