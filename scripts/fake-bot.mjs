#!/usr/bin/env node
/**
 * Stand-in for the Grok Bot routine.
 *
 * Reads a job payload (JSON file, stdin, or flags) and PUTs fixtures/sample.mp4
 * to upload_url. Pass --fail to PUT an error object to error_url instead.
 *
 * Examples:
 *   node scripts/fake-bot.mjs job.json
 *   cat job.json | node scripts/fake-bot.mjs
 *   node scripts/fake-bot.mjs --upload-url "$UPLOAD_URL" --error-url "$ERROR_URL"
 */

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const samplePath = resolve(root, "fixtures/sample.mp4");

function parseArgs(argv) {
  const flags = { fail: false };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--fail") flags.fail = true;
    else if (arg === "--upload-url") flags.upload_url = argv[++i];
    else if (arg === "--error-url") flags.error_url = argv[++i];
    else if (arg === "--job-id") flags.job_id = argv[++i];
    else if (arg === "--help" || arg === "-h") flags.help = true;
    else positional.push(arg);
  }
  return { flags, positional };
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function loadPayload(positional, flags) {
  if (flags.upload_url || flags.error_url) {
    return {
      job_id: flags.job_id || "manual",
      upload_url: flags.upload_url,
      error_url: flags.error_url,
    };
  }
  let raw = "";
  if (positional[0] && positional[0] !== "-") {
    raw = await readFile(positional[0], "utf8");
  } else if (!process.stdin.isTTY) {
    raw = await readStdin();
  }
  if (!raw.trim()) {
    throw new Error("Provide a job JSON file, stdin JSON, or --upload-url.");
  }
  return JSON.parse(raw);
}

async function put(url, body, contentType) {
  const response = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`PUT ${response.status} ${response.statusText} ${text}`.trim());
  }
}

async function main() {
  const { flags, positional } = parseArgs(process.argv.slice(2));
  if (flags.help) {
    console.log(`Usage:
  node scripts/fake-bot.mjs job.json
  node scripts/fake-bot.mjs --upload-url URL [--error-url URL] [--fail]

PUTs fixtures/sample.mp4 to upload_url with Content-Type: video/mp4.
With --fail, PUTs {"error":"..."} to error_url instead.`);
    return;
  }

  const payload = await loadPayload(positional, flags);
  if (flags.fail) {
    if (!payload.error_url) throw new Error("error_url is required with --fail.");
    await put(
      payload.error_url,
      JSON.stringify({ error: "Fake bot forced a failure." }),
      "application/json",
    );
    console.log(`Wrote error file for job ${payload.job_id || "(unknown)"}`);
    return;
  }

  if (!payload.upload_url) throw new Error("upload_url is required.");
  const video = await readFile(samplePath);
  await put(payload.upload_url, video, "video/mp4");
  console.log(`Uploaded sample mp4 for job ${payload.job_id || "(unknown)"}`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
