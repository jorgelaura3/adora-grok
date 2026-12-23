// Comprueba con ffprobe que lo entregado por el motor sirve. Un fallo aquí se arregla generando otra vez.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Aspecto } from "../../shared/engine.ts";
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
