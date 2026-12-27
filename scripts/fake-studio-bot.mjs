#!/usr/bin/env node
/**
 * Stand-in for the studio version of the Grok Bot routine
 * (docs/grok-bot-studio-routine.md). It costs nothing: every file is a small
 * placeholder made locally with ffmpeg, or JSON built from the given schema.
 *
 * Examples:
 *   node scripts/fake-studio-bot.mjs job.json
 *   cat job.json | node scripts/fake-studio-bot.mjs --fail
 *   GROK_BOT_SIGNING_SECRET=... node scripts/fake-studio-bot.mjs --serve 8791
 *
 * A prompt containing the marker [fail] takes the failure path too.
 */

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { verifyWebhookSignature } from "../functions/_lib/sign.js";
import { isUuidV4 } from "../functions/_lib/validate.js";

const run = promisify(execFile);

const OUTPUTS = {
  text: { extension: "json", content_type: "application/json" },
  image: { extension: "png", content_type: "image/png" },
  video: { extension: "mp4", content_type: "video/mp4" },
  voice: { extension: "mp3", content_type: "audio/mpeg" },
  music: { extension: "mp3", content_type: "audio/mpeg" },
};

const WORDS_PER_SECOND = 2.5;
const MAX_SECONDS = 300;
// The real bot takes music from the sound of a clip, which lasts this at most.
const MAX_MUSIC_SECONDS = 15;
// Voice comes from a text-to-speech program. The longest one checked with the real bot, with the margin of an estimate.
const MAX_VOICE_SECONDS = 35;
/** The real bot loses the rest of a longer message, without any error. Measured on 2026-12-23. */
const MAX_VISIBLE_CHARS = 4000;
const MAX_BODY_BYTES = 5 * 1024 * 1024;

// ---------------------------------------------------------------- JSON sample

const MAX_SCHEMA_DEPTH = 40;
// Past this depth optional properties are dropped, so recursive schemas end.
const OPTIONAL_DEPTH = 8;

function resolveRef(root, ref) {
  if (typeof ref !== "string" || !ref.startsWith("#")) {
    throw new Error(`json_schema: cannot resolve $ref ${ref}`);
  }
  let node = root;
  for (const part of ref.slice(1).split("/").filter(Boolean)) {
    const key = decodeURIComponent(part).replaceAll("~1", "/").replaceAll("~0", "~");
    node = node?.[key];
  }
  if (node === undefined) throw new Error(`json_schema: cannot resolve $ref ${ref}`);
  return node;
}

function mergeSchemas(a, b) {
  return {
    ...a,
    ...b,
    ...(a.properties || b.properties
      ? { properties: { ...a.properties, ...b.properties } }
      : {}),
    ...(a.required || b.required
      ? { required: [...new Set([...(a.required || []), ...(b.required || [])])] }
      : {}),
  };
}

function sampleString(schema, name, index) {
  const pad = (n) => String(n).padStart(2, "0");
  const formats = {
    "date-time": `2026-01-${pad((index % 28) + 1)}T00:00:00Z`,
    date: `2026-01-${pad((index % 28) + 1)}`,
    time: "00:00:00Z",
    email: `sample${index}@example.com`,
    uri: `https://example.com/${index}`,
    uuid: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  };
  if (formats[schema.format]) return formats[schema.format];
  let text = `Sample ${name} ${index + 1}`;
  while (text.length < (schema.minLength ?? 0)) text += " sample";
  if (schema.maxLength !== undefined && text.length > schema.maxLength) {
    // Keep the end: it holds the number that makes array items distinct.
    text = schema.maxLength > 0 ? text.slice(-schema.maxLength) : "";
  }
  return text;
}

function sampleNumber(schema, index, integer) {
  const step = schema.multipleOf ?? (integer ? 1 : 0.5);
  // Older drafts use a boolean exclusiveMinimum / exclusiveMaximum.
  const exclusiveMin =
    schema.exclusiveMinimum === true ? schema.minimum : schema.exclusiveMinimum;
  const exclusiveMax =
    schema.exclusiveMaximum === true ? schema.maximum : schema.exclusiveMaximum;
  const low = Math.max(schema.minimum ?? -Infinity, exclusiveMin || exclusiveMin === 0 ? exclusiveMin : -Infinity);
  const high = Math.min(schema.maximum ?? Infinity, exclusiveMax || exclusiveMax === 0 ? exclusiveMax : Infinity);
  const fits = (n) =>
    n >= low && n <= high && !(typeof exclusiveMin === "number" && n <= exclusiveMin) &&
    !(typeof exclusiveMax === "number" && n >= exclusiveMax);

  let first;
  if (low !== -Infinity) {
    first = Math.ceil(low / step) * step;
    if (!fits(first)) first += step;
  } else {
    first = high < step ? Math.floor(high / step) * step : step;
    if (!fits(first)) first -= step;
  }
  if (!fits(first) && !integer && schema.multipleOf === undefined) {
    first = (low + high) / 2;
  }
  if (!fits(first)) throw new Error("json_schema: no number fits the given range");
  const varied = first + index * step;
  return fits(varied) ? varied : first;
}

/** Build a value that satisfies a JSON Schema. `pattern` is not supported. */
export function sampleFromSchema(schema, root = schema, name = "value", index = 0, depth = 0) {
  if (depth > MAX_SCHEMA_DEPTH) throw new Error("json_schema: schema never ends");
  if (schema === true || schema === undefined) return `Sample ${name}`;
  if (schema === false || schema === null || typeof schema !== "object") {
    throw new Error("json_schema: schema accepts nothing or is not an object");
  }
  const next = (sub, subName = name, subIndex = index) =>
    sampleFromSchema(sub, root, subName, subIndex, depth + 1);

  if (schema.$ref !== undefined) {
    const { $ref, ...rest } = schema;
    const target = resolveRef(root, $ref);
    return next(typeof target === "object" && target ? mergeSchemas(target, rest) : target);
  }
  if ("const" in schema) return schema.const;
  if (Array.isArray(schema.enum)) {
    if (!schema.enum.length) throw new Error("json_schema: empty enum");
    return schema.enum[index % schema.enum.length];
  }
  if (Array.isArray(schema.allOf)) {
    const { allOf, ...rest } = schema;
    return next(
      allOf.reduce(
        (acc, part) => mergeSchemas(acc, part?.$ref ? resolveRef(root, part.$ref) : part),
        rest,
      ),
    );
  }
  const options = schema.anyOf || schema.oneOf;
  if (Array.isArray(options)) {
    const { anyOf, oneOf, ...rest } = schema;
    const isNull = (o) => o?.type === "null" || o?.const === null;
    const ordered = [...options].sort((a, b) =>
      depth > OPTIONAL_DEPTH ? isNull(b) - isNull(a) : isNull(a) - isNull(b),
    );
    let lastError;
    for (const option of ordered) {
      try {
        return next(typeof option === "object" && option ? mergeSchemas(rest, option) : option);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error("json_schema: empty anyOf/oneOf");
  }

  let type = schema.type;
  if (Array.isArray(type)) type = type.find((t) => t !== "null") ?? "null";
  if (!type) {
    if (schema.properties || schema.required) type = "object";
    else if (schema.items || schema.prefixItems || schema.minItems) type = "array";
    else if (schema.minimum !== undefined || schema.maximum !== undefined) type = "number";
    else type = "string";
  }

  switch (type) {
    case "object": {
      const required = new Set(schema.required || []);
      const out = {};
      for (const [key, sub] of Object.entries(schema.properties || {})) {
        if (sub === false) continue;
        if (required.has(key) || depth <= OPTIONAL_DEPTH) out[key] = next(sub, key);
      }
      for (const key of required) {
        if (!(key in out)) {
          const extra = schema.additionalProperties;
          out[key] = next(extra && typeof extra === "object" ? extra : true, key);
        }
      }
      return out;
    }
    case "array": {
      const prefix = schema.prefixItems || [];
      const wanted = depth > OPTIONAL_DEPTH ? 0 : Math.max(1, prefix.length);
      const count = Math.min(
        Math.max(schema.minItems ?? 0, wanted),
        schema.maxItems ?? Infinity,
        schema.items === false ? prefix.length : Infinity,
      );
      return Array.from({ length: count }, (_, i) => next(prefix[i] ?? schema.items, name, i));
    }
    case "integer":
      return sampleNumber(schema, index, true);
    case "number":
      return sampleNumber(schema, index, false);
    case "boolean":
      return true;
    case "null":
      return null;
    case "string":
      return sampleString(schema, name, index);
    default:
      throw new Error(`json_schema: unknown type ${type}`);
  }
}

// ---------------------------------------------------------------- media files

function frameSize(aspect) {
  const match = /^(\d{1,4}):(\d{1,4})$/.exec(aspect);
  let [w, h] = match ? [Number(match[1]), Number(match[2])] : [0, 0];
  if (!w || !h) throw new Error(`invalid aspect ${aspect}`);
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const divisor = gcd(w, h);
  w /= divisor;
  h /= divisor;
  // Even factor: H.264 needs even sides and the ratio must stay exact.
  const factor = 2 * Math.max(1, Math.round(180 / Math.min(w, h)));
  return { width: w * factor, height: h * factor };
}

function readSeconds(value, fallback) {
  const seconds = value ?? fallback;
  if (typeof seconds !== "number" || !(seconds > 0) || seconds > MAX_SECONDS) {
    throw new Error(`invalid seconds ${value}`);
  }
  return seconds;
}

function splitWords(text) {
  return text.trim().split(/\s+/).filter(Boolean);
}

function speechSeconds(text) {
  return Math.max(1, splitWords(text).length / WORDS_PER_SECOND);
}

function wordTimings(text, duration) {
  const words = splitWords(text);
  const step = duration / words.length;
  const round = (n) => Math.round(n * 1000) / 1000;
  return words.map((word, i) => ({
    text: word,
    start: round(i * step),
    end: round((i + 1) * step),
  }));
}

// Different jobs get different colours, so cuts are visible in an edit.
function gradient(jobId, { width, height }, extra = "") {
  const hex = jobId.replaceAll("-", "");
  return `gradients=s=${width}x${height}:c0=0x${hex.slice(0, 6)}:c1=0x${hex.slice(-6)}:x0=0:y0=0:x1=${width}:y1=${height}${extra}`;
}

async function ffmpeg(args, output) {
  try {
    await run("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args, output]);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error("ffmpeg is not installed");
    throw new Error("ffmpeg could not create the file");
  }
  return readFile(output);
}

const MP3 = ["-ac", "1", "-c:a", "libmp3lame", "-b:a", "48k"];

async function makeVideo(job, dir, params, firstFrame) {
  const size = frameSize(params.aspect ?? "9:16");
  const duration = readSeconds(params.seconds, 8);
  const { width, height } = size;
  const args = [];
  if (firstFrame) {
    const image = join(dir, "first-frame");
    await writeFile(image, firstFrame);
    args.push("-loop", "1", "-framerate", "24", "-i", image);
  } else {
    args.push("-f", "lavfi", "-i", gradient(job.job_id, size, ":r=24:speed=0.02"));
  }
  if (params.audio === true) args.push("-f", "lavfi", "-i", "sine=frequency=330:sample_rate=44100");
  args.push(
    "-map", "0:v",
    ...(params.audio === true ? ["-map", "1:a", "-c:a", "aac", "-b:a", "64k"] : []),
    "-vf",
    `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,format=yuv420p`,
    "-c:v", "libx264", "-preset", "ultrafast", "-t", String(duration), "-movflags", "+faststart",
  );
  const body = await ffmpeg(args, join(dir, "out.mp4"));
  const spoken = params.audio === true && params.speech?.text?.trim();
  return {
    body,
    meta: {
      duration,
      ...(spoken
        ? { words: wordTimings(spoken, Math.min(duration, speechSeconds(spoken))) }
        : {}),
    },
  };
}

async function create(kind, job, dir, params, firstFrame) {
  switch (kind) {
    case "text": {
      const value = params.json_schema
        ? sampleFromSchema(params.json_schema)
        : { text: "Sample text" };
      return { body: Buffer.from(JSON.stringify(value)), meta: {} };
    }
    case "image": {
      const source = gradient(job.job_id, frameSize(params.aspect ?? "9:16"));
      const body = await ffmpeg(
        ["-f", "lavfi", "-i", source, "-frames:v", "1"],
        join(dir, "out.png"),
      );
      return { body, meta: {} };
    }
    case "video":
      return makeVideo(job, dir, params, firstFrame);
    case "voice": {
      const text = params.speech?.text ?? job.prompt;
      if (typeof text !== "string" || !text.trim()) throw new Error("voice: no text to speak");
      const duration = speechSeconds(text);
      if (duration > MAX_VOICE_SECONDS) throw new Error(`voice: the text does not fit in ${MAX_VOICE_SECONDS} seconds`);
      const body = await ffmpeg(
        ["-f", "lavfi", "-i", `sine=frequency=220:duration=${duration}`, ...MP3],
        join(dir, "out.mp3"),
      );
      return { body, meta: { duration, words: wordTimings(text, duration) } };
    }
    case "music": {
      const duration = Math.min(readSeconds(params.seconds, 15), MAX_MUSIC_SECONDS);
      const body = await ffmpeg(
        ["-f", "lavfi", "-i", `sine=frequency=110:beep_factor=4:duration=${duration}`, ...MP3],
        join(dir, "out.mp3"),
      );
      return { body, meta: { duration } };
    }
    default:
      throw new Error(`unsupported: kind ${kind}`);
  }
}

// ----------------------------------------------------------------------- job

function assertJobUrl(value, jobId, field) {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !url.pathname.split("/").pop().startsWith(`${jobId}.`)) {
    throw new Error(`Invalid job: ${field} does not belong to job_id.`);
  }
  return url;
}

async function put(fetchImpl, url, body, contentType) {
  const response = await fetchImpl(url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body,
  });
  if (!response.ok) throw new Error(`upload failed with status ${response.status}`);
}

/** A job too long for the message travels in an attached file. */
async function withAttachedJob(fetchImpl, payload, origin) {
  const job = (payload.inputs || []).find((input) => input?.role === "media" && input.label === "job");
  if (!job) return payload;
  if (!URL.canParse(job.url) || new URL(job.url).origin !== origin) throw new Error("invalid input URL");
  const response = await fetchImpl(job.url);
  if (!response.ok) throw new Error("could not download the job input");
  const { prompt, params, inputs } = await response.json();
  return { ...payload, prompt, params, inputs };
}

/** Like the real bot, refuse inputs from another host and fail when one is gone. */
async function readInputs(fetchImpl, inputs, origin) {
  let firstFrame = null;
  for (const input of inputs) {
    if (!URL.canParse(input?.url) || new URL(input.url).origin !== origin) {
      throw new Error("invalid input URL");
    }
    const response = await fetchImpl(input.url);
    if (!response.ok) throw new Error(`could not download the ${input.role} input`);
    if (input.role === "first_frame") firstFrame = Buffer.from(await response.arrayBuffer());
    else await response.body?.cancel();
  }
  return firstFrame;
}

/**
 * Run one job. Rejects without uploading anything when job_id, upload_url or
 * error_url are not valid. Any later problem is written to error_url and
 * returned as { ok: false, error }.
 */
export async function handleJob(message, { fetch: fetchImpl = globalThis.fetch, fail = false } = {}) {
  let payload = message;
  if (!payload || !isUuidV4(payload.job_id)) {
    throw new Error("Invalid job: job_id is not a UUID v4.");
  }
  if (JSON.stringify(payload).length > MAX_VISIBLE_CHARS) {
    throw new Error(`Invalid job: the bot only sees ${MAX_VISIBLE_CHARS} characters of the message.`);
  }
  const { job_id: jobId } = payload;
  const uploadUrl = assertJobUrl(payload.upload_url, jobId, "upload_url");
  assertJobUrl(payload.error_url, jobId, "error_url");

  // A message without kind is the original one: a 16:9 clip.
  const legacy = payload.kind === undefined;
  const kind = legacy ? "video" : payload.kind;

  const dir = await mkdtemp(join(tmpdir(), "fake-studio-bot-"));
  try {
    payload = await withAttachedJob(fetchImpl, payload, uploadUrl.origin);
    const params = legacy ? { aspect: "16:9", seconds: 6 } : payload.params || {};
    if (fail || /\[fail\]/i.test(payload.prompt || "")) {
      throw new Error("Fake bot forced a failure.");
    }
    const output = Object.hasOwn(OUTPUTS, kind) ? OUTPUTS[kind] : null;
    if (!output) throw new Error(`unsupported: kind ${kind}`);
    if (
      !uploadUrl.pathname.endsWith(`/${jobId}.${output.extension}`) ||
      (payload.output &&
        (payload.output.extension !== output.extension ||
          payload.output.content_type !== output.content_type))
    ) {
      throw new Error(`output does not match kind ${kind}`);
    }
    if (payload.meta_url) assertJobUrl(payload.meta_url, jobId, "meta_url");

    const firstFrame = await readInputs(fetchImpl, payload.inputs || [], uploadUrl.origin);
    const { body, meta } = await create(kind, payload, dir, params, firstFrame);

    // Metadata goes first, so it is there once the result shows up. It is
    // optional: losing it must not lose the result.
    if (payload.meta_url) {
      await put(
        fetchImpl,
        payload.meta_url,
        JSON.stringify({ ...meta, model: "fake-studio-bot", notes: "Placeholder file." }),
        "application/json",
      ).catch(() => {});
    }
    await put(fetchImpl, payload.upload_url, body, output.content_type);
    return { ok: true, job_id: jobId, kind };
  } catch (error) {
    const reason = String(error.message || error).slice(0, 300);
    await put(fetchImpl, payload.error_url, JSON.stringify({ error: reason }), "application/json");
    return { ok: false, job_id: jobId, kind, error: reason };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// -------------------------------------------------------------------- server

/** Webhook receiver: 401 on a bad signature, otherwise 200 first and work after. */
export function createBotServer({ secret, onResult = () => {}, ...options }) {
  if (!secret) throw new Error("A signing secret is required.");
  return createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method !== "POST") return reply(405, { error: "Method not allowed." });
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) return reply(413, { error: "Body too large." });
        chunks.push(chunk);
      }
      const rawBody = Buffer.concat(chunks).toString("utf8");
      if (!(await verifyWebhookSignature(secret, req.headers["x-signature"], rawBody))) {
        return reply(401, { error: "Invalid signature." });
      }
      let payload;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return reply(400, { error: "Request body must be JSON." });
      }
      reply(200, { ok: true });
      handleJob(payload, options)
        .catch((error) => ({ ok: false, job_id: payload?.job_id, error: error.message }))
        .then(onResult);
    } catch {
      if (!res.headersSent) reply(400, { error: "Could not read the request." });
    }
  });
}

// ----------------------------------------------------------------------- CLI

const USAGE = `Usage:
  node scripts/fake-studio-bot.mjs job.json [--fail]
  cat job.json | node scripts/fake-studio-bot.mjs [--fail]
  GROK_BOT_SIGNING_SECRET=... node scripts/fake-studio-bot.mjs --serve <port> [--fail]

Creates a small placeholder for the job's kind and PUTs it to upload_url.
With --fail, PUTs {"error":"..."} to error_url instead.`;

function report(result) {
  if (result.ok) console.log(`Uploaded ${result.kind} for job ${result.job_id}`);
  else console.log(`Job ${result.job_id || "(unknown)"} failed: ${result.error}`);
}

async function main(argv) {
  let fail = false;
  let port;
  let file;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--fail") fail = true;
    else if (argv[i] === "--serve") port = Number(argv[++i]);
    else if (argv[i] === "--help" || argv[i] === "-h") return console.log(USAGE);
    else file = argv[i];
  }

  if (port !== undefined) {
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error("--serve needs a port number.");
    }
    const secret = process.env.GROK_BOT_SIGNING_SECRET;
    if (!secret) throw new Error("Set GROK_BOT_SIGNING_SECRET to use --serve.");
    const server = createBotServer({ secret, fail, onResult: report });
    server.on("error", (error) => {
      console.error(error.message);
      process.exit(1);
    });
    server.listen(port, "127.0.0.1", () => {
      console.log(`Fake studio bot listening on http://127.0.0.1:${server.address().port}`);
    });
    return;
  }

  let raw = "";
  if (file && file !== "-") {
    raw = await readFile(file, "utf8");
  } else if (!process.stdin.isTTY) {
    for await (const chunk of process.stdin.setEncoding("utf8")) raw += chunk;
  }
  if (!raw.trim()) throw new Error("Provide a job JSON file or stdin JSON.");
  const result = await handleJob(JSON.parse(raw), { fail });
  report(result);
  // Writing a forced error is the success of --fail.
  if (!result.ok && !fail) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message || error);
    process.exit(1);
  });
}
