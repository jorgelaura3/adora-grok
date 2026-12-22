import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { AwsClient } from "aws4fetch";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ArchivoInfo } from "../src/server/contracts.ts";
import { detectarTipo } from "../src/server/storage/tipos.ts";
import { appDePrueba } from "./helpers.ts";

const MB = 1024 * 1024;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const muestras: Record<string, Buffer<ArrayBuffer>> = {};
let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "t03-"));
  const video = ["-f", "lavfi", "-i", "testsrc=s=64x64:r=10:d=0.5"];
  const audio = ["-f", "lavfi", "-i", "sine=d=0.3"];
  const crear = (nombre: string, args: string[]) => {
    execFileSync("ffmpeg", ["-v", "error", "-y", ...args, join(dir, nombre)]);
    muestras[nombre] = Buffer.from(readFileSync(join(dir, nombre)));
  };
  crear("foto.jpg", [...video, "-frames:v", "1"]);
  crear("foto.png", [...video, "-frames:v", "1"]);
  crear("clip.mp4", [...video, "-pix_fmt", "yuv420p"]);
  crear("clip.mov", [...video, "-pix_fmt", "yuv420p"]);
  crear("clip.mkv", [...video, "-pix_fmt", "yuv420p"]);
  crear("voz.wav", audio);
  crear("voz.mp3", audio);
  crear("sin-id3.mp3", [...audio, "-id3v2_version", "0", "-write_xing", "0"]);
  crear("voz.m4a", audio);
  crear("solo-audio.mp4", audio);
  crear("voz.aac", audio);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
afterEach(() => vi.unstubAllGlobals());

type App = Awaited<ReturnType<typeof appDePrueba>>;
function subir(s: App, data: Uint8Array<ArrayBuffer>, nombre: string, type = "") {
  const body = new FormData();
  body.set("file", new File([data], nombre, { type }));
  return s.app.request("/api/files", { method: "POST", body });
}
const bytes = async (r: Response) => Buffer.from(await r.arrayBuffer());

describe("detección del tipo real", () => {
  it.each([
    ["foto.jpg", "jpg"], ["foto.png", "png"], ["clip.mp4", "mp4"], ["clip.mov", "mov"], ["voz.wav", "wav"],
    ["voz.mp3", "mp3"], ["sin-id3.mp3", "mp3"], ["voz.m4a", "m4a"], ["solo-audio.mp4", "m4a"],
  ])("%s es %s", (nombre, ext) => expect(detectarTipo(muestras[nombre]!)?.ext).toBe(ext));
  it("reconoce WebP y WebM por su cabecera", () => {
    expect(detectarTipo(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))?.ext).toBe("webp");
    expect(detectarTipo(Buffer.concat([Buffer.from("1a45dfa39f4286810142f7810142f2810442f381084282847765626d", "hex")]))?.ext).toBe("webm");
  });
  it("descarta MKV, AAC, HEIC, texto y archivos vacíos", () => {
    const heic = Buffer.from("\0\0\0\x18ftypheic\0\0\0\0mif1heic", "latin1");
    for (const b of [muestras["clip.mkv"]!, muestras["voz.aac"]!, heic, Buffer.from("<html>hola, no soy una foto"), Buffer.alloc(0)])
      expect(detectarTipo(b)).toBeNull();
  });
});

describe("disco local", () => {
  it.each([["foto.jpg", "image/jpeg", "jpg"], ["clip.mp4", "video/mp4", "mp4"]])("sube, lee y descarga %s", async (nombre, tipo, ext) => {
    const s = await appDePrueba();
    const data = muestras[nombre]!;
    const r = await subir(s, data, "engaño.txt", "text/plain");
    expect(r.status).toBe(201);
    const info = (await r.json()) as ArchivoInfo;
    expect(info).toEqual({ key: expect.stringMatching(new RegExp(`^${UUID}\\.${ext}$`)), size: data.length, contentType: tipo });

    const leido = await s.app.request(`/api/files/${info.key}`);
    expect(leido.status).toBe(200);
    expect(leido.headers.get("content-type")).toBe(tipo);
    expect(leido.headers.get("content-disposition")).toBeNull();
    expect(await bytes(leido)).toEqual(data);

    const bajada = await s.app.request(`/api/files/${info.key}?download=${encodeURIComponent('Vídeo "1".mp4')}`);
    expect(bajada.headers.get("content-disposition")).toBe(`attachment; filename="Video _1_.mp4"; filename*=UTF-8''V%C3%ADdeo%20_1_.mp4`);
    expect(await bytes(bajada)).toEqual(data);
    // Sin restos temporales de la escritura.
    expect(readdirSync(join(s.dir, "files"))).toEqual([info.key]);
  });

  it("responde HEAD y tramos de video", async () => {
    const s = await appDePrueba();
    const data = muestras["clip.mp4"]!;
    const { key } = (await (await subir(s, data, "a.mp4")).json()) as ArchivoInfo;
    const head = await s.app.request(`/api/files/${key}`, { method: "HEAD" });
    expect([head.status, head.headers.get("content-length"), head.headers.get("accept-ranges")]).toEqual([200, String(data.length), "bytes"]);
    expect((await bytes(head)).length).toBe(0);

    const n = data.length;
    for (const [range, a, b] of [["bytes=0-1", 0, 1], ["bytes=100-", 100, n - 1], ["bytes=-10", n - 10, n - 1], [`bytes=5-${n * 2}`, 5, n - 1]] as const) {
      const r = await s.app.request(`/api/files/${key}`, { headers: { Range: range } });
      expect([r.status, r.headers.get("content-range"), r.headers.get("content-length")]).toEqual([206, `bytes ${a}-${b}/${n}`, String(b - a + 1)]);
      expect(await bytes(r)).toEqual(data.subarray(a, b + 1));
    }
    const fuera = await s.app.request(`/api/files/${key}`, { headers: { Range: `bytes=${n}-` } });
    expect([fuera.status, fuera.headers.get("content-range")]).toEqual([416, `bytes */${n}`]);
    expect((await s.app.request(`/api/files/${key}`, { headers: { Range: "bytes=0-1,4-5" } })).status).toBe(200);
  });

  it("rechaza tipos no admitidos, archivos grandes y peticiones sin archivo", async () => {
    const s = await appDePrueba();
    const relleno = (nombre: string, size: number) => { const b = Buffer.alloc(size); muestras[nombre]!.copy(b); return b; };
    expect((await subir(s, Buffer.from("<script>alert(1)</script>"), "foto.jpg", "image/jpeg")).status).toBe(415);
    expect((await subir(s, relleno("foto.jpg", 12 * MB), "a.jpg")).status).toBe(201);
    expect((await subir(s, relleno("foto.jpg", 12 * MB + 1), "a.jpg")).status).toBe(413);
    expect((await subir(s, relleno("voz.wav", 20 * MB + 1), "a.wav")).status).toBe(413);
    expect((await subir(s, relleno("clip.mp4", 80 * MB + 1), "a.mp4")).status).toBe(413);
    expect((await subir(s, relleno("clip.mp4", 82 * MB), "a.mp4")).status).toBe(413);
    expect((await s.json("/api/files", {})).status).toBe(415);
    expect((await s.app.request("/api/files", { method: "POST" })).status).toBe(400);
    const directo = await s.app.request("/api/files", { method: "POST", body: muestras["foto.png"] });
    expect(directo.status).toBe(201);
    expect(await directo.json()).toMatchObject({ contentType: "image/png", size: muestras["foto.png"]!.length });
    expect(readdirSync(join(s.dir, "files"))).toHaveLength(2);
  });

  it("no sale de su carpeta y responde 404 si no existe", async () => {
    const s = await appDePrueba();
    expect((await s.app.request("/api/files/..%2Fstudio.db")).status).toBe(400);
    expect((await s.app.request("/api/files/nada.mp4")).status).toBe(404);
    expect((await s.app.request("/api/files/nada.mp4", { method: "HEAD" })).status).toBe(404);
    await expect(s.storage.get("../studio.db")).rejects.toThrow("no válida");
    await expect(s.storage.local("nada.mp4")).rejects.toThrow("No existe");
    expect(await s.storage.head("nada.mp4")).toBeNull();
  });

  it("guarda desde una ruta y borra", async () => {
    const s = await appDePrueba();
    const key = s.storage.nuevaClave(".MP4");
    const info = await s.storage.put(key, { path: join(dir, "clip.mp4") }, "video/mp4");
    expect(await s.storage.head(key)).toEqual(info);
    expect(readFileSync(await s.storage.local(key))).toEqual(muestras["clip.mp4"]);
    await s.storage.delete(key);
    await s.storage.delete(key);
    expect(await s.storage.head(key)).toBeNull();
  });

  it("un bot local entrega y lee por HTTP con las URLs del almacén", async () => {
    const env = { PUBLIC_URL: "" };
    const s = await appDePrueba(env);
    const server = serve({ fetch: s.app.fetch, port: 0 });
    try {
      if (!server.listening) await new Promise<void>((ok) => server.once("listening", ok));
      const base = `http://localhost:${(server.address() as AddressInfo).port}`;
      const key = s.storage.nuevaClave("mp4");
      expect(s.storage.remoto).toBe(false);
      expect(await s.storage.presignPut(key, "video/mp4")).toBe(`http://localhost:0/api/files/${key}`);
      const url = (await s.storage.presignPut(key, "video/mp4")).replace("http://localhost:0", base);
      const put = await fetch(url, { method: "PUT", headers: { "Content-Type": "video/mp4" }, body: muestras["clip.mp4"] });
      expect(put.status).toBe(200);
      expect(await bytes(await fetch(url))).toEqual(muestras["clip.mp4"]);
      const tramo = await fetch(url, { headers: { Range: "bytes=0-9" } });
      expect([tramo.status, (await bytes(tramo)).length]).toEqual([206, 10]);
      const error = key.replace(".mp4", ".error.json");
      expect((await fetch(`${base}/api/files/${error}`, { method: "PUT", body: '{"error":"x"}' })).status).toBe(200);
      expect(JSON.parse(Buffer.from(await s.storage.get(error)).toString())).toEqual({ error: "x" });
    } finally { server.close(); }
  });
  it("usa PUBLIC_URL si existe", async () => {
    const s = await appDePrueba({ PUBLIC_URL: "https://studio.test/" });
    expect(await s.storage.presignGet("a.mp4")).toBe("https://studio.test/api/files/a.mp4");
  });
});

describe("R2", () => {
  const env = { R2_ACCOUNT_ID: "cuenta", R2_ACCESS_KEY_ID: "AKPRUEBA", R2_SECRET_ACCESS_KEY: "secreto-de-prueba", R2_BUCKET_NAME: "grok-videos" };
  const BASE = "https://cuenta.r2.cloudflarestorage.com/grok-videos/";

  /** Bucket en memoria detrás de fetch. */
  function bucketFalso() {
    const objetos = new Map<string, { data: Buffer; tipo: string }>();
    const pedidos: Request[] = [];
    const fallos: (number | Error)[] = [];
    vi.stubGlobal("fetch", async (req: Request) => {
      pedidos.push(req);
      const fallo = fallos.shift();
      if (fallo instanceof Error) throw fallo;
      if (fallo) return new Response("", { status: fallo });
      const u = new URL(req.url);
      expect(u.origin + u.pathname).toMatch(/^https:\/\/cuenta\.r2\.cloudflarestorage\.com\/grok-videos\/[^/]+$/);
      expect(req.headers.get("authorization")).toContain("/auto/s3/aws4_request");
      const key = u.pathname.split("/").pop()!;
      if (req.method === "PUT") { objetos.set(key, { data: await bytes(req as unknown as Response), tipo: req.headers.get("content-type")! }); return new Response(null); }
      if (req.method === "DELETE") { objetos.delete(key); return new Response(null, { status: 204 }); }
      const o = objetos.get(key);
      if (!o) return new Response(null, { status: 404 });
      return new Response(req.method === "HEAD" ? null : new Uint8Array(o.data), { headers: { "Content-Type": o.tipo, "Content-Length": String(o.data.length) } });
    });
    return { objetos, pedidos, fallos };
  }

  it("se usa solo con todas las variables R2_*", async () => {
    vi.spyOn(console, "warn").mockImplementationOnce(() => {});
    expect((await appDePrueba(env)).storage.remoto).toBe(true);
    expect((await appDePrueba({ ...env, R2_SECRET_ACCESS_KEY: "" })).storage.remoto).toBe(false);
  });

  it("firma Content-Type en la subida", async () => {
    const { storage } = await appDePrueba(env);
    const key = storage.nuevaClave("mp4");
    const url = new URL(await storage.presignPut(key, "video/mp4", 900));
    expect(url.origin + url.pathname).toBe(BASE + key);
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-type;host");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(url.searchParams.get("X-Amz-Credential")).toMatch(/^AKPRUEBA\/\d{8}\/auto\/s3\/aws4_request$/);

    // Recalcular con la misma fecha: coincide con ese tipo y cambia con otro.
    const firmaCon = async (tipo: string) => {
      const u = new URL(BASE + key);
      u.searchParams.set("X-Amz-Expires", "900");
      const c = new AwsClient({ accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY, service: "s3", region: "auto" });
      const r = await c.sign(u.toString(), { method: "PUT", headers: { "Content-Type": tipo }, aws: { signQuery: true, allHeaders: true, datetime: url.searchParams.get("X-Amz-Date")! } });
      return new URL(r.url).searchParams.get("X-Amz-Signature");
    };
    expect(await firmaCon("video/mp4")).toBe(url.searchParams.get("X-Amz-Signature"));
    expect(await firmaCon("text/html")).not.toBe(url.searchParams.get("X-Amz-Signature"));
  });

  it("firma la lectura", async () => {
    const { storage } = await appDePrueba(env);
    const url = new URL(await storage.presignGet("a.jpg"));
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
  });

  it("guarda, consulta, lee y borra", async () => {
    const { objetos } = bucketFalso();
    const { storage } = await appDePrueba(env);
    const key = storage.nuevaClave("mp4");
    expect(await storage.head(key)).toBeNull();
    const info = await storage.put(key, { path: join(dir, "clip.mp4") }, "video/mp4");
    expect(objetos.get(key)).toEqual({ data: muestras["clip.mp4"], tipo: "video/mp4" });
    expect(await storage.head(key)).toEqual(info);
    expect(Buffer.from(await storage.get(key))).toEqual(muestras["clip.mp4"]);
    await storage.delete(key);
    expect(await storage.head(key)).toBeNull();
    await expect(storage.get(key)).rejects.toThrow("No existe");
    await expect(storage.local(key)).rejects.toThrow("No existe");
  });

  it("descarga una sola vez a la caché y sirve tramos desde ella", async () => {
    const { pedidos } = bucketFalso();
    const s = await appDePrueba(env);
    const { key } = (await (await subir(s, muestras["clip.mp4"]!, "a.mp4")).json()) as ArchivoInfo;
    const [a, b] = await Promise.all([s.storage.local(key), s.storage.local(key)]);
    expect(a).toBe(b);
    expect(readFileSync(a)).toEqual(muestras["clip.mp4"]);
    const r = await s.app.request(`/api/files/${key}`, { headers: { Range: "bytes=0-3" } });
    expect([r.status, (await bytes(r)).length]).toEqual([206, 4]);
    expect(pedidos.filter((p) => p.method === "GET")).toHaveLength(1);
    // Al reemplazar el objeto, la copia vieja no se reutiliza.
    await s.storage.put(key, Buffer.from("nuevo"), "video/mp4");
    expect(readFileSync(await s.storage.local(key), "utf8")).toBe("nuevo");
  });

  it("reintenta fallos pasajeros pero no permisos", async () => {
    const { fallos, pedidos } = bucketFalso();
    const { storage } = await appDePrueba(env);
    writeFileSync(join(dir, "x.json"), "{}");
    fallos.push(503, new TypeError("fetch failed"));
    expect((await storage.put("x.json", { path: join(dir, "x.json") }, "application/json")).size).toBe(2);
    expect(pedidos).toHaveLength(3);
    fallos.push(403);
    await expect(storage.head("x.json")).rejects.toThrow("403");
    expect(pedidos).toHaveLength(4);
  });

  it("no acepta entregas por PUT en este servidor", async () => {
    const s = await appDePrueba(env);
    expect((await s.app.request("/api/files/a.mp4", { method: "PUT", body: "x" })).status).toBe(404);
  });
});
