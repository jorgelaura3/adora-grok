import { json, publicVideoUrl } from "../_lib/http.js";
import { isUuidV4 } from "../_lib/validate.js";

async function readErrorMessage(object) {
  try {
    const data = await object.json();
    if (data && typeof data.error === "string" && data.error.trim()) {
      return data.error.trim();
    }
  } catch {
    // Fall through to the generic message.
  }
  return "Video generation failed.";
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "GET") {
    return json({ error: "Method not allowed." }, 405);
  }

  const jobId = new URL(request.url).searchParams.get("job_id") || "";
  if (!isUuidV4(jobId)) {
    return json({ error: "Invalid job_id." }, 400);
  }

  const video = await env.VIDEOS.head(`${jobId}.mp4`);
  if (video) {
    return json({
      status: "completed",
      video_url: publicVideoUrl(env, jobId),
      download_url: `/api/download?job_id=${jobId}`,
    });
  }

  const errorHead = await env.VIDEOS.head(`${jobId}.error.json`);
  if (errorHead) {
    const errorObject = await env.VIDEOS.get(`${jobId}.error.json`);
    const error = errorObject ? await readErrorMessage(errorObject) : "Video generation failed.";
    return json({ status: "failed", error });
  }

  return json({ status: "processing" });
}
