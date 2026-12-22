const DEFAULT_TURNSTILE_SITE_KEY = "0x4AAAAAAG8L6pvCvNf87Ju5";
const HISTORY_KEY = "grokVideos.history";
const HISTORY_LIMIT = 20;
const POLL_MS = 5000;
const TIMEOUT_MS = 10 * 60 * 1000;
const RECHECK_MS = 60 * 60 * 1000;
const EXPIRE_MS = 7 * 24 * 60 * 60 * 1000;

const form = document.getElementById("generate-form");
const promptEl = document.getElementById("prompt");
const charCount = document.getElementById("char-count");
const generateBtn = document.getElementById("generate-btn");
const turnstileWrap = document.getElementById("turnstile-wrap");
const statusCard = document.getElementById("status-card");
const statusSpinner = document.getElementById("status-spinner");
const statusTitle = document.getElementById("status-title");
const statusDetail = document.getElementById("status-detail");
const statusElapsed = document.getElementById("status-elapsed");
const retryBtn = document.getElementById("retry-btn");
const resultCard = document.getElementById("result-card");
const resultVideo = document.getElementById("result-video");
const downloadBtn = document.getElementById("download-btn");
const resultPrompt = document.getElementById("result-prompt");
const historyList = document.getElementById("history-list");
const historyEmpty = document.getElementById("history-empty");
const modePill = document.getElementById("mode-pill");

const state = {
  mock: false,
  turnstileSiteKey: "",
  turnstileToken: "",
  turnstileWidgetId: null,
  activeJob: null,
  pollTimer: null,
  elapsedTimer: null,
  startedAt: 0,
  lastPrompt: "",
};

function loadHistory() {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistory(items) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, HISTORY_LIMIT)));
}

function upsertHistory(entry) {
  const items = loadHistory().filter((item) => item.job_id !== entry.job_id);
  items.unshift(entry);
  saveHistory(items);
  renderHistory();
}

function updateHistory(jobId, patch) {
  const items = loadHistory().map((item) =>
    item.job_id === jobId ? { ...item, ...patch } : item,
  );
  saveHistory(items);
  renderHistory();
}

function formatTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString();
}

function isExpired(entry) {
  const created = Date.parse(entry.created_at);
  return Number.isFinite(created) && Date.now() - created > EXPIRE_MS;
}

function setBusy(busy) {
  generateBtn.disabled = busy;
  promptEl.disabled = busy;
}

function updateCharCount() {
  charCount.textContent = `${promptEl.value.length} / 500`;
}

function showStatus({ title, detail, spinning, elapsed, retry }) {
  statusCard.classList.remove("hidden");
  statusTitle.textContent = title;
  statusDetail.textContent = detail || "";
  statusSpinner.classList.toggle("hidden", !spinning);
  statusElapsed.classList.toggle("hidden", !elapsed);
  retryBtn.classList.toggle("hidden", !retry);
}

function hideResult() {
  resultCard.classList.add("hidden");
  resultVideo.removeAttribute("src");
  resultVideo.load();
}

function showResult(job, status) {
  resultCard.classList.remove("hidden");
  resultVideo.src = status.video_url;
  resultVideo.play().catch(() => {});
  downloadBtn.href = status.download_url;
  resultPrompt.textContent = job.prompt;
}

function stopPolling() {
  if (state.pollTimer) {
    clearTimeout(state.pollTimer);
    state.pollTimer = null;
  }
  if (state.elapsedTimer) {
    clearInterval(state.elapsedTimer);
    state.elapsedTimer = null;
  }
}

function elapsedLabel() {
  const seconds = Math.max(0, Math.floor((Date.now() - state.startedAt) / 1000));
  const mins = Math.floor(seconds / 60);
  const secs = String(seconds % 60).padStart(2, "0");
  return `Elapsed ${mins}:${secs}`;
}

async function fetchStatus(jobId) {
  const response = await fetch(`/api/status?job_id=${encodeURIComponent(jobId)}`, {
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || "Could not check job status.");
  }
  return data;
}

function schedulePoll() {
  if (!state.activeJob) return;
  if (document.hidden) return;
  state.pollTimer = setTimeout(() => {
    pollOnce().catch((error) => {
      showStatus({
        title: "Still working…",
        detail: error.message,
        spinning: true,
        elapsed: true,
      });
      schedulePoll();
    });
  }, POLL_MS);
}

async function pollOnce() {
  const job = state.activeJob;
  if (!job) return;

  if (Date.now() - state.startedAt > TIMEOUT_MS) {
    stopPolling();
    setBusy(false);
    showStatus({
      title: "This is taking longer than usual.",
      detail:
        "We'll keep it in Recent videos — check back in a bit, or try again.",
      spinning: false,
      retry: true,
    });
    state.activeJob = null;
    return;
  }

  const status = await fetchStatus(job.job_id);
  if (status.status === "completed") {
    stopPolling();
    setBusy(false);
    updateHistory(job.job_id, {
      status: "completed",
      video_url: status.video_url,
      download_url: status.download_url,
    });
    showStatus({
      title: "Your video is ready.",
      detail: "It will stay in Recent videos on this device.",
      spinning: false,
    });
    showResult(job, status);
    state.activeJob = null;
    return;
  }

  if (status.status === "failed") {
    stopPolling();
    setBusy(false);
    updateHistory(job.job_id, { status: "failed", error: status.error });
    showStatus({
      title: "Generation failed.",
      detail: status.error || "The bot could not make this video.",
      spinning: false,
      retry: true,
    });
    state.activeJob = null;
    return;
  }

  showStatus({
    title: "Generating your video with Grok… this usually takes 1–3 minutes.",
    detail: "You can leave this tab; polling pauses while it is hidden.",
    spinning: true,
    elapsed: true,
  });
  schedulePoll();
}

function startJob(job) {
  stopPolling();
  hideResult();
  state.activeJob = job;
  state.startedAt = Date.parse(job.created_at) || Date.now();
  state.lastPrompt = job.prompt;
  setBusy(true);
  showStatus({
    title: "Generating your video with Grok… this usually takes 1–3 minutes.",
    detail: "Hang tight while the clip is generated and uploaded.",
    spinning: true,
    elapsed: true,
  });
  statusElapsed.textContent = elapsedLabel();
  state.elapsedTimer = setInterval(() => {
    statusElapsed.textContent = elapsedLabel();
  }, 1000);
  pollOnce().catch(() => schedulePoll());
}

async function submitPrompt(prompt) {
  const body = { prompt };
  if (!state.mock) {
    if (!state.turnstileToken) {
      showStatus({
        title: "Complete the bot check first.",
        detail: "The Turnstile widget needs to finish before generating.",
        spinning: false,
      });
      return;
    }
    body.turnstileToken = state.turnstileToken;
  }

  setBusy(true);
  hideResult();
  showStatus({
    title: "Submitting your prompt…",
    detail: "",
    spinning: true,
  });

  const response = await fetch("/api/request", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));

  if (!state.mock && window.turnstile && state.turnstileWidgetId != null) {
    window.turnstile.reset(state.turnstileWidgetId);
    state.turnstileToken = "";
  }

  if (!response.ok) {
    setBusy(false);
    showStatus({
      title: "Could not start the job.",
      detail: data.error || "Please try again.",
      spinning: false,
      retry: true,
    });
    return;
  }

  const job = {
    job_id: data.job_id,
    prompt,
    created_at: new Date().toISOString(),
    status: "processing",
  };
  upsertHistory(job);
  startJob(job);
}

function renderHistory() {
  const items = loadHistory();
  historyList.innerHTML = "";
  historyEmpty.classList.toggle("hidden", items.length > 0);

  for (const item of items) {
    const expired = isExpired(item);
    const li = document.createElement("li");
    li.className =
      "overflow-hidden rounded-2xl border border-white/10 bg-ink-950/80";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "block w-full text-left";
    button.addEventListener("click", () => openHistoryItem(item.job_id));

    if (item.status === "completed" && item.video_url && !expired) {
      const video = document.createElement("video");
      video.className = "aspect-video w-full";
      video.src = item.video_url;
      video.preload = "metadata";
      video.muted = true;
      video.playsInline = true;
      video.addEventListener("loadeddata", () => {
        if (video.currentTime === 0) {
          try {
            video.currentTime = 0.1;
          } catch {
            // Some browsers reject seeks before the media is ready.
          }
        }
      });
      button.appendChild(video);
    } else {
      const placeholder = document.createElement("div");
      placeholder.className =
        "flex aspect-video items-center justify-center bg-ink-800 text-xs uppercase tracking-wide text-slate-500";
      placeholder.textContent = expired
        ? "Expired"
        : item.status === "failed"
          ? "Failed"
          : "Processing";
      button.appendChild(placeholder);
    }

    const meta = document.createElement("div");
    meta.className = "space-y-1 px-3 py-3";
    const prompt = document.createElement("p");
    prompt.className = "line-clamp-2 text-sm text-slate-200";
    prompt.textContent = item.prompt;
    const info = document.createElement("p");
    info.className = "text-xs text-slate-500";
    const statusLabel = expired ? "expired" : item.status;
    info.textContent = `${statusLabel} · ${formatTime(item.created_at)}`;
    meta.append(prompt, info);
    button.appendChild(meta);
    li.appendChild(button);
    historyList.appendChild(li);
  }
}

async function openHistoryItem(jobId) {
  const item = loadHistory().find((entry) => entry.job_id === jobId);
  if (!item) return;
  if (isExpired(item)) {
    showStatus({
      title: "This clip has expired.",
      detail: "Videos are deleted from storage after 7 days.",
      spinning: false,
    });
    hideResult();
    return;
  }

  try {
    const status = await fetchStatus(jobId);
    if (status.status === "completed") {
      updateHistory(jobId, {
        status: "completed",
        video_url: status.video_url,
        download_url: status.download_url,
      });
      stopPolling();
      setBusy(false);
      state.activeJob = null;
      showStatus({
        title: "Your video is ready.",
        detail: item.prompt,
        spinning: false,
      });
      showResult(item, status);
      return;
    }
    if (status.status === "failed") {
      updateHistory(jobId, { status: "failed", error: status.error });
      showStatus({
        title: "Generation failed.",
        detail: status.error || "The bot could not make this video.",
        spinning: false,
        retry: true,
      });
      hideResult();
      state.lastPrompt = item.prompt;
      return;
    }
    startJob({ ...item, status: "processing" });
  } catch (error) {
    showStatus({
      title: "Could not refresh that clip.",
      detail: error.message,
      spinning: false,
    });
  }
}

async function recheckPendingHistory() {
  const items = loadHistory();
  const pending = items.filter((item) => {
    if (item.status !== "processing" || isExpired(item)) return false;
    const created = Date.parse(item.created_at);
    return Number.isFinite(created) && Date.now() - created < RECHECK_MS;
  });

  for (const item of pending) {
    try {
      const status = await fetchStatus(item.job_id);
      if (status.status === "completed") {
        updateHistory(item.job_id, {
          status: "completed",
          video_url: status.video_url,
          download_url: status.download_url,
        });
      } else if (status.status === "failed") {
        updateHistory(item.job_id, { status: "failed", error: status.error });
      }
    } catch {
      // Keep the stored processing state if a re-check fails.
    }
  }
}

function loadTurnstile() {
  return new Promise((resolve, reject) => {
    if (window.turnstile) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load Turnstile."));
    document.head.appendChild(script);
  });
}

async function setupTurnstile() {
  if (state.mock || !state.turnstileSiteKey) {
    turnstileWrap.classList.add("hidden");
    return;
  }
  turnstileWrap.classList.remove("hidden");
  await loadTurnstile();
  state.turnstileWidgetId = window.turnstile.render("#turnstile", {
    sitekey: state.turnstileSiteKey,
    callback: (token) => {
      state.turnstileToken = token;
    },
    "expired-callback": () => {
      state.turnstileToken = "";
    },
  });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const prompt = promptEl.value.trim();
  if (!prompt) return;
  try {
    await submitPrompt(prompt);
  } catch (error) {
    setBusy(false);
    showStatus({
      title: "Could not start the job.",
      detail: error.message,
      spinning: false,
      retry: true,
    });
  }
});

retryBtn.addEventListener("click", async () => {
  const prompt = state.lastPrompt || promptEl.value.trim();
  if (!prompt) return;
  promptEl.value = prompt;
  updateCharCount();
  try {
    await submitPrompt(prompt);
  } catch (error) {
    setBusy(false);
    showStatus({
      title: "Could not start the job.",
      detail: error.message,
      spinning: false,
      retry: true,
    });
  }
});

promptEl.addEventListener("input", updateCharCount);

document.addEventListener("visibilitychange", () => {
  if (!state.activeJob) return;
  if (document.hidden) {
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
    return;
  }
  pollOnce().catch(() => schedulePoll());
});

async function init() {
  updateCharCount();
  renderHistory();
  try {
    const response = await fetch("/api/config", { cache: "no-store" });
    const config = await response.json();
    state.mock = Boolean(config.mock);
    state.turnstileSiteKey = config.turnstileSiteKey || "";
  } catch {
    state.mock = false;
  }

  if (!state.mock && !state.turnstileSiteKey) {
    state.turnstileSiteKey = DEFAULT_TURNSTILE_SITE_KEY;
  }

  if (state.mock) {
    modePill.textContent = "Mock mode";
    modePill.classList.remove("hidden");
  }

  await setupTurnstile();
  await recheckPendingHistory();
}

init();
