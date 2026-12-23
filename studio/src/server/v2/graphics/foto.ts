// Fotos de la persona dentro de un dibujo: pequeñas, porque se decodifican en cada cuadro.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ejecutar, ffmpeg } from "../../montage/ffmpeg.ts";
import { n } from "./lienzo.ts";

export interface Foto { href: string; /** Ancho entre alto. */ forma: number }

export async function prepararFoto(ruta: string, dir: string, signal: AbortSignal): Promise<Foto> {
  const salida = join(dir, "foto.jpg");
  // Lo transparente queda blanco, como el marco.
  await ffmpeg(["-i", ruta, "-frames:v", "1", "-filter_complex",
    "[0:v]scale=w='min(720,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease,format=rgba,split[a][b];[a]lutrgb=r=255:g=255:b=255:a=255[f];[f][b]overlay=format=rgb,format=yuvj444p[o]",
    "-map", "[o]", "-q:v", "3", salida], signal);
  const { stdout } = await ejecutar("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", salida], signal);
  const [w, h] = stdout.trim().split(",").map(Number);
  return { href: `data:image/jpeg;base64,${(await readFile(salida)).toString("base64")}`, forma: w! / h! };
}

/** Medidas de la foto entera dentro de una caja. */
export function encajar({ forma }: Foto, ancho: number, alto: number) {
  const w = Math.min(ancho, alto * forma);
  return { w, h: w / forma };
}

/** Centrada en el origen, sin recortes, con borde blanco y sombra. */
export function enmarcar(foto: Foto, ancho: number, alto: number, id: string, borde = 18, color = "#fff"): string {
  const { w, h } = encajar(foto, ancho - borde * 2, alto - borde * 2);
  const W = w + borde * 2, H = h + borde * 2, caja = (dx: number, dy: number, extra: string) => `<rect x="${n(-W / 2 - dx)}" y="${n(-H / 2 - dx + dy)}" width="${n(W + dx * 2)}" height="${n(H + dx * 2)}" rx="${34 + dx}" ${extra}/>`;
  return caja(10, 20, 'fill="#000" opacity="0.07"') + caja(3, 14, 'fill="#000" opacity="0.1"') + caja(0, 0, `fill="${color}"`)
    + `<clipPath id="${id}"><rect x="${n(-w / 2)}" y="${n(-h / 2)}" width="${n(w)}" height="${n(h)}" rx="20"/></clipPath>`
    + `<image href="${foto.href}" x="${n(-w / 2)}" y="${n(-h / 2)}" width="${n(w)}" height="${n(h)}" clip-path="url(#${id})"/>`;
}
