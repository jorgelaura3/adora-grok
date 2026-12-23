// Baja el resultado a nuestro almacén: Replicate lo borra al cabo de una hora.
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Almacen } from "../../contracts.ts";
import { tipoPorClave } from "../../storage/claves.ts";

const MAX_BYTES = 500 * 1024 * 1024;
const EXTENSIONES = { video: ["mp4", "webm", "mov"], image: ["png", "jpg", "webp"] } as const;
type Tipo = keyof typeof EXTENSIONES;

export class EnlaceVencido extends Error {}

/** La clave sale del id: tras un reinicio, lo ya bajado se reconoce y no se baja otra vez. */
export async function yaDescargado(s: Almacen, id: string, kind: Tipo): Promise<string | null> {
  for (const ext of EXTENSIONES[kind]) if (await s.head(`${id}.${ext}`)) return `${id}.${ext}`;
  return null;
}

export async function descargar(s: Almacen, id: string, kind: Tipo, url: string, headers: Record<string, string>, ms: number): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "replicate-"));
  try {
    const path = join(dir, "salida");
    let status = 0;
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(ms) });
      status = res.status;
      if (res.ok && res.body) {
        let bytes = 0;
        await pipeline(Readable.fromWeb(res.body as never), async function* (trozos: AsyncIterable<Uint8Array>) {
          for await (const t of trozos) {
            if ((bytes += t.byteLength) > MAX_BYTES) throw new Error("demasiado grande");
            yield t;
          }
        }, createWriteStream(path));
      } else await res.body?.cancel();
    } catch { throw new Error("Se cortó la descarga del resultado de Replicate."); }
    if ([401, 403, 404, 410].includes(status)) throw new EnlaceVencido("El enlace del resultado ya no funciona en Replicate.");
    if (status < 200 || status >= 300) throw new Error(`No se pudo descargar el resultado de Replicate (HTTP ${status}).`);
    const ext = /\.(\w+)$/.exec(URL.parse(url)?.pathname ?? "")?.[1]?.toLowerCase().replace("jpeg", "jpg");
    const key = `${id}.${EXTENSIONES[kind].find((e) => e === ext) ?? EXTENSIONES[kind][0]}`;
    await s.put(key, { path }, tipoPorClave(key));
    return key;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
