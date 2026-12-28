import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import type { Almacen } from "../contracts.ts";
import { ArchivoNoEncontrado, claveValida, tipoPorClave } from "./claves.ts";
import { claveReal } from "./disfraz.ts";
import { LIMITES, detectarTipo } from "./tipos.ts";

const MB = 1024 * 1024;
const limite = (maxSize: number) =>
  bodyLimit({ maxSize, onError: (c) => c.json({ error: `El archivo supera el máximo de ${Math.floor(maxSize / MB)} MB` }, 413) });

function claveDe(c: Context) {
  const key = claveReal(c.req.param("key") ?? "");
  if (!claveValida(key)) throw new HTTPException(400, { message: "Nombre de archivo no válido" });
  return key;
}

/** Un solo tramo `bytes=`. undefined: enviar todo; null: tramo fuera del archivo. */
function leerTramo(cabecera: string | undefined, size: number) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(cabecera?.trim() ?? "");
  if (!m || (!m[1] && !m[2])) return undefined;
  if (m[1] && m[2] && Number(m[2]) < Number(m[1])) return undefined;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

function adjunto(nombre: string) {
  const limpio = nombre.replace(/[\p{Cc}"\\/]/gu, "_").toWellFormed();
  const ascii = limpio.normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\x20-\x7e]/g, "_");
  const utf8 = encodeURIComponent(limpio).replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

export function rutasArchivos(app: Hono, storage: Almacen) {
  // El margen cubre las cabeceras del formulario; el límite exacto se revisa por tipo.
  app.post("/api/files", limite(LIMITES.video + MB), async (c) => {
    const formulario = c.req.header("content-type")?.startsWith("multipart/form-data");
    const file = formulario ? (await c.req.formData().catch(() => null))?.get("file") : undefined;
    const cuerpo = file instanceof File ? file.stream() : formulario ? null : c.req.raw.body;
    if (!cuerpo) return c.json({ error: "Falta el archivo (campo «file» o cuerpo de la petición)" }, 400);
    // A disco primero: el archivo enviado como cuerpo no se acumula en memoria.
    const dir = await mkdtemp(join(tmpdir(), "studio-subida-"));
    const path = join(dir, "archivo");
    try {
      await pipeline(Readable.fromWeb(cuerpo as import("node:stream/web").ReadableStream), createWriteStream(path));
      const data = await readFile(path);
      const tipo = detectarTipo(data);
      if (!tipo) return c.json({ error: "Formato no admitido. Usa JPG, PNG, WebP, MP4, MOV, WebM, MP3, WAV o M4A" }, 415);
      const max = LIMITES[tipo.familia];
      if (data.length > max) return c.json({ error: `El archivo supera el máximo de ${max / MB} MB para ${tipo.familia}` }, 413);
      return c.json(await storage.put(storage.nuevaClave(tipo.ext), { path }, tipo.contentType), 201);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  // También atiende HEAD.
  app.get("/api/files/:key", async (c) => {
    const key = claveDe(c);
    const headers: Record<string, string> = {
      "Content-Type": tipoPorClave(key), "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff",
    };
    const download = c.req.query("download");
    if (download !== undefined) headers["Content-Disposition"] = adjunto(download || c.req.param("key"));

    if (c.req.method === "HEAD") {
      const info = await storage.head(key);
      if (!info) return c.json({ error: "Archivo no encontrado" }, 404);
      return c.body(null, 200, { ...headers, "Content-Length": String(info.size) });
    }
    let path: string;
    try { path = await storage.local(key); }
    catch (e) {
      if (e instanceof ArchivoNoEncontrado) return c.json({ error: "Archivo no encontrado" }, 404);
      throw e;
    }
    const { size } = await stat(path);
    const tramo = leerTramo(c.req.header("range"), size);
    if (tramo === null) return c.body(null, 416, { "Content-Range": `bytes */${size}` });
    if (tramo) headers["Content-Range"] = `bytes ${tramo.start}-${tramo.end}/${size}`;
    headers["Content-Length"] = String(tramo ? tramo.end - tramo.start + 1 : size);
    return c.body(Readable.toWeb(createReadStream(path, tramo)) as ReadableStream, tramo ? 206 : 200, headers);
  });

  // Entrega de un bot en esta misma máquina. Con R2 el bot sube directo al bucket.
  if (!storage.remoto)
    app.put("/api/files/:key", limite(LIMITES.video), async (c) => {
      const key = claveDe(c);
      return c.json(await storage.put(key, new Uint8Array(await c.req.arrayBuffer()), tipoPorClave(key)));
    });
}
