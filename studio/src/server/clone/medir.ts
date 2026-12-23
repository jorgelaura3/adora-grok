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

/** Guarda los cuadros y el sonido en el almacén. FFmpeg ya endereza los videos grabados con el teléfono girado. */
export async function medir(storage: Almacen, ruta: string, signal: AbortSignal): Promise<Medidas> {
  const medio = await sondear(ruta, "video", signal).catch((e) => {
    signal.throwIfAborted();
    throw new ErrorDefinitivo(e instanceof ErrorDefinitivo && /imagen/.test(e.message)
      ? "Ese archivo solo trae sonido. Sube un video." : "No se pudo abrir el video. Puede estar dañado: expórtalo otra vez en MP4 y súbelo.");
  });
  const { duracion } = medio;
  if (duracion < MIN_SEGUNDOS) throw new ErrorDefinitivo(`El video dura ${duracion.toFixed(1).replace(".", ",")} s y es muy corto para aprender su estructura. Usa uno de al menos ${MIN_SEGUNDOS} segundos.`);
  // Medio segundo de margen: muchas apps exportan "3 minutos" con unos cuadros de más.
  if (duracion > MAX_SEGUNDOS + 0.5) throw new ErrorDefinitivo(`El video dura ${Math.floor(duracion / 60)} min ${Math.floor(duracion % 60)} s. Recórtalo a ${MAX_SEGUNDOS / 60} minutos como máximo.`);

  const dir = await mkdtemp(join(tmpdir(), "studio-clon-"));
  try {
    const cortes = ffmpeg(["-v", "error", "-i", ruta, "-map", "0:V:0", "-vf", `fps=10,scale=160:-2,select='gt(scene,${CORTE})',metadata=print:file=-`, "-an", "-f", "null", "-"], signal)
      .then(({ stdout }) => [...stdout.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1])));
    const [planos, audio] = await Promise.all([cortes.then((c) => planosDe(c, duracion)), medio.audio ? sacarAudio(storage, ruta, join(dir, "audio.mp3"), signal) : undefined]);
    const cuadros = await Promise.all(momentosDe(planos).map(async (segundo, i) => {
      const jpg = join(dir, `${i}.jpg`);
      await ffmpeg(["-v", "error", "-ss", String(segundo), "-i", ruta, "-map", "0:V:0", "-frames:v", "1",
        "-vf", "scale='min(720,iw)':'min(720,ih)':force_original_aspect_ratio=decrease", "-pix_fmt", "yuvj420p", "-q:v", "4", jpg], signal);
      // Al final de un video con la duración mal declarada puede no haber cuadro.
      if (!(await stat(jpg).catch(() => null))?.size) return null;
      const key = storage.nuevaClave("jpg");
      await storage.put(key, { path: jpg }, "image/jpeg");
      return { key, segundo };
    }));
    const buenos = cuadros.filter((c) => c !== null);
    if (!buenos.length) throw new ErrorDefinitivo("No se pudo ver ninguna imagen del video. Expórtalo otra vez en MP4 y súbelo.");
    return { duracion: centesimas(duracion), planos, cuadros: buenos, ...(audio && { audio }) };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

async function sacarAudio(storage: Almacen, ruta: string, mp3: string, signal: AbortSignal): Promise<string | undefined> {
  const { stderr } = await ffmpeg(["-i", ruta, "-map", "0:a:0", "-af", "volumedetect", "-ac", "1", "-ar", "16000", "-b:a", "48k", mp3], signal);
  const volumen = Number(/max_volume: (-?[\d.]+) dB/.exec(stderr)?.[1] ?? -Infinity);
  if (volumen < SILENCIO_DB) return undefined;
  const key = storage.nuevaClave("mp3");
  await storage.put(key, { path: mp3 }, "audio/mpeg");
  return key;
}
