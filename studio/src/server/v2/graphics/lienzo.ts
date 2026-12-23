// Lo común a todo lo que se dibuja cuadro a cuadro: movimiento, texto ajustado y paso de SVG a video.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { ajustar, dibujarPuntos, texto, type Caja, type Peso } from "../../montage/dibujo.ts";
import type { Lienzo } from "../../montage/ffmpeg.ts";

/** Todo se diseña sobre esta medida y se escala a la del video. */
export const ANCHO = 1080, ALTO = 1920;
export const FPS = 30;
/** Subtítulos más abajo que en un clip normal: dejan sitio al dibujo y siguen por encima de los botones de la red. */
export const FRANJA = { desde: 0.67, hasta: 0.8 };
/** Donde puede haber texto o figuras: bajo la barra de la red y encima de los subtítulos. */
export const ESCENARIO = { izquierda: 80, derecha: 1000, arriba: 200, abajo: Math.floor(ALTO * FRANJA.desde) - 30 };

const limitar = (x: number) => Math.min(1, Math.max(0, x));
/** Avance de 0 a 1 entre `desde` y `desde + dura`. */
export const tramo = (t: number, desde: number, dura: number) => limitar((t - desde) / dura);
export const suave = (x: number) => 1 - (1 - x) ** 3;
export const parejo = (x: number) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
/** Se pasa un poco y vuelve. */
export const rebote = (x: number) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;
export const mezclar = (a: number, b: number, x: number) => a + (b - a) * x;
export const vaiven = (t: number, periodo: number, fase = 0) => Math.sin((t / periodo + fase) * 2 * Math.PI);

export const n = (x: number) => String(Math.round(x * 10) / 10);

/** Ojo: con `o` menor que 1 debe quedar cerca del lienzo; resvg cierra el proceso entero si algo translúcido cae muy lejos. */
export function grupo(cuerpo: string, { x = 0, y = 0, s = 1, sx = 1, r = 0, o = 1 }: { x?: number; y?: number; s?: number; /** -1 lo refleja. */ sx?: number; r?: number; o?: number }): string {
  if (o <= 0.01 || s <= 0.01) return "";
  return `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(r)}) scale(${(s * sx).toFixed(4)} ${s.toFixed(4)})"${o < 1 ? ` opacity="${o.toFixed(2)}"` : ""}>${cuerpo}</g>`;
}

/** Azar repetible: el mismo dibujo en cada cuadro y en cada intento. */
export function azar(semilla: number) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

export interface TextoPuesto { ancho: number; alto: number; tam: number; lineas: string[]; dibujar(t: number, desde: number): string }
/** Se mide una sola vez. Las líneas entran una tras otra; `y` es el borde de arriba, o el centro con `centrado`. */
export function ponerTexto(t: string, caja: Caja, { x, y, color, centrado = false, ancla = "middle" }: {
  x: number; y: number; color: string; centrado?: boolean; ancla?: "start" | "middle";
}): TextoPuesto {
  const a = ajustar(t, caja), arriba = centrado ? y - a.alto / 2 : y;
  return {
    ...a,
    dibujar: (ahora, desde) => a.lineas.map((l, i) => {
      const p = suave(tramo(ahora, desde + i * 0.09, 0.4));
      return grupo(texto(l, x, 0, a.tam, caja.peso as Peso, `fill="${color}" text-anchor="${ancla}"`), { y: arriba + a.paso * (i + 0.5) + a.tam * 0.35 + (1 - p) * 36, o: p });
    }).join(""),
  };
}

/** SVG del cuadro en el segundo `t`, sobre ANCHO × ALTO. */
export type Escenografia = (t: number) => string;

const EN_VUELO = 4;
/** Los cuadros pasan directo a FFmpeg: en memoria hay como mucho EN_VUELO. */
export async function animar(cuadro: Escenografia, segundos: number, { ancho, alto }: Lienzo, salida: string, signal: AbortSignal, onProgress?: (v: number) => void) {
  signal.throwIfAborted();
  const total = Math.max(1, Math.ceil(segundos * FPS - 1e-6));
  const hijo = spawn("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${ancho}x${alto}`, "-r", String(FPS), "-i", "pipe:0",
    "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
    "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-movflags", "+faststart", salida,
  ], { stdio: ["pipe", "ignore", "pipe"] });
  let queja = "", roto: unknown;
  hijo.stderr.on("data", (d: Buffer) => { queja = (queja + d.toString()).slice(-2000); });
  const fin = new Promise<number | null>((ok) => { hijo.once("close", ok); hijo.once("error", (e) => { roto = e; ok(null); }); });
  // Si FFmpeg se cae, la escritura falla: el motivo útil es el suyo, que se lee al cerrar.
  hijo.stdin.on("error", () => {});
  const matar = () => { hijo.kill("SIGKILL"); };
  signal.addEventListener("abort", matar, { once: true });
  try {
    const cola: Promise<Uint8Array>[] = [];
    let pedido = 0;
    for (let i = 0; i < total && hijo.stdin.writable; i++) {
      while (pedido < total && cola.length < EN_VUELO) {
        const p = dibujarPuntos(ancho, alto, `0 0 ${n(ALTO * ancho / alto)} ${ALTO}`, cuadro(pedido++ / FPS));
        p.catch(() => {});
        cola.push(p);
      }
      const puntos = await cola.shift()!;
      signal.throwIfAborted();
      if (!hijo.stdin.write(puntos)) await Promise.race([once(hijo.stdin, "drain").catch(() => {}), fin]);
      onProgress?.((i + 1) / total);
    }
    hijo.stdin.end();
    const codigo = await fin;
    signal.throwIfAborted();
    if (roto) throw roto;
    if (codigo !== 0) throw new Error(`FFmpeg no pudo guardar el dibujo: ${queja.trim()}`);
  } catch (e) {
    matar();
    await fin;
    throw e;
  } finally {
    signal.removeEventListener("abort", matar);
  }
}
