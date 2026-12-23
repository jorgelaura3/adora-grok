// Comprueba lo que subió la persona antes de pedir nada al motor, y pone límite de tiempo a FFmpeg.
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx } from "../../contracts.ts";
import { ejecutar, sondear } from "../../montage/ffmpeg.ts";
import { ArchivoNoEncontrado } from "../../storage/claves.ts";
import { resumir } from "./comun.ts";
import type { PedidoProduccion } from "../production/tipos.ts";

const TIPO_ARCHIVOS = "grafico.archivos";
const MIN_GRABACION = 1;
const LIMITE_LECTURA = 60;

/** Pasado el tiempo mata el proceso y falla con un mensaje claro; así un archivo raro no ocupa la cola para siempre. */
export async function conLimite<T>(signal: AbortSignal, segundos: number, que: string, hacer: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const reloj = AbortSignal.timeout(segundos * 1000);
  try { return await hacer(AbortSignal.any([signal, reloj])); }
  catch (e) {
    if (reloj.aborted && !signal.aborted) throw new Error(`${que} tardó más de ${segundos} s y se detuvo.`);
    throw e;
  }
}

/** Se decodifica un cuadro: una cabecera sana no garantiza que haya imagen. */
async function seVe(ruta: string, signal: AbortSignal) {
  const { stdout } = await ejecutar("ffmpeg", ["-nostdin", "-v", "error", "-i", ruta, "-map", "0:v:0", "-frames:v", "1", "-vf", "scale=4:4", "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1"], signal);
  return stdout.length > 0;
}

interface CargaArchivos { fotos: string[]; video?: string }

/** Falla con ErrorDefinitivo, en palabras de la persona, si uno de sus archivos falta o no se puede ver. */
export async function revisarArchivos(ctx: Ctx, { fotos, video }: CargaArchivos, signal: AbortSignal): Promise<void> {
  const local = async (key: string, falta: string) => {
    try { return await ctx.storage.local(key); }
    catch (e) { throw e instanceof ArchivoNoEncontrado ? new ErrorDefinitivo(falta) : e; }
  };
  const leer = async <T>(malo: string, hacer: (s: AbortSignal) => Promise<T>): Promise<T> => {
    try { return await conLimite(signal, LIMITE_LECTURA, "Leer un archivo tuyo", hacer); }
    catch (e) { signal.throwIfAborted(); console.warn(`${malo} ${(e as Error).message}`); throw new ErrorDefinitivo(malo); }
  };
  if (video) {
    const ruta = await local(video, "No se encontró tu grabación de pantalla. Súbela otra vez.");
    const malo = "Tu grabación de pantalla no se puede usar: no tiene imagen o está dañada. Sube otra.";
    const { duracion, hay } = await leer(malo, async (s) => ({ ...await sondear(ruta, "video", s), hay: await seVe(ruta, s) }));
    if (!hay) throw new ErrorDefinitivo(malo);
    if (duracion < MIN_GRABACION) throw new ErrorDefinitivo(`Tu grabación de pantalla dura ${duracion.toFixed(1)} s. Sube una de al menos ${MIN_GRABACION} segundo.`);
  }
  for (const [i, key] of fotos.entries()) {
    const ruta = await local(key, `No se encontró la foto ${i + 1}. Súbela otra vez.`);
    const malo = `La foto ${i + 1} no se puede leer. Sube otra.`;
    if (!await leer(malo, (s) => seVe(ruta, s))) throw new ErrorDefinitivo(malo);
  }
}

export function registrarArchivos(ctx: Ctx) {
  ctx.queue.register(TIPO_ARCHIVOS, async (c: CargaArchivos, { signal }: ContextoTrabajo) => { await revisarArchivos(ctx, c, signal); return {}; }, { concurrency: 2 });
}

/** Todo pedido al motor debe esperar a lo que devuelve. */
export function comprobarArchivos(p: PedidoProduccion, archivos: CargaArchivos): string[] {
  return archivos.video || archivos.fotos.length ? [p.encolar({ type: TIPO_ARCHIVOS, key: `archivos:${resumir(archivos)}`, payload: archivos })] : [];
}
