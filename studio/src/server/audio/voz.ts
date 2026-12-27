// Trabajos de voz: una escena suelta o la narración completa repartida en escenas.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { topeAudio, type PedidoVoz } from "../../shared/engine.ts";
import type { Palabra } from "../../shared/schemas.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx } from "../contracts.ts";
import { ArchivoNoEncontrado } from "../storage/claves.ts";
import { cortesPorPalabras, cortesPorSilencio } from "./cortes.ts";
import { PALABRAS_POR_SEGUNDO } from "../script/revision.ts";
import { contradice } from "./fidelidad.ts";
import { analizar, conAire, hablaEntre, recortar, type Onda, type Tramo } from "./sonido.ts";
import { ajustar, alinear, estimarTiempos, palabrasDe, pesoTexto } from "./texto.ts";

export interface AudioVoz {
  key: string; seconds: number; words: Palabra[];
  /** Archivo que entregó el motor, del que salió este tramo. */
  original?: string;
}
interface Locucion { /** Id de la voz en el catálogo. */ voz: string; pais: string; motor?: string; /** Descripción de quien habla, para que la voz le corresponda. */ quien?: string }
export interface PedidoVozEscena extends Locucion { texto: string }
export interface PedidoNarracion extends Locucion { partes: { id: string; texto: string }[] }
export interface ResultadoNarracion {
  partes: (AudioVoz & { id: string })[];
  /** `unica`: un solo pedido cortado en partes. `partes`: un pedido por parte. */
  modo: "unica" | "partes";
}

interface Externo { id: string; motor: string }
interface EstadoNarracion { unica?: Externo | null; partes: Record<string, Externo | null> }

/** Partes ya grabadas. La cola borra `state` al fallar del todo; esto permite que Reintentar pida solo lo que falta. */
export const TABLA_PARTES = `CREATE TABLE IF NOT EXISTS narracion_partes (
  trabajo TEXT NOT NULL, parte TEXT NOT NULL, audio TEXT, PRIMARY KEY (trabajo, parte)
) WITHOUT ROWID;`;

const RITMO_IMPOSIBLE = 25;
const PAUSA_ENTRE_ESCENAS = "Haz una pausa clara de un segundo entre un párrafo y otro, con la misma voz de principio a fin.";

export function pedidoVoz(ctx: Ctx, texto: string, { voz, pais, quien }: Locucion, extra = ""): PedidoVoz {
  const { catalogo } = ctx.services;
  const v = catalogo.todo.voces.find((x) => x.id === voz);
  if (!v) throw new ErrorDefinitivo(`No existe la voz «${voz}».`);
  const p = catalogo.pais(pais);
  if (!palabrasDe(texto).length) throw new ErrorDefinitivo("Falta el texto de la voz.");
  return { kind: "voice", prompt: texto, language: p.idioma, voice: voz, style: `${v.prompt} Español ${p.habla}.${quien ? ` Es la voz de esta persona: ${quien}` : ""}${extra && ` ${extra}`}` };
}

const PAUSA_SEGUNDOS = 1;
/** Lo que un narrador lento se pasa de lo estimado. */
const HOLGURA = 1.25;

/** true si la narración entera no cabe en un audio del motor: se pide cada parte por separado desde el principio. */
export function vaPorPartes(ctx: Ctx, partes: { texto: string }[], motor?: string): boolean {
  if (partes.length < 2) return false;
  let tope: number | undefined;
  try { tope = topeAudio(ctx.engines.resolve("voice", motor), "voice"); } catch { /* sin motor listo, el pedido dirá qué falta */ }
  if (!tope) return false;
  const habla = partes.reduce((n, { texto }) => n + palabrasDe(texto).length, 0) / PALABRAS_POR_SEGUNDO;
  return habla * HOLGURA + (partes.length - 1) * PAUSA_SEGUNDOS > tope;
}

interface Entrega { key: string; ruta: string; onda: Onda & { habla: Tramo }; words?: Palabra[] }

/** Pide la voz, o retoma la que ya estaba en marcha, y revisa que lo entregado se pueda usar. */
async function pedir(ctx: Ctx, pedido: PedidoVoz, motor: string | undefined, previo: Externo | null | undefined, guardar: (e: Externo | null) => void, signal: AbortSignal): Promise<Entrega> {
  // Un id externo solo vale en el motor que lo dio, aunque el de por defecto haya cambiado.
  const id = previo?.motor ?? ctx.engines.resolve("voice", motor).id;
  const r = await ctx.engines.run(pedido, { motor: id, signal, resumeId: previo?.id, onStart: (ext) => guardar({ id: ext, motor: id }) });
  const rechazar = (motivo: string) => { guardar(null); return new Error(`La voz recibida no sirve: ${motivo}.`); };
  if (!r.key) throw rechazar("no trae archivo");
  let ruta: string, onda: Onda;
  try { ruta = await ctx.storage.local(r.key); }
  catch (e) { throw e instanceof ArchivoNoEncontrado ? rechazar("el archivo no está guardado") : e; }
  try { onda = await analizar(ruta, signal); }
  catch (e) { signal.throwIfAborted(); throw rechazar((e as Error).message); }
  const { habla } = onda;
  if (!habla) throw rechazar("no se oye nada");
  if (palabrasDe(pedido.prompt).length > 3 && pesoTexto(pedido.prompt) / (habla.fin - habla.inicio) > RITMO_IMPOSIBLE)
    throw rechazar("es demasiado corta para el texto");
  if (contradice(pedido.prompt, r.words)) throw rechazar("no dice el texto pedido");
  return { key: r.key, ruta, onda: { ...onda, habla }, words: r.words };
}

/** Guarda el tramo como audio propio, con sus palabras contadas desde su inicio. */
async function guardarTramo(ctx: Ctx, { key: original, ruta }: Entrega, texto: string, habla: Tramo, limite: Tramo, palabras: Palabra[] | null, signal: AbortSignal): Promise<AudioVoz> {
  const dir = await mkdtemp(join(tmpdir(), "studio-voz-"));
  try {
    const tramo = conAire(habla, limite);
    const salida = join(dir, "voz.wav");
    const seconds = await recortar(ruta, salida, tramo, signal);
    const words = ajustar(palabras ?? estimarTiempos(texto, habla.inicio, habla.fin), tramo.inicio, seconds);
    const key = ctx.storage.nuevaClave("wav");
    await ctx.storage.put(key, { path: salida }, "audio/wav");
    return { key, seconds, words, original };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

async function vozCompleta(ctx: Ctx, p: PedidoVozEscena, previo: Externo | null | undefined, guardar: (e: Externo | null) => void, signal: AbortSignal) {
  const e = await pedir(ctx, pedidoVoz(ctx, p.texto, p), p.motor, previo, guardar, signal);
  return guardarTramo(ctx, e, p.texto, e.onda.habla, { inicio: 0, fin: e.onda.duracion }, alinear(p.texto, e.words, e.onda.habla), signal);
}

export const vozEscena = (ctx: Ctx) => (p: PedidoVozEscena, { job, save, signal }: ContextoTrabajo) =>
  vozCompleta(ctx, p, job.state as Externo | null, save, signal);

/** Todo lo que guardó una narración, aunque no haya terminado. */
export function archivosDeNarracion(ctx: Ctx, trabajoId: string): string[] {
  const r = ctx.queue.get(trabajoId)?.result as ResultadoNarracion | null | undefined;
  const sueltas = ctx.db.prepare("SELECT audio FROM narracion_partes WHERE trabajo = ? AND audio IS NOT NULL").all(trabajoId)
    .map((f) => JSON.parse(f.audio as string) as AudioVoz);
  return [...new Set([...(r?.partes ?? []), ...sueltas].flatMap((a) => (a.original ? [a.key, a.original] : [a.key])))];
}

export const narracion = (ctx: Ctx) => async (p: PedidoNarracion, { job, save, signal, progress }: ContextoTrabajo): Promise<ResultadoNarracion> => {
  const estado = (job.state as EstadoNarracion | null) ?? { partes: {} };
  // Hay filas en cuanto se decide pedir por partes; así un reintento no vuelve a la narración completa.
  const guardadas = new Map(ctx.db.prepare("SELECT parte, audio FROM narracion_partes WHERE trabajo = ?").all(job.id)
    .map((f) => [f.parte as string, f.audio === null ? null : JSON.parse(f.audio as string) as AudioVoz]));

  const anotarPartes = () => {
    const anotar = ctx.db.prepare("INSERT OR IGNORE INTO narracion_partes (trabajo, parte) VALUES (?, ?)");
    for (const { id } of p.partes) anotar.run(job.id, id);
  };

  // Una narración completa que ya salió se recoge, aunque ahora se pediría de otra forma.
  if (!guardadas.size && !estado.unica && vaPorPartes(ctx, p.partes, p.motor)) anotarPartes();
  else if (p.partes.length > 1 && !guardadas.size) {
    const textos = p.partes.map((x) => x.texto);
    const todo = textos.join("\n\n");
    const e = await pedir(ctx, pedidoVoz(ctx, todo, p, PAUSA_ENTRE_ESCENAS), p.motor, estado.unica, (unica) => save(Object.assign(estado, { unica })), signal);
    progress(0.7);
    const palabras = alinear(todo, e.words, e.onda.habla);
    const porPalabras = palabras && cortesPorPalabras(textos, palabras, e.onda);
    const cortes = porPalabras ?? cortesPorSilencio(textos, e.onda);
    if (cortes) {
      const bordes = [0, ...cortes, e.onda.duracion];
      let n = 0;
      const partes = await Promise.all(p.partes.map(async ({ id, texto }, i) => {
        const limite = { inicio: bordes[i]!, fin: bordes[i + 1]! };
        const propias = palabras?.slice(n, (n += palabrasDe(texto).length));
        return { id, ...await guardarTramo(ctx, e, texto, hablaEntre(e.onda, limite.inicio, limite.fin), limite, porPalabras ? propias! : null, signal) };
      }));
      return { modo: "unica", partes };
    }
    // Un corte dudoso dejaría palabras en la escena equivocada: se pide cada parte por separado.
    anotarPartes();
    await ctx.storage.delete(e.key).catch((err) => console.warn(`No se pudo borrar ${e.key}: ${(err as Error).message}`));
  }

  let hechas = 0;
  const r = await Promise.allSettled(p.partes.map(async ({ id, texto }) => {
    let audio = guardadas.get(id);
    if (!audio) {
      audio = await vozCompleta(ctx, { ...p, texto }, estado.partes[id], (externo) => { estado.partes[id] = externo; save(estado); }, signal);
      ctx.db.prepare("INSERT OR REPLACE INTO narracion_partes (trabajo, parte, audio) VALUES (?, ?, ?)").run(job.id, id, JSON.stringify(audio));
    }
    progress(++hechas / p.partes.length);
    return { id, ...audio };
  }));
  signal.throwIfAborted();
  const fallos = r.flatMap((x) => (x.status === "rejected" ? [x.reason] : []));
  // Lo ya terminado queda guardado: el siguiente intento solo repite lo que falló.
  if (fallos.length) throw fallos.find((f) => f instanceof ErrorDefinitivo) ?? fallos[0];
  return { modo: "partes", partes: r.map((x) => (x as PromiseFulfilledResult<AudioVoz & { id: string }>).value) };
};
