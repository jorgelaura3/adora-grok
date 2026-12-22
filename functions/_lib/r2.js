import { AwsClient } from "aws4fetch";

export const PUT_EXPIRES_SEC = 3600;
export const GET_EXPIRES_SEC = 300;

export function r2Endpoint(accountId) {
  return `https://${accountId}.r2.cloudflarestorage.com`;
}

export function r2ObjectUrl(accountId, bucket, key) {
  return `${r2Endpoint(accountId)}/${bucket}/${key}`;
}

export function createR2Client({ accessKeyId, secretAccessKey }) {
  return new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: "s3",
    region: "auto",
  });
}

export function hasR2Credentials(env) {
  return Boolean(
    env?.R2_ACCOUNT_ID &&
      env?.R2_ACCESS_KEY_ID &&
      env?.R2_SECRET_ACCESS_KEY &&
      env?.R2_BUCKET_NAME,
  );
}

export async function presignPutUrl(env, key, contentType, expiresSec = PUT_EXPIRES_SEC) {
  const client = createR2Client({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  });
  const url = new URL(r2ObjectUrl(env.R2_ACCOUNT_ID, env.R2_BUCKET_NAME, key));
  url.searchParams.set("X-Amz-Expires", String(expiresSec));
  const signed = await client.sign(
    new Request(url, {
      method: "PUT",
      headers: { "Content-Type": contentType },
    }),
    { aws: { signQuery: true, allHeaders: true } },
  );
  return signed.url.toString();
}

export async function presignGetUrl(
  env,
  key,
  { expiresSec = GET_EXPIRES_SEC, downloadFilename } = {},
) {
  const client = createR2Client({
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  });
  const url = new URL(r2ObjectUrl(env.R2_ACCOUNT_ID, env.R2_BUCKET_NAME, key));
  url.searchParams.set("X-Amz-Expires", String(expiresSec));
  if (downloadFilename) {
    url.searchParams.set(
      "response-content-disposition",
      `attachment; filename="${downloadFilename}"`,
    );
  }
  const signed = await client.sign(new Request(url, { method: "GET" }), {
    aws: { signQuery: true },
  });
  return signed.url.toString();
}

export function downloadFilename(jobId) {
  return `grok-video-${jobId.slice(0, 8)}.mp4`;
}
