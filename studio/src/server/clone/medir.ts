// Lo que se saca del video sin IA: duración, cortes, cuadros y sonido.
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorDefinitivo, type Almacen } from "../contracts.ts";
import { ffmpeg, sondear } from "../montage/ffmpeg.ts";

export const MIN_SEGUNDOS = 4;
export const MAX_SEGUNDOS = 180;
const MAX_CUADROS = 8;
/** Diferencia entre cuadros, de 0 a 1, desde la que se considera un corte. */
const CORTE = 0.3;
/** Dos cambios más juntos son un destello, no una escena. */
const MIN_PLANO = 0.4;
const SILENCIO_DB = -50;

export interface Tramo { inicio: number; fin: number }
export interface Medidas {
  duracion: number;
  /** De un corte al siguiente. */
  planos: Tramo[];
  cuadros: { key: string; segundo: number }[];
  /** Falta si el video no tiene sonido o está en silencio. */
  audio?: string;
  avisos: string[];
}

const centesimas = (n: number) => Math.round(n * 100) / 100;

export function planosDe(cortes: number[], duracion: number): Tramo[] {
  const bordes = [0];
  for (const c of cortes) if (c - bordes.at(-1)! >= MIN_PLANO && duracion - c >= MIN_PLANO) bordes.push(c);
  return bordes.map((inicio, i) => ({ inicio: centesimas(inicio), fin: centesimas(bordes[i + 1] ?? duracion) }));
}
/** Un cuadro por plano; con pocos planos se parten los largos y con muchos se saltan algunos, siempre con el primero y el último. */
export function momentosDe(planos: Tramo[]): number[] {
  const t = [...planos];
  while (t.length < MAX_CUADROS) {
    const i = t.reduce((a, x, j) => (x.fin - x.inicio > t[a]!.fin - t[a]!.inicio ? j : a), 0);
    const { inicio, fin } = t[i]!;
    if (fin - inicio < 2) break;
    const medio = (inicio + fin) / 2;
    t.splice(i, 1, { inicio, fin: medio }, { inicio: medio, fin });
  }
  const n = Math.min(MAX_CUADROS, t.length);
  return Array.from({ length: n }, (_, i) => t[n === 1 ? 0 : Math.round((i * (t.length - 1)) / (n - 1))]!).map((x) => centesimas((x.inicio + x.fin) / 2));
}

/** Con todos los núcleos, un video 4K ocupa varios GB: cada hilo guarda sus propias imágenes. */
const POCOS_HILOS = ["-threads", "2", "-filter_threads", "1"];

/** Cortes y hasta dónde se puede ver: un archivo a medio copiar declara más de lo que trae. */
async function recorrer(ruta: string, signal: AbortSignal) {
  // Con `gte(scene,0)` pasan todos los cuadros y cada uno lleva su diferencia con el anterior.
  const { stdout } = await ffmpeg(["-v", "error", ...POCOS_HILOS, "-i", ruta, "-map", "0:V:0", "-vf", "fps=10,scale=160:-2,select='gte(scene,0)',metadata=print:file=-", "-an", "-f", "null", "-"], signal);
  const cuadros = [...stdout.matchAll(/pts_time:([\d.]+)\s+lavfi\.scene_score=([\d.]+)/g)].map((m) => ({ t: Number(m[1]), cambio: Number(m[2]) }));
  return { cortes: cuadros.filter((c) => c.cambio > CORTE).map((c) => c.t), visto: cuadros.length ? cuadros.at(-1)!.t + 0.1 : 0 };
}

const DANADO = "No se pudo abrir el video. Puede estar dañado: expórtalo otra vez en MP4 y súbelo.";
const segundos = (n: number) => `${n.toFixed(1).replace(".", ",")} s`;

/** Guarda los cuadros y el sonido en el almacén. FFmpeg ya endereza los videos grabados con el teléfono girado. */
export async function medir(storage: Almacen, ruta: string, signal: AbortSignal): Promise<Medidas> {
  signal.throwIfAborted();
  const definitivo = (mensaje: string) => (e: unknown): never => {
    signal.throwIfAborted();
    throw new ErrorDefinitivo(e instanceof ErrorDefinitivo && /imagen/.test(e.message) ? "Ese archivo solo trae sonido. Sube un video." : mensaje);
  };
  const medio = await sondear(ruta, "video", signal).catch(definitivo(DANADO));
  // Medio segundo de margen: muchas apps exportan "3 minutos" con unos cuadros de más.
  if (medio.duracion > MAX_SEGUNDOS + 0.5) throw new ErrorDefinitivo(`El video dura ${Math.floor(medio.duracion / 60)} min ${Math.floor(medio.duracion % 60)} s. Recórtalo a ${MAX_SEGUNDOS / 60} minutos como máximo.`);
  const muyCorto = (d: number) => { if (d < MIN_SEGUNDOS) throw new ErrorDefinitivo(`El video dura ${segundos(d)} y es muy corto para aprender su estructura. Usa uno de al menos ${MIN_SEGUNDOS} segundos.`); };
  muyCorto(medio.duracion);

  const avisos: string[] = [];
  const guardadas: string[] = [];
  const guardar = async (path: string, ext: string, tipo: string) => {
    const key = storage.nuevaClave(ext);
    await storage.put(key, { path }, tipo);
    guardadas.push(key);
    return key;
  };
  const dir = await mkdtemp(join(tmpdir(), "studio-clon-"));
  try {
    // De a un proceso: juntos multiplican la memoria.
    const { cortes, visto } = await recorrer(ruta, signal).catch(definitivo(DANADO));
    let { duracion } = medio;
    if (duracion - visto > Math.max(1, duracion * 0.05)) {
      if (visto < MIN_SEGUNDOS) throw new ErrorDefinitivo(`El archivo está incompleto: solo se pueden ver ${segundos(visto)} de ${segundos(duracion)}. Expórtalo o descárgalo otra vez.`);
      avisos.push(`El archivo parece incompleto: debería durar ${segundos(duracion)} y solo se pueden ver ${segundos(visto)}. Analizamos esa parte.`);
      duracion = visto;
    }
    const planos = planosDe(cortes, duracion);
    const cuadros: Medidas["cuadros"] = [];
    for (const [i, segundo] of momentosDe(planos).entries()) {
      const jpg = join(dir, `${i}.jpg`);
      await ffmpeg(["-v", "error", ...POCOS_HILOS, "-ss", String(segundo), "-i", ruta, "-map", "0:V:0", "-frames:v", "1",
        "-vf", "scale='min(720,iw)':'min(720,ih)':force_original_aspect_ratio=decrease", "-pix_fmt", "yuvj420p", "-q:v", "4", jpg], signal).catch(() => signal.throwIfAborted());
      // Al final de un video con la duración mal declarada, o en un tramo dañado, puede no haber cuadro.
      if ((await stat(jpg).catch(() => null))?.size) cuadros.push({ key: await guardar(jpg, "jpg", "image/jpeg"), segundo });
    }
    if (!cuadros.length) throw new ErrorDefinitivo("No se pudo ver ninguna imagen del video. Expórtalo otra vez en MP4 y súbelo.");
    const sonido = medio.audio ? await sacarAudio(ruta, join(dir, "audio.mp3"), duracion, signal) : "nada";
    if (sonido === "ilegible") avisos.push("El sonido del archivo está dañado o en un formato que no se puede abrir.");
    const audio = sonido === "listo" ? await guardar(join(dir, "audio.mp3"), "mp3", "audio/mpeg") : undefined;
    return { duracion: centesimas(duracion), planos, cuadros, avisos, ...(audio && { audio }) };
  } catch (e) {
    await borrarArchivos(storage, guardadas);
    throw e;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export const borrarArchivos = (storage: Almacen, claves: string[]) =>
  Promise.all(claves.map((k) => storage.delete(k).catch((e) => console.warn(`No se pudo borrar ${k}: ${(e as Error).message}`))));

async function sacarAudio(ruta: string, mp3: string, duracion: number, signal: AbortSignal): Promise<"listo" | "nada" | "ilegible"> {
  const r = await ffmpeg(["-i", ruta, "-map", "0:a:0", "-t", String(duracion), "-af", "volumedetect", "-ac", "1", "-ar", "16000", "-b:a", "48k", mp3], signal)
    .catch(() => { signal.throwIfAborted(); return null; });
  const volumen = /max_volume: (-?[\d.]+|-inf) dB/.exec(r?.stderr ?? "")?.[1];
  if (volumen === undefined) return "ilegible";
  return volumen === "-inf" || Number(volumen) < SILENCIO_DB ? "nada" : "listo";
}
