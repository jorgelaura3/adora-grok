import { json } from "../_lib/http.js";
import { isUuidV4 } from "../_lib/validate.js";

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "GET" && request.method !== "HEAD") {
    return json({ error: "Method not allowed." }, 405);
  }

  const jobId = new URL(request.url).searchParams.get("job_id") || "";
  if (!isUuidV4(jobId)) {
    return json({ error: "Invalid job_id." }, 400);
  }

  const object = await env.VIDEOS.get(`${jobId}.mp4`);
  if (!object) {
    return json({ error: "Video not found." }, 404);
  }

  const headers = {
    "Content-Type": object.httpMetadata?.contentType || "video/mp4",
    "Cache-Control": "private, max-age=60",
    "Accept-Ranges": "bytes",
  };
  if (object.size != null) {
    headers["Content-Length"] = String(object.size);
  }

  if (request.method === "HEAD") {
    return new Response(null, { status: 200, headers });
  }

  return new Response(object.body, { status: 200, headers });
}
