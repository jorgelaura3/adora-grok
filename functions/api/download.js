import { json, isMockMode } from "../_lib/http.js";
import { downloadFilename, hasR2Credentials, presignGetUrl } from "../_lib/r2.js";
import { isUuidV4 } from "../_lib/validate.js";

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method !== "GET") {
    return json({ error: "Method not allowed." }, 405);
  }

  const jobId = new URL(request.url).searchParams.get("job_id") || "";
  if (!isUuidV4(jobId)) {
    return json({ error: "Invalid job_id." }, 400);
  }

  const filename = downloadFilename(jobId);

  if (hasR2Credentials(env) && !isMockMode(env)) {
    try {
      const signed = await presignGetUrl(env, `${jobId}.mp4`, {
        downloadFilename: filename,
      });
      return Response.redirect(signed, 302);
    } catch {
      return json({ error: "Could not create a download link." }, 502);
    }
  }

  const object = await env.VIDEOS.get(`${jobId}.mp4`);
  if (!object) {
    return json({ error: "Video not found." }, 404);
  }

  return new Response(object.body, {
    status: 200,
    headers: {
      "Content-Type": "video/mp4",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
