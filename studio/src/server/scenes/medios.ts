// Comprueba con ffprobe que lo entregado por el motor sirve. Un fallo aquí se arregla generando otra vez.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Aspecto } from "../../shared/engine.ts";
import type { Palabra } from "../../shared/schemas.ts";
import { contradice } from "../audio/fidelidad.ts";
import { analizar } from "../audio/sonido.ts";
import { palabrasDe, pesoTexto } from "../audio/texto.ts";
import { ErrorDefinitivo, type Almacen } from "../contracts.ts";

const ejecutar = promisify(execFile);
const FIJAS = /^(png|apng|mjpeg|webp|gif|bmp|tiff)$/;
/** El archivo no sirve: hay que generar otro. Cualquier otro error (red, almacén) no gasta otra generación. */
export class ArchivoInvalido extends Error {}
interface Pista { codec_type: string; codec_name: string; width?: number; height?: number; side_data_list?: { rotation?: number }[] }

async function medir(storage: Almacen, key: string, signal: AbortSignal) {
  const ruta = await storage.local(key);
  try {
    const { stdout } = await ejecutar("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", ruta], { signal });
    const { streams = [], format = {} } = JSON.parse(stdout) as { streams?: Pista[]; format?: { duration?: string } };
    return { pistas: streams, duracion: Number(format.duration) || 0 };
  } catch (e) {
    if (signal.aborted) throw e;
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new ErrorDefinitivo("Falta instalar ffprobe");
    throw new ArchivoInvalido("El motor entregó un archivo que no se puede leer");
  }
}

function exigirOrientacion({ width = 0, height = 0, side_data_list }: Pista, aspecto: Aspecto) {
  const girado = side_data_list?.some((d) => Math.abs(d.rotation ?? 0) % 180 === 90);
  const real = girado ? height / width : width / height;
  const ok = aspecto === "1:1" ? Math.abs(real - 1) < 0.05 : aspecto === "16:9" ? real > 1 : real < 1;
  if (!ok) throw new ArchivoInvalido(`El motor entregó ${width}x${height} y se pidió ${aspecto}`);
}

export async function validarImagen(storage: Almacen, key: string, aspecto: Aspecto, signal: AbortSignal) {
  const pista = (await medir(storage, key, signal)).pistas.find((p) => p.codec_type === "video");
  if (!pista || !FIJAS.test(pista.codec_name)) throw new ArchivoInvalido("El motor no entregó una imagen");
  exigirOrientacion(pista, aspecto);
}

/** Devuelve la duración real. Un clip algo corto se acepta (el motor puede tener un máximo); uno de menos de la mitad, no. */
export async function validarClip(storage: Almacen, key: string, aspecto: Aspecto, audio: boolean, segundos: number, signal: AbortSignal): Promise<number> {
  const { pistas, duracion } = await medir(storage, key, signal);
  const pista = pistas.find((p) => p.codec_type === "video" && !FIJAS.test(p.codec_name));
  if (!pista || !(duracion > 0)) throw new ArchivoInvalido("El motor no entregó un video");
  exigirOrientacion(pista, aspecto);
  if (audio && !pistas.some((p) => p.codec_type === "audio")) throw new ArchivoInvalido("El motor entregó un video sin sonido");
  if (duracion < segundos / 2) throw new ArchivoInvalido(`El motor entregó un clip de ${duracion.toFixed(1)} s y se pidieron ${segundos} s`);
  return duracion;
}

/** Más rápido no habla nadie: si se pasan los dos topes, faltan palabras. El de sílabas evita culpar a una frase de monosílabos. */
const PALABRAS_POR_SEGUNDO_MAX = 4.5, PESO_POR_SEGUNDO_MAX = 10.5;

/** Comprueba que en el clip cabe todo lo que la persona debía decir. `segundos` es lo que se calculó para su texto. */
export async function validarHabla(storage: Almacen, key: string, texto: string, segundos: number, dichas: Palabra[] | undefined, signal: AbortSignal) {
  const { duracion, habla } = await analizar(await storage.local(key), signal);
  if (!habla) throw new ArchivoInvalido(`No se oye a la persona, que debía decir «${texto}»`);
  if (contradice(texto, dichas)) throw new ArchivoInvalido(`La persona no dijo el texto pedido: «${texto}»`);
  const dura = habla.fin - habla.inicio, n = palabrasDe(texto).length;
  const imposible = n / dura > PALABRAS_POR_SEGUNDO_MAX && pesoTexto(texto) / dura > PESO_POR_SEGUNDO_MAX;
  // El clip llegó corto y la voz sigue hasta el último instante: la frase quedó cortada.
  const cortado = duracion < segundos - 0.5 && habla.fin > duracion - 0.15;
  if (imposible || cortado)
    throw new ArchivoInvalido(`Faltan palabras: el clip dura ${duracion.toFixed(1)} s y hacen falta unos ${segundos.toFixed(1)} s para decir entero «${texto}»`);
}
