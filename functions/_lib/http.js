export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

export function isMockMode(env) {
  const value = String(env?.MOCK_WEBHOOK ?? "").trim().toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

export function publicVideoUrl(env, jobId) {
  const base = String(env?.R2_PUBLIC_URL ?? "").replace(/\/$/, "");
  if (base) return `${base}/${jobId}.mp4`;
  return `/api/video?job_id=${encodeURIComponent(jobId)}`;
}
