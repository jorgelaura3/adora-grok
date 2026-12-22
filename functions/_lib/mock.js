const MOCK_DELAY_MS = 2500;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function wantsFailure(prompt) {
  return /\bfail\b/i.test(prompt);
}

export async function completeMockJob(env, request, jobId, prompt) {
  await sleep(MOCK_DELAY_MS);

  if (wantsFailure(prompt)) {
    const body = JSON.stringify({
      error: "Mock bot refused this prompt (include the word fail to test the error path).",
    });
    await env.VIDEOS.put(`${jobId}.error.json`, body, {
      httpMetadata: { contentType: "application/json" },
    });
    return;
  }

  const sampleUrl = new URL("/sample.mp4", request.url);
  const sample = await fetch(sampleUrl);
  if (!sample.ok) {
    await env.VIDEOS.put(
      `${jobId}.error.json`,
      JSON.stringify({ error: "Mock sample video is missing." }),
      { httpMetadata: { contentType: "application/json" } },
    );
    return;
  }

  await env.VIDEOS.put(`${jobId}.mp4`, await sample.arrayBuffer(), {
    httpMetadata: { contentType: "video/mp4" },
  });
}
