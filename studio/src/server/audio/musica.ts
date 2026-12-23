// Música de fondo: archivos de la carpeta del proyecto, subidos por la persona o creados por el motor.
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, parse } from "node:path";
import { z } from "zod";
import { AssetKey } from "../../shared/schemas.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx } from "../contracts.ts";
import { tipoPorClave } from "../storage/claves.ts";
import { analizar } from "./sonido.ts";

export interface Pista { id: string; nombre: string; origen: "carpeta" | "subida" }
export interface PedidoMusicaFondo { descripcion: string; segundos: number; motor?: string }

export const CARPETA_MUSICA = join(import.meta.dirname, "../../../assets/musica");
const EXTENSIONES = new Set([".mp3", ".wav", ".m4a"]);
export const NuevaPista = z.object({ key: AssetKey, nombre: z.string().trim().min(1).max(100) });

const idDe = (nombre: string) => nombre.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
function enCarpeta(dir: string) {
  if (!existsSync(dir)) return [];
  const vistas = new Set<string>();
  return readdirSync(dir).sort().flatMap((archivo) => {
    const { name, ext } = parse(archivo);
    const id = idDe(name);
    if (!EXTENSIONES.has(ext.toLowerCase()) || !id || vistas.has(id)) return [];
    vistas.add(id);
    const limpio = name.replace(/[-_]+/g, " ").trim();
    return [{ id, nombre: limpio[0]!.toUpperCase() + limpio.slice(1), ruta: join(dir, archivo) }];
  });
}

export function crearMusica(ctx: Ctx, dir = CARPETA_MUSICA) {
  const subidas = ctx.db.prepare("SELECT key AS id, nombre FROM musica ORDER BY nombre");
  const registrada = ctx.db.prepare("SELECT 1 FROM musica WHERE key = ?");
  /** La extensión no basta: un archivo que FFmpeg no lee haría fallar el montaje. */
  const suena = async (key: string) =>
    tipoPorClave(key).startsWith("audio/") && !!(await ctx.storage.head(key))
      && !!(await analizar(await ctx.storage.local(key)).catch(() => null))?.habla;
  return {
    listar: (): Pista[] => [
      ...enCarpeta(dir).map(({ id, nombre }) => ({ id, nombre, origen: "carpeta" as const })),
      ...(subidas.all() as { id: string; nombre: string }[]).map((s) => ({ ...s, origen: "subida" as const })),
    ],
    async agregar({ key, nombre }: z.infer<typeof NuevaPista>): Promise<Pista | null> {
      if (!(await suena(key))) return null;
      ctx.db.prepare("INSERT INTO musica (key, nombre) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET nombre = excluded.nombre").run(key, nombre);
      return { id: key, nombre, origen: "subida" };
    },
    async deFondo(id: string | null | undefined): Promise<string | null> {
      if (!id) return null;
      const pista = enCarpeta(dir).find((p) => p.id === id);
      if (!pista) {
        if (registrada.get(id) || await suena(id)) return id;
        throw new ErrorDefinitivo(`La música «${id}» no existe o no se puede leer.`);
      }
      // Con R2 el archivo debe estar en el almacén; la huella evita subirlo dos veces.
      const datos = await readFile(pista.ruta);
      const key = `musica-${createHash("sha256").update(datos).digest("hex").slice(0, 32)}${extname(pista.ruta).toLowerCase()}`;
      if (!(await ctx.storage.head(key))) await ctx.storage.put(key, datos, tipoPorClave(key));
      return key;
    },
  };
}

/** La música es un adorno: si no sale, el video sigue sin ella (null). */
export const generarMusica = (ctx: Ctx) => async (p: PedidoMusicaFondo, { job, save, signal }: ContextoTrabajo) => {
  const previo = job.state as { id: string; motor: string } | null;
  try {
    const motor = previo?.motor ?? ctx.engines.resolve("music", p.motor).id;
    const r = await ctx.engines.run({ kind: "music", prompt: p.descripcion, seconds: p.segundos },
      { motor, signal, resumeId: previo?.id, onStart: (id) => save({ id, motor }) });
    const onda = r.key ? await analizar(await ctx.storage.local(r.key), signal).catch((e) => { signal.throwIfAborted(); console.warn(e); return null; }) : null;
    if (!onda?.habla) { save(null); throw new Error("La música recibida no se oye"); }
    return { key: r.key!, seconds: onda.duracion };
  } catch (e) {
    signal.throwIfAborted();
    if (!(e instanceof ErrorDefinitivo) && job.attempts < job.maxAttempts) throw e;
    console.warn(`Sin música: ${(e as Error).message}`);
    return null;
  }
};
