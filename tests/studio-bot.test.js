import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { signWebhookBody } from "../functions/_lib/sign.js";
import {
  createBotServer,
  handleJob,
  sampleFromSchema,
} from "../scripts/fake-studio-bot.mjs";

const SECRET = "whsec_test_secret";
const SCRIPT = new URL("../scripts/fake-studio-bot.mjs", import.meta.url).pathname;
const jobId = "550e8400-e29b-41d4-a716-446655440000";
const base = "https://abc123account.r2.cloudflarestorage.com/grok-videos";
const dir = mkdtempSync(join(tmpdir(), "studio-bot-test-"));
const servers = [];

afterEach(async () => {
  for (const server of servers.splice(0)) await new Promise((done) => server.close(done));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const OUTPUTS = {
  text: ["json", "application/json"],
  image: ["png", "image/png"],
  video: ["mp4", "video/mp4"],
  voice: ["mp3", "audio/mpeg"],
  music: ["mp3", "audio/mpeg"],
};

function job(kind, params = {}, extra = {}, root = base) {
  const [extension, contentType] = OUTPUTS[kind];
  return {
    job_id: jobId,
    kind,
    prompt: "A red blender on a kitchen counter",
    params,
    inputs: [],
    output: { extension, content_type: contentType },
    upload_url: `${root}/${jobId}.${extension}?X-Amz-Signature=abc`,
    error_url: `${root}/${jobId}.error.json?X-Amz-Signature=abc`,
    meta_url: `${root}/${jobId}.meta.json?X-Amz-Signature=abc`,
    created_at: "2026-12-22T11:00:00.000Z",
    ...extra,
  };
}

function legacyJob(root = base) {
  return {
    job_id: jobId,
    prompt: "a kite",
    upload_url: `${root}/${jobId}.mp4?X-Amz-Signature=abc`,
    error_url: `${root}/${jobId}.error.json?X-Amz-Signature=abc`,
    created_at: "2026-12-22T11:00:00.000Z",
  };
}

/** In-memory bucket behind a fetch-compatible function. */
function fakeStorage(objects = {}, rejectPut = () => false) {
  const files = {};
  const fetch = async (url, init = {}) => {
    const key = new URL(url).pathname.split("/").pop();
    if (init.method === "PUT") {
      if (rejectPut(key)) return new Response("", { status: 403 });
      files[key] = { body: Buffer.from(init.body), type: init.headers["Content-Type"] };
      return new Response("");
    }
    return objects[key] ? new Response(objects[key]) : new Response("", { status: 404 });
  };
  const readJson = (suffix) => JSON.parse(files[`${jobId}.${suffix}`].body.toString());
  return { files, fetch, readJson };
}

function probe({ body }) {
  const path = join(dir, "probe");
  writeFileSync(path, body);
  const out = execFileSync("ffprobe", [
    "-v", "error", "-show_entries",
    "format=format_name,duration:stream=codec_type,codec_name,width,height",
    "-of", "json", path,
  ]);
  const { streams, format } = JSON.parse(out);
  return {
    format: format.format_name,
    duration: Number(format.duration),
    video: streams.find((s) => s.codec_type === "video"),
    audio: streams.find((s) => s.codec_type === "audio"),
  };
}

describe("handleJob", () => {
  it("delivers a silent 9:16 mp4 of the requested length", async () => {
    const storage = fakeStorage();
    const result = await handleJob(job("video", { aspect: "9:16", seconds: 3, audio: false }), storage);
    expect(result).toEqual({ ok: true, job_id: jobId, kind: "video" });
    expect(Object.keys(storage.files).sort()).toEqual([`${jobId}.meta.json`, `${jobId}.mp4`]);
    const file = storage.files[`${jobId}.mp4`];
    expect(file.type).toBe("video/mp4");
    const info = probe(file);
    expect(info.format).toContain("mp4");
    expect(info.video.codec_name).toBe("h264");
    expect(info.video.width / info.video.height).toBe(9 / 16);
    expect(info.duration).toBeCloseTo(3, 1);
    expect(info.audio).toBeUndefined();
  });

  it("adds an audio track and word timings when audio is true", async () => {
    const storage = fakeStorage();
    await handleJob(
      job("video", { seconds: 2, audio: true, speech: { text: "Mira esto", language: "es" } }),
      storage,
    );
    const info = probe(storage.files[`${jobId}.mp4`]);
    expect(info.audio.codec_name).toBe("aac");
    expect(info.duration).toBeCloseTo(2, 0);
    const meta = storage.readJson("meta.json");
    expect(meta.duration).toBe(2);
    expect(meta.words.map((w) => w.text)).toEqual(["Mira", "esto"]);
  });

  it("opens the clip with the first_frame image", async () => {
    const png = execFileSync("ffmpeg", [
      "-v", "error", "-f", "lavfi", "-i", "color=red:s=90x160", "-frames:v", "1",
      "-c:v", "png", "-f", "image2pipe", "-",
    ]);
    const storage = fakeStorage({ "frame.png": png });
    const inputs = [{ role: "first_frame", url: `${base}/frame.png`, content_type: "image/png" }];
    const result = await handleJob(job("video", { seconds: 1 }, { inputs }), storage);
    expect(result.ok).toBe(true);
    const path = join(dir, "first.mp4");
    writeFileSync(path, storage.files[`${jobId}.mp4`].body);
    const [r, g, b] = execFileSync("ffmpeg", [
      "-v", "error", "-i", path, "-frames:v", "1", "-vf", "scale=1:1",
      "-pix_fmt", "rgb24", "-f", "rawvideo", "-",
    ]);
    expect(r).toBeGreaterThan(200);
    expect(Math.max(g, b)).toBeLessThan(50);
  });

  it("delivers a 9:16 png", async () => {
    const storage = fakeStorage();
    await handleJob(job("image", { aspect: "9:16" }), storage);
    const file = storage.files[`${jobId}.png`];
    expect(file.type).toBe("image/png");
    const { video } = probe(file);
    expect(video.codec_name).toBe("png");
    expect(video.width / video.height).toBe(9 / 16);
  });

  it("delivers an mp3 whose length fits the spoken text", async () => {
    const text = "Una licuadora potente que prepara tu desayuno en segundos";
    const storage = fakeStorage();
    await handleJob(job("voice", { speech: { text, language: "es" } }), storage);
    const file = storage.files[`${jobId}.mp3`];
    expect(file.type).toBe("audio/mpeg");
    const info = probe(file);
    expect(info.audio.codec_name).toBe("mp3");
    expect(info.duration).toBeCloseTo(9 / 2.5, 0);
    const { words, duration } = storage.readJson("meta.json");
    expect(words).toHaveLength(9);
    expect(words.at(-1).end).toBeCloseTo(duration, 2);
  });

  it("delivers music of the requested length", async () => {
    const storage = fakeStorage();
    await handleJob(job("music", { seconds: 4 }), storage);
    const info = probe(storage.files[`${jobId}.mp3`]);
    expect(info.audio.codec_name).toBe("mp3");
    expect(info.duration).toBeCloseTo(4, 0);
  });

  it("delivers JSON that fits json_schema", async () => {
    const json_schema = {
      type: "object",
      properties: { hook: { type: "string" }, score: { type: "integer", minimum: 1 } },
      required: ["hook", "score"],
      additionalProperties: false,
    };
    const storage = fakeStorage();
    await handleJob(job("text", { json_schema }), storage);
    expect(storage.files[`${jobId}.json`].type).toBe("application/json");
    expect(storage.readJson("json")).toEqual({ hook: expect.any(String), score: 1 });
  });

  it("still turns a message without kind into a 16:9 mp4", async () => {
    const storage = fakeStorage();
    const result = await handleJob(legacyJob(), storage);
    expect(result.ok).toBe(true);
    expect(Object.keys(storage.files)).toEqual([`${jobId}.mp4`]);
    const { video } = probe(storage.files[`${jobId}.mp4`]);
    expect(video.width / video.height).toBe(16 / 9);
  });

  it("writes only the error file on failure", async () => {
    const cases = [
      [job("video"), { fail: true }, /forced/],
      [job("image", {}, { prompt: "a mug [fail]" }), {}, /forced/],
      [job("video", {}, { kind: "hologram" }), {}, /unsupported: kind/],
      [job("video", {}, { kind: "image" }), {}, /does not match/],
      [job("video", {}, { inputs: [{ role: "product", url: `${base}/gone.png` }] }), {}, /product/],
      [job("video", {}, { inputs: [{ role: "media", url: "https://evil.example/a" }] }), {}, /input URL/],
    ];
    for (const [payload, options, message] of cases) {
      const storage = fakeStorage();
      const result = await handleJob(payload, { fetch: storage.fetch, ...options });
      expect(result.ok).toBe(false);
      expect(Object.keys(storage.files)).toEqual([`${jobId}.error.json`]);
      expect(storage.files[`${jobId}.error.json`].type).toBe("application/json");
      expect(storage.readJson("error.json").error).toMatch(message);
    }
  });

  it("reports a failed upload, but tolerates a failed meta upload", async () => {
    const noResult = fakeStorage({}, (key) => key.endsWith(".png"));
    expect((await handleJob(job("image"), noResult)).ok).toBe(false);
    expect(noResult.readJson("error.json").error).toContain("403");

    const noMeta = fakeStorage({}, (key) => key.endsWith(".meta.json"));
    expect((await handleJob(job("image"), noMeta)).ok).toBe(true);
    expect(Object.keys(noMeta.files)).toEqual([`${jobId}.png`]);
  });

  it("uploads nothing when job_id or its URLs are not valid", async () => {
    const storage = fakeStorage();
    for (const bad of [
      { job_id: "nope" },
      { upload_url: `${base}/other.mp4` },
      { error_url: "not a url" },
    ]) {
      await expect(handleJob({ ...job("video"), ...bad }, storage)).rejects.toThrow("Invalid job");
    }
    expect(storage.files).toEqual({});
  });
});

describe("sampleFromSchema", () => {
  it("honours the supported keywords", () => {
    const value = sampleFromSchema({
      type: "object",
      required: ["scenes", "version", "extra"],
      properties: {
        version: { const: 2 },
        tone: { type: "string", enum: ["fun", "calm"] },
        approved: { type: "boolean" },
        code: { type: "string", minLength: 20, maxLength: 24 },
        ratio: { type: "number", exclusiveMinimum: 0, maximum: 1 },
        nullable: { type: ["string", "null"] },
        note: { anyOf: [{ type: "null" }, { type: "integer", minimum: 5, maximum: 9 }] },
        scenes: { type: "array", minItems: 3, items: { $ref: "#/$defs/scene" } },
        tags: { type: "array", minItems: 2, uniqueItems: true, items: { enum: ["a", "b", "c"] } },
        tree: { $ref: "#/$defs/node" },
      },
      $defs: {
        scene: {
          type: "object",
          required: ["text"],
          properties: { text: { type: "string" }, seconds: { type: "integer", minimum: 4 } },
        },
        node: {
          type: "object",
          required: ["children"],
          properties: { children: { type: "array", items: { $ref: "#/$defs/node" } } },
        },
      },
    });
    expect(value.version).toBe(2);
    expect(value.tone).toBe("fun");
    expect(value.approved).toBe(true);
    expect(value.code.length).toBeGreaterThanOrEqual(20);
    expect(value.code.length).toBeLessThanOrEqual(24);
    expect(value.ratio).toBeGreaterThan(0);
    expect(value.ratio).toBeLessThanOrEqual(1);
    expect(value.nullable).toEqual(expect.any(String));
    expect(value.note).toBe(5);
    expect(value.scenes).toHaveLength(3);
    expect(value.scenes[0]).toEqual({ text: expect.any(String), seconds: 4 });
    expect(new Set(value.tags).size).toBe(2);
    expect(value.tree.children).toEqual(expect.any(Array));
    expect(value).toHaveProperty("extra");
  });

  it("rejects a schema it cannot satisfy", () => {
    expect(() => sampleFromSchema({ $ref: "#/$defs/missing" })).toThrow("$ref");
    expect(() => sampleFromSchema({ type: "integer", minimum: 3, maximum: 2 })).toThrow("range");
  });
});

async function listen(server) {
  servers.push(server);
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${server.address().port}`;
}

/** Real HTTP bucket, for the CLI, which cannot take an injected fetch. */
async function httpStorage() {
  const files = {};
  const url = await listen(
    createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const key = req.url.split("?")[0].split("/").pop();
      files[key] = { body: Buffer.concat(chunks), type: req.headers["content-type"] };
      res.end();
    }),
  );
  return { files, root: `${url}/grok-videos` };
}

describe("webhook server", () => {
  async function start() {
    const storage = fakeStorage();
    let onResult;
    const finished = new Promise((done) => {
      onResult = done;
    });
    const url = await listen(createBotServer({ secret: SECRET, fetch: storage.fetch, onResult }));
    const send = (body, signature) =>
      fetch(url, { method: "POST", headers: { "X-Signature": signature }, body });
    return { storage, finished, send };
  }

  it("answers 200 to a signed job and then uploads", async () => {
    const { storage, finished, send } = await start();
    const body = JSON.stringify(job("image", {}, { prompt: "café y té" }));
    const res = await send(body, (await signWebhookBody(SECRET, body)).header);
    expect(res.status).toBe(200);
    expect((await finished).ok).toBe(true);
    expect(storage.files).toHaveProperty([`${jobId}.png`]);
  });

  it("rejects a wrong, stale or tampered signature", async () => {
    const { storage, send } = await start();
    const body = JSON.stringify(job("image"));
    const wrong = (await signWebhookBody("other", body)).header;
    const stale = (await signWebhookBody(SECRET, body, 1710000000)).header;
    const good = (await signWebhookBody(SECRET, body)).header;
    expect((await send(body, wrong)).status).toBe(401);
    expect((await send(body, stale)).status).toBe(401);
    expect((await send(`${body} `, good)).status).toBe(401);
    expect(storage.files).toEqual({});
  });
});

describe("command line", () => {
  it("runs a job file, and writes the error file with --fail", async () => {
    const { files, root } = await httpStorage();
    const path = join(dir, "job.json");
    writeFileSync(path, JSON.stringify(job("text", {}, {}, root)));
    const run = promisify(execFile);
    await run(process.execPath, [SCRIPT, path]);
    expect(files).toHaveProperty([`${jobId}.json`]);
    delete files[`${jobId}.json`];
    await run(process.execPath, [SCRIPT, path, "--fail"]);
    expect(files).not.toHaveProperty([`${jobId}.json`]);
    expect(JSON.parse(files[`${jobId}.error.json`].body).error).toContain("forced");
  });

  it("reads a job from stdin", async () => {
    const { files, root } = await httpStorage();
    const child = spawn(process.execPath, [SCRIPT], { stdio: ["pipe", "ignore", "inherit"] });
    child.stdin.end(JSON.stringify(job("text", {}, {}, root)));
    const code = await new Promise((done) => child.on("close", done));
    expect(code).toBe(0);
    expect(files).toHaveProperty([`${jobId}.json`]);
  });
});
