// Lee y comprueba lo que la rutina dejó en el almacén. Si falla la red, lanza y se vuelve a consultar.
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { z } from "zod";
import type { EstadoMotor, TipoMotor } from "../../../shared/engine.ts";
import { Palabra } from "../../../shared/schemas.ts";
import { ErrorDefinitivo, type Almacen } from "../../contracts.ts";
import { ArchivoNoEncontrado } from "../../storage/claves.ts";
import { detectarTipo, type Familia } from "../../storage/tipos.ts";

const FAMILIA: Record<Exclude<TipoMotor, "text">, Familia> = { image: "imagen", video: "video", voice: "audio", music: "audio" };
/** Los dos prefijos que fija la rutina; cualquier otro motivo puede ser pasajero. */
const DEFINITIVO = /^(unsupported|refused):/i;

const fallo = (error: string, retryable = true): EstadoMotor => ({ status: "failed", error, retryable });
const leer = async (s: Almacen, key: string) => new TextDecoder().decode(await s.get(key));

export async function leerError(s: Almacen, key: string): Promise<EstadoMotor> {
  const crudo = await leer(s, key);
  let texto = crudo;
  try {
    const v: unknown = JSON.parse(crudo);
    const e = v && typeof v === "object" ? (v as { error?: unknown }).error : v;
    texto = typeof e === "string" ? e : "";
  } catch { /* se usa tal cual */ }
  const motivo = texto.replace(/https?:\/\/\S+/gi, "[enlace]").replace(/\s+/g, " ").trim().slice(0, 300);
  return fallo(motivo || "falló sin explicar el motivo", !DEFINITIVO.test(motivo));
}

/** Solo lo convierte: el esquema lo revisa quien pidió, que así puede explicar qué corregir. */
export async function leerTexto(s: Almacen, id: string, key: string): Promise<EstadoMotor> {
  const texto = (await leer(s, key)).replace(/^\uFEFF/, "").trim();
  let json: unknown;
  try {
    json = JSON.parse(/^```\w*\s*([\s\S]*?)\s*```$/.exec(texto)?.[1] ?? texto);
  } catch {
    return fallo("la respuesta no es JSON válido");
  }
  const { model } = await leerMeta(s, id);
  return { status: "done", result: { json, ...(model && { model }) } };
}

export async function leerMedia(s: Almacen, id: string, key: string, kind: Exclude<TipoMotor, "text">): Promise<EstadoMotor> {
  const path = await s.local(key);
  const tipo = detectarTipo(await readFile(path));
  if (tipo?.familia !== FAMILIA[kind]) return fallo(`el archivo recibido no es de ${FAMILIA[kind]}`);
  const meta = await leerMeta(s, id);
  let duration: number | undefined;
  if (kind !== "image") {
    // Manda la duración medida: la de los metadatos la escribe el bot.
    try { duration = (await medir(path)) ?? meta.duration; }
    catch (e) {
      const { code } = e as { code?: unknown };
      if (typeof code === "number") return fallo("el archivo recibido está dañado");
      // Volver a generar no lo arregla. Si solo lo interrumpieron, la próxima consulta lo mide otra vez.
      if (typeof code === "string") throw new ErrorDefinitivo("No se pudo ejecutar ffprobe para revisar el archivo. Instala FFmpeg y vuelve a intentarlo.");
      throw new Error("Se interrumpió ffprobe al revisar el archivo.");
    }
    if (!duration) return fallo("el archivo recibido no tiene duración");
  }
  // Si trae otro formato (p. ej. un JPG llamado .png) se guarda con su extensión real.
  let final = key;
  if (!key.endsWith(`.${tipo.ext}`)) {
    final = `${id}.${tipo.ext}`;
    await s.put(final, { path }, tipo.contentType);
  }
  const words = duration && meta.words && meta.words.at(-1)!.end <= duration + 0.5 ? meta.words : undefined;
  return { status: "done", result: { key: final, ...(duration && { duration }), ...(words && { words }), ...(meta.model && { model: meta.model }) } };
}

const Palabras = z.array(Palabra).min(1).refine((ws) =>
  ws.every((w, i) => w.text.trim() && w.start >= (i ? ws[i - 1]!.start : 0) && w.end >= w.start));
const Meta = z.object({
  duration: z.number().positive().optional().catch(undefined),
  words: Palabras.optional().catch(undefined),
  model: z.string().trim().min(1).max(200).optional().catch(undefined),
});

/** Es opcional y la escribe el bot: lo que no sea válido se descarta. */
async function leerMeta(s: Almacen, id: string): Promise<z.infer<typeof Meta>> {
  try {
    return Meta.parse(JSON.parse(await leer(s, `${id}.meta.json`)));
  } catch (e) {
    if (e instanceof ArchivoNoEncontrado || e instanceof SyntaxError || e instanceof z.ZodError) return {};
    throw e;
  }
}

async function medir(path: string): Promise<number | undefined> {
  const { stdout } = await promisify(execFile)("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]);
  const n = Number(stdout.trim());
  return n > 0 ? Math.round(n * 1000) / 1000 : undefined;
}
