// La grabación de pantalla dentro de un celular dibujado. No se genera nada: solo se recorta, se escala y se enmarca.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorDefinitivo } from "../../contracts.ts";
import { guardarPng } from "../../montage/dibujo.ts";
import { ejecutar, ffmpeg, sondear, type Lienzo } from "../../montage/ffmpeg.ts";
import { conLimite } from "./archivos.ts";
import { ALTO, ANCHO, FPS, n } from "./lienzo.ts";

export interface Grabacion { duracion: number; /** Ancho entre alto, tal como se ve. */ forma: number }

export const leerGrabacion = (ruta: string, signal: AbortSignal) => conLimite(signal, 60, "Leer tu grabación", (s) => medir(ruta, s));
async function medir(ruta: string, signal: AbortSignal): Promise<Grabacion> {
  const { duracion } = await sondear(ruta, "video", signal);
  const { stdout } = await ejecutar("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_streams", "-of", "json", ruta], signal);
  const v = JSON.parse(stdout).streams?.[0] ?? {};
  const [a, b] = String(v.sample_aspect_ratio ?? "1:1").split(":").map(Number);
  const real = (v.width / v.height) * (a && b ? a / b : 1);
  if (!(real > 0)) throw new ErrorDefinitivo("No se pudo leer el tamaño de la grabación");
  // FFmpeg endereza al decodificar lo que el celular guardó girado.
  const girado = v.side_data_list?.some((d: { rotation?: number }) => Math.abs(d.rotation ?? 0) % 180 === 90);
  return { duracion, forma: girado ? 1 / real : real };
}

export interface Trozo { inicio: number; dura: number; /** Más de 1 acelera. */ velocidad: number }
/**
 * Reparte la grabación en orden entre las escenas que la muestran. Si es larga, avanza algo más rápido y salta
 * lo que no cabe; si es corta, va más lenta, repite parte y deja quieto el último cuadro.
 */
export function repartirGrabacion(duracion: number, escenas: number[]): Trozo[] {
  const total = escenas.reduce((a, b) => a + b, 0), velocidad = Math.min(1.5, Math.max(0.75, duracion / total));
  let antes = 0;
  return escenas.map((s) => {
    const dura = Math.min(duracion, s * velocidad), inicio = Math.min(duracion - dura, (antes / total) * duracion);
    antes += s;
    return { inicio, dura, velocidad };
  });
}

/** Caja de la pantalla, en el lienzo de diseño. Todo el celular queda por encima de los subtítulos. */
export function medidasCelular(forma: number) {
  const borde = 20, horizontal = forma > 1.05;
  // Un cuadrado o una tableta se muestran enteros dentro de un celular normal.
  const pantalla = horizontal ? Math.min(20 / 9, Math.max(16 / 10, forma)) : Math.max(9 / 20.5, Math.min(10 / 16, forma));
  const maxAncho = (horizontal ? 960 : 700) - borde * 2, maxAlto = 1110 - borde * 2;
  const w = Math.min(maxAncho, maxAlto * pantalla), h = w / pantalla, centro = 690;
  return { x: (ANCHO - w) / 2, y: centro - h / 2, w, h, borde, horizontal, radio: horizontal ? 38 : 50 };
}
type Medidas = ReturnType<typeof medidasCelular>;

const FONDO = `<defs><linearGradient id="f" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#7FA2FF"/><stop offset="0.55" stop-color="#2B59F0"/><stop offset="1" stop-color="#1A3CB8"/></linearGradient><radialGradient id="l"><stop offset="0" stop-color="#fff" stop-opacity="0.38"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>`
  + `<rect width="1080" height="1920" fill="url(#f)"/><circle cx="540" cy="700" r="760" fill="url(#l)"/><circle cx="980" cy="220" r="260" fill="#fff" opacity="0.08"/><circle cx="60" cy="1180" r="330" fill="#1A3CB8" opacity="0.35"/><circle cx="900" cy="1800" r="380" fill="#fff" opacity="0.06"/>`;

/** Sombra, cuerpo y botones; la pantalla va encima. */
function cuerpo(m: Medidas) {
  const X = m.x - m.borde, Y = m.y - m.borde, W = m.w + m.borde * 2, H = m.h + m.borde * 2, R = m.radio + m.borde - 4;
  const placa = (d: number, dy: number, attrs: string) => `<rect x="${n(X - d)}" y="${n(Y - d + dy)}" width="${n(W + d * 2)}" height="${n(H + d * 2)}" rx="${R + d}" ${attrs}/>`;
  const boton = (a: number, largo: number, lado: 1 | -1) => (m.horizontal
    ? `<rect x="${n(X + W * a)}" y="${n(lado > 0 ? Y + H : Y - 9)}" width="${largo}" height="9" rx="4" fill="#2A2F3D"/>`
    : `<rect x="${n(lado > 0 ? X + W : X - 9)}" y="${n(Y + H * a)}" width="9" height="${largo}" rx="4" fill="#2A2F3D"/>`);
  return [34, 24, 15, 7].map((d, i) => placa(d, 26, `fill="#06102E" opacity="${[0.05, 0.07, 0.09, 0.12][i]}"`)).join("")
    + boton(0.2, 62, -1) + boton(0.3, 104, -1) + boton(0.42, 104, -1) + boton(0.3, 140, 1)
    + placa(3, 0, 'fill="#5A6275"') + placa(0, 0, 'fill="#0B0E16"');
}
/** Va sobre la pantalla: la isla de la cámara y un brillo en el borde. */
function delante(m: Medidas) {
  const largo = Math.min(m.w, m.h) * 0.27, grueso = 27;
  const [w, h] = m.horizontal ? [grueso, largo] : [largo, grueso];
  const cx = m.horizontal ? m.x + 14 + grueso / 2 : ANCHO / 2, cy = m.horizontal ? m.y + m.h / 2 : m.y + 14 + grueso / 2;
  return `<rect x="${n(cx - w / 2)}" y="${n(cy - h / 2)}" width="${n(w)}" height="${n(h)}" rx="${grueso / 2}" fill="#05070C"/><circle cx="${n(cx + (m.horizontal ? 0 : largo / 2 - 14))}" cy="${n(cy + (m.horizontal ? largo / 2 - 14 : 0))}" r="6" fill="#1D2A4A"/>`
    + `<rect x="${n(m.x + 1.5)}" y="${n(m.y + 1.5)}" width="${n(m.w - 3)}" height="${n(m.h - 3)}" rx="${m.radio - 1}" fill="none" stroke="#fff" stroke-opacity="0.14" stroke-width="3"/>`;
}

const par = (x: number) => Math.max(2, 2 * Math.round(x / 2));
/** Clip mudo que dura `segundos`; si el trozo no alcanza, se queda en su último cuadro. */
export async function clipDeCelular(o: { ruta: string; forma: number; trozo: Trozo; segundos: number; lienzo: Lienzo; salida: string; signal: AbortSignal }) {
  const { ancho, alto } = o.lienzo, escala = alto / ALTO, m = medidasCelular(o.forma), dir = await mkdtemp(join(tmpdir(), "celular-"));
  try {
    const png = (nombre: string, svg: string) => guardarPng(join(dir, nombre), ancho, alto, `0 0 ${ANCHO} ${ALTO}`, svg);
    const x = Math.round(m.x * escala), y = Math.round(m.y * escala), w = par(m.w * escala), h = par(m.h * escala);
    await Promise.all([
      png("fondo.png", FONDO), png("cuerpo.png", cuerpo(m)), png("delante.png", delante(m)),
      guardarPng(join(dir, "mascara.png"), w, h, `0 0 ${m.w} ${m.h}`, `<rect width="${m.w}" height="${m.h}" fill="#000"/><rect width="${m.w}" height="${m.h}" rx="${m.radio}" fill="#fff"/>`),
    ]);
    const cuadros = Math.max(1, Math.ceil(o.segundos * FPS - 1e-6)), fija = (f: string) => ["-framerate", String(FPS), "-loop", "1", "-i", join(dir, f)];
    // Sube desde abajo al empezar.
    const entra = `${n(alto * 0.62)}*pow(1-min(t/0.55\\,1)\\,3)`;
    const { inicio, velocidad } = o.trozo, dura = Math.max(0.1, o.trozo.dura);
    // Los celulares no graban cuadros mientras nada se mueve: primero se rellenan con el último y después se corta.
    const grafo = [
      `[0:v:0]fps=${FPS},tpad=stop=-1:stop_mode=clone,trim=start=${inicio.toFixed(3)}:duration=${dura.toFixed(3)},setpts=(PTS-STARTPTS)/${velocidad.toFixed(5)},fps=${FPS},scale=iw*sar:ih,setsar=1,split[c1][c2]`,
      `[c1]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},scale=${par(w / 90)}:${par(h / 90)}:flags=area,scale=${w}:${h}:flags=bicubic,eq=brightness=-0.12[atras]`,
      `[c2]scale=${w}:${h}:force_original_aspect_ratio=decrease[entera]`,
      "[atras][entera]overlay=(W-w)/2:(H-h)/2:format=yuv444,tpad=stop=-1:stop_mode=clone,format=rgba[v]",
      "[4:v]format=gray[m]", "[v][m]alphamerge[pantalla]",
      `[2:v]format=rgba[c]`, `[c][pantalla]overlay=${x}:${y}:format=rgb[a]`, "[a][3:v]overlay=0:0:format=rgb[celular]",
      `[1:v][celular]overlay=x=0:y='${entra}':eval=frame:format=rgb,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709[o]`,
    ].join(";");
    // Sin `noaccurate_seek` se perdería el cuadro anterior al corte, que es el que sigue en pantalla.
    const args = ["-copyts", "-start_at_zero", "-noaccurate_seek", "-ss", inicio.toFixed(3), "-i", o.ruta, ...["fondo.png", "cuerpo.png", "delante.png", "mascara.png"].flatMap(fija),
      "-filter_complex", grafo, "-map", "[o]", "-an", "-frames:v", String(cuadros), "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-movflags", "+faststart", o.salida];
    await conLimite(o.signal, Math.ceil(120 + 20 * o.segundos), "Poner tu grabación en el celular", (s) => ffmpeg(args, s));
  } finally { await rm(dir, { recursive: true, force: true }); }
}
