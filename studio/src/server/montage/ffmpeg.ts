import { execFile } from "node:child_process";
import { ErrorDefinitivo } from "../contracts.ts";

export interface Lienzo { ancho: number; alto: number }

export function ejecutar(bin: "ffmpeg" | "ffprobe", args: string[], signal?: AbortSignal, cwd?: string) {
  return new Promise<{ stdout: string; stderr: string }>((ok, mal) => {
    const hijo = execFile(bin, args, { signal, cwd, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      // Con señal, execFile avisa antes de que el proceso muera: se espera a `close` para poder borrar los temporales.
      const terminar = () => {
        if (!error) return ok({ stdout, stderr });
        if (signal?.aborted) return mal(signal.reason ?? error);
        mal(new Error(`${bin} falló: ${stderr.trim().split("\n").slice(-4).join(" | ") || error.message}`));
      };
      if (hijo.pid === undefined || hijo.exitCode !== null || hijo.signalCode !== null) terminar();
      else hijo.once("close", terminar);
    });
  });
}
export const ffmpeg = (args: string[], signal?: AbortSignal, cwd?: string) =>
  ejecutar("ffmpeg", ["-hide_banner", "-nostdin", "-nostats", "-y", ...args], signal, cwd);

export interface Medio { duracion: number; audio: boolean; video: { alto: number; matriz?: string } | null }

/** Duración contada al decodificar: la cabecera de un MP3 variable puede quedarse corta. */
export async function duracionReal(ruta: string, signal?: AbortSignal) {
  const { stdout } = await ffmpeg(["-v", "error", "-i", ruta, "-map", "0:a:0", "-af", "asetpts=N/SR/TB", "-progress", "pipe:1", "-f", "null", "-"], signal);
  return Number(stdout.match(/out_time_us=(\d+)/g)?.at(-1)?.split("=")[1] ?? 0) / 1e6;
}

/** Datos reales de un archivo. `duracion` es la de la pista pedida. */
export async function sondear(ruta: string, pista: "audio" | "video", signal?: AbortSignal): Promise<Medio> {
  const { stdout } = await ejecutar("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", ruta], signal);
  const info = JSON.parse(stdout) as { streams?: Record<string, any>[]; format?: { duration?: string } };
  const de = (tipo: string) => info.streams?.find((s) => s.codec_type === tipo && !s.disposition?.attached_pic);
  const principal = de(pista);
  if (!principal) throw new ErrorDefinitivo(pista === "audio" ? "El archivo de voz no tiene sonido" : "El clip no tiene imagen");
  let duracion = pista === "audio" ? await duracionReal(ruta, signal) : Number(principal.duration ?? info.format?.duration);
  if (!(duracion > 0)) {
    // Los WebM grabados en el navegador no declaran su duración.
    const r = await ejecutar("ffprobe", ["-v", "error", "-select_streams", String(principal.index), "-show_entries", "packet=pts_time", "-of", "csv=p=0", ruta], signal);
    duracion = Math.max(0, ...r.stdout.split("\n").slice(-20).map((l) => Number.parseFloat(l) || 0));
  }
  if (!(duracion > 0)) throw new ErrorDefinitivo("No se pudo leer la duración de un archivo");
  const v = de("video");
  return { duracion, audio: !!de("audio"), video: v ? { alto: Number(v.height), matriz: v.color_space } : null };
}
