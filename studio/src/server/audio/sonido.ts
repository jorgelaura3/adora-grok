// Medir, cortar y nivelar audio con FFmpeg.
import { execFile } from "node:child_process";

const HZ = 16_000;
const VENTANA = 0.01;
/** Aire que se deja antes y después de la voz. */
const AIRE = 0.1;

export interface Tramo { inicio: number; fin: number }
export interface Onda { duracion: number; /** null si no se oye nada. */ habla: Tramo | null; /** Pausas dentro del habla. */ silencios: Tramo[] }

function ejecutar(bin: string, args: string[], signal?: AbortSignal) {
  return new Promise<{ stdout: Buffer; stderr: string }>((ok, mal) => {
    execFile(bin, args, { signal, encoding: "buffer", maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return ok({ stdout, stderr: String(stderr) });
      if (signal?.aborted) return mal(signal.reason);
      mal(new Error(`${bin} falló: ${String(stderr).trim().split("\n").slice(-3).join(" | ") || error.message}`));
    });
  });
}
export const ffmpeg = (args: string[], signal?: AbortSignal) =>
  ejecutar("ffmpeg", ["-hide_banner", "-nostdin", "-nostats", "-y", ...args], signal);

/** Lee el audio y busca dónde hay voz. El umbral depende de su volumen, así una voz baja no pasa por silencio. */
export async function analizar(ruta: string, signal?: AbortSignal): Promise<Onda> {
  const { stdout } = await ffmpeg(["-v", "error", "-i", ruta, "-map", "0:a:0", "-ac", "1", "-ar", String(HZ), "-f", "s16le", "-"], signal);
  const muestras = new Int16Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.length & ~1)));
  const paso = HZ * VENTANA;
  const niveles: number[] = [];
  for (let i = 0; i < muestras.length; i += paso) {
    const fin = Math.min(i + paso, muestras.length);
    let suma = 0;
    for (let j = i; j < fin; j++) suma += (muestras[j]! / 32768) ** 2;
    niveles.push(Math.sqrt(suma / (fin - i)));
  }
  const duracion = muestras.length / HZ;
  const umbral = Math.max(0.001, niveles.reduce((a, b) => Math.max(a, b), 0) * 10 ** (-35 / 20));

  const voces: Tramo[] = [];
  for (let i = 0; i < niveles.length; i++) {
    if (niveles[i]! <= umbral) continue;
    let j = i;
    while (j < niveles.length && niveles[j]! > umbral) j++;
    // Un chasquido suelto no es voz.
    if (j - i >= 3) voces.push({ inicio: i * VENTANA, fin: Math.min(j * VENTANA, duracion) });
    i = j;
  }
  if (!voces.length) return { duracion, habla: null, silencios: [] };
  const silencios = voces.slice(1)
    .map((v, i) => ({ inicio: voces[i]!.fin, fin: v.inicio }))
    .filter((s) => s.fin - s.inicio >= 0.1);
  return { duracion, habla: { inicio: voces[0]!.inicio, fin: voces.at(-1)!.fin }, silencios };
}

/** El habla que cae entre `desde` y `hasta`, sin las pausas de los bordes. */
export function hablaEntre(onda: Onda, desde: number, hasta: number): Tramo {
  const h = onda.habla ?? { inicio: 0, fin: onda.duracion };
  let inicio = Math.max(h.inicio, desde), fin = Math.min(h.fin, hasta);
  for (const s of onda.silencios) {
    if (s.inicio <= inicio && s.fin > inicio) inicio = s.fin;
    if (s.fin >= fin && s.inicio < fin) fin = s.inicio;
  }
  return { inicio, fin };
}

export const conAire = (t: Tramo, limite: Tramo): Tramo =>
  ({ inicio: Math.max(limite.inicio, t.inicio - AIRE), fin: Math.min(limite.fin, t.fin + AIRE) });

/** WAV: no añade relleno, así los tiempos por palabra siguen siendo exactos. */
export async function recortar(ruta: string, salida: string, { inicio, fin }: Tramo, signal?: AbortSignal): Promise<number> {
  const dura = fin - inicio;
  await ffmpeg(["-v", "error", "-i", ruta, "-map", "0:a:0", "-map_metadata", "-1", "-af",
    `asetpts=PTS-STARTPTS,atrim=start=${inicio.toFixed(4)}:end=${fin.toFixed(4)},asetpts=PTS-STARTPTS,afade=t=in:d=0.005,afade=t=out:st=${Math.max(0, dura - 0.005).toFixed(4)}:d=0.005`,
    "-c:a", "pcm_s16le", salida], signal);
  return medirDuracion(salida, signal);
}

export async function medirDuracion(ruta: string, signal?: AbortSignal): Promise<number> {
  const { stdout } = await ejecutar("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=duration:format=duration", "-of", "json", ruta], signal);
  const d = JSON.parse(String(stdout)) as { streams?: { duration?: string }[]; format?: { duration?: string } };
  if (!d.streams?.length) throw new Error("El archivo no tiene audio");
  return Math.round(Number(d.streams[0]!.duration ?? d.format?.duration) * 1000) / 1000;
}

const PICO = -1.5;
async function medirVolumen(ruta: string, lufs: number, signal?: AbortSignal) {
  const { stderr } = await ffmpeg(["-i", ruta, "-map", "0:a:0", "-af", `loudnorm=I=${lufs}:TP=${PICO}:LRA=20:print_format=json`, "-f", "null", "-"], signal);
  return JSON.parse(stderr.slice(stderr.lastIndexOf("{"), stderr.lastIndexOf("}") + 1)) as Record<"input_i" | "input_tp" | "input_lra" | "input_thresh" | "target_offset", string>;
}
/** Volumen integrado en LUFS; -Infinity si es silencio. */
export const volumen = async (ruta: string, signal?: AbortSignal) => Number((await medirVolumen(ruta, -14, signal)).input_i);

/** Lleva `ruta` (audio, o video sin tocar su imagen) al volumen pedido. false si es silencio y no se creó nada. */
export async function normalizarArchivo(ruta: string, salida: string, { lufs = -14, signal }: { lufs?: number; signal?: AbortSignal } = {}): Promise<boolean> {
  const m = await medirVolumen(ruta, lufs, signal);
  if (!Number.isFinite(Number(m.input_i))) return false;
  const escribir = (af: string) => ffmpeg(["-v", "error", "-i", ruta, "-map", "0:v:0?", "-map", "0:a:0", "-c:v", "copy",
    "-af", `${af},aresample=48000`, "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", salida], signal);
  await escribir(`loudnorm=I=${lufs}:TP=${PICO}:LRA=20:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`);
  // En audios muy cortos o con picos altos loudnorm puede quedarse lejos: ganancia directa con limitador.
  let queda = lufs - await volumen(salida, signal);
  let db = lufs - Number(m.input_i);
  for (let i = 0; i < 8 && Math.abs(queda) > 0.5; i++) {
    await escribir(`volume=${db.toFixed(2)}dB,aresample=192000,alimiter=limit=${(10 ** (PICO / 20)).toFixed(4)}:level=false`);
    queda = lufs - await volumen(salida, signal);
    db += queda;
  }
  return true;
}
