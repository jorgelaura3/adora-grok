// Imágenes, clips y audios de prueba hechos con FFmpeg.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import type { Aspecto, PedidoMotor, PedidoTexto } from "../../../shared/engine.ts";
import type { Palabra } from "../../../shared/schemas.ts";

const ejecutar = promisify(execFile);
const PALABRAS_POR_SEGUNDO = 2.4;
const TAMANO: Record<Aspecto, [number, number]> = { "9:16": [270, 480], "1:1": [360, 360], "4:5": [288, 360], "16:9": [480, 270] };

export type PedidoArchivo = Exclude<PedidoMotor, PedidoTexto>;
export const FORMATO: Record<PedidoArchivo["kind"], { ext: string; contentType: string }> = {
  image: { ext: "png", contentType: "image/png" },
  video: { ext: "mp4", contentType: "video/mp4" },
  voice: { ext: "mp3", contentType: "audio/mpeg" },
  music: { ext: "mp3", contentType: "audio/mpeg" },
};

/** Escribe en `destino` un archivo real del tipo pedido; color y tono salen del texto. */
export async function crearArchivo(pedido: PedidoArchivo, destino: string, signal?: AbortSignal): Promise<{ duration?: number; words?: Palabra[] }> {
  const huella = createHash("sha256").update(pedido.prompt).digest();
  const color = `0x${huella.subarray(0, 3).toString("hex")}`;
  const tono = 220 + (huella[3]! % 12) * 20;
  const ffmpeg = (...args: string[]) => ejecutar("ffmpeg", ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args, destino], { signal });
  const mp3 = ["-ac", "1", "-c:a", "libmp3lame", "-b:a", "64k"];

  switch (pedido.kind) {
    case "image": {
      const [w, h] = TAMANO[pedido.aspect].map((n) => n * 2);
      await ffmpeg("-f", "lavfi", "-i", `color=c=${color}:s=${w}x${h}`, "-frames:v", "1");
      return {};
    }
    case "video": {
      const [w, h] = TAMANO[pedido.aspect];
      const cuadros = Math.max(1, Math.round(pedido.seconds * 24));
      const duration = cuadros / 24;
      const fuentes = [
        "-f", "lavfi", "-i", `color=c=${color}:s=${w}x${h}:r=24`,
        "-f", "lavfi", "-i", "color=c=white:s=60x60:r=24",
        ...(pedido.audio ? ["-f", "lavfi", "-i", `sine=f=${tono}:r=44100:d=${duration}`] : []),
      ];
      await ffmpeg(...fuentes,
        "-filter_complex", "[0][1]overlay=x='mod(t*90,W)':y='(H-h)/2+(H/4)*sin(t*2)',format=yuv420p[v]", "-map", "[v]",
        ...(pedido.audio ? ["-map", "2:a", "-c:a", "aac", "-b:a", "64k"] : []),
        "-frames:v", String(cuadros), "-c:v", "libx264", "-preset", "ultrafast", "-movflags", "+faststart");
      return { duration };
    }
    case "voice": {
      const words = tiempos(pedido.prompt);
      const duration = words.at(-1)?.end ?? 0.5;
      await ffmpeg("-f", "lavfi", "-i", `sine=f=${tono}:r=44100:d=${duration}`, ...mp3);
      return { duration, words };
    }
    case "music": {
      const duration = pedido.seconds;
      if (pedido.lyrics?.trim()) {
        const { words, tramos } = cantar(pedido.lyrics, duration);
        const voz = tramos.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join("+");
        await ffmpeg("-f", "lavfi", "-i", `aevalsrc='0.03*sin(2*PI*${tono / 2}*t)+0.3*sin(2*PI*${tono * 2}*t)*(${voz})':s=44100:d=${duration}`, ...mp3);
        return { duration, words };
      }
      await ffmpeg("-f", "lavfi", "-i", `aevalsrc='0.2*sin(2*PI*${tono}*t)+0.2*sin(2*PI*${tono * 1.5}*t)*gt(sin(2*PI*2*t),0)':s=44100:d=${duration}`, ...mp3);
      return { duration };
    }
  }
}

/** Canta cada bloque de la letra (separados por una línea en blanco) con una pausa entre ellos, tras una entrada y antes de un final sin voz. */
function cantar(letra: string, duracion: number): { words: Palabra[]; tramos: [number, number][] } {
  const bloques = letra.split(/\n\s*\n/).map((b) => tiempos(b)).filter((b) => b.length);
  const desde = duracion * 0.08, pausa = 0.4;
  const escala = (duracion * 0.82 - pausa * (bloques.length - 1)) / bloques.reduce((s, b) => s + b.at(-1)!.end, 0);
  let t = desde;
  const words: Palabra[] = [], tramos: [number, number][] = [];
  for (const b of bloques) {
    words.push(...b.map((w) => ({ text: w.text, start: t + w.start * escala, end: t + w.end * escala })));
    const fin = t + b.at(-1)!.end * escala;
    tramos.push([t, fin]);
    t = fin + pausa;
  }
  return { words, tramos };
}

/** Reparte ~2,4 palabras por segundo; las largas duran más. */
function tiempos(texto: string): Palabra[] {
  const palabras = texto.replace(/\[\[[^\]]*\]\]/g, " ").split(/\s+/).filter(Boolean);
  const pesos = palabras.map((p) => p.length + 3);
  const total = pesos.reduce((a, b) => a + b, 0);
  const duracion = palabras.length / PALABRAS_POR_SEGUNDO;
  const seg = (n: number) => Math.round((n / total) * duracion * 1000) / 1000;
  let acumulado = 0;
  return palabras.map((text, i) => {
    const start = seg(acumulado);
    acumulado += pesos[i]!;
    return { text, start, end: seg(acumulado) };
  });
}
