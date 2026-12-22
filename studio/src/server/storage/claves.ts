import { randomUUID } from "node:crypto";

/** Claves planas, sin carpetas: el bot solo acepta objetos en la raíz del bucket. */
const CLAVE = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)+$/;

const TIPOS: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp",
  mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4",
  json: "application/json", srt: "application/x-subrip", vtt: "text/vtt", txt: "text/plain; charset=utf-8", zip: "application/zip",
};

export class ArchivoNoEncontrado extends Error {
  constructor(key: string) { super(`No existe el archivo ${key}`); }
}

export const claveValida = (key: string) => key.length <= 200 && CLAVE.test(key);
export function exigirClave(key: string) {
  if (!claveValida(key)) throw new Error(`Clave de archivo no válida: ${key}`);
}
export const tipoPorClave = (key: string) => TIPOS[key.slice(key.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";

export function nuevaClave(ext: string) {
  const key = `${randomUUID()}.${ext.replace(/^\./, "").toLowerCase()}`;
  exigirClave(key);
  return key;
}
