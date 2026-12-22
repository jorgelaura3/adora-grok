export type Familia = "imagen" | "video" | "audio";
export interface TipoArchivo { ext: string; contentType: string; familia: Familia }

const MB = 1024 * 1024;
export const LIMITES: Record<Familia, number> = { imagen: 12 * MB, video: 80 * MB, audio: 20 * MB };

const T = {
  jpg: { ext: "jpg", contentType: "image/jpeg", familia: "imagen" },
  png: { ext: "png", contentType: "image/png", familia: "imagen" },
  webp: { ext: "webp", contentType: "image/webp", familia: "imagen" },
  mp4: { ext: "mp4", contentType: "video/mp4", familia: "video" },
  mov: { ext: "mov", contentType: "video/quicktime", familia: "video" },
  webm: { ext: "webm", contentType: "video/webm", familia: "video" },
  mp3: { ext: "mp3", contentType: "audio/mpeg", familia: "audio" },
  wav: { ext: "wav", contentType: "audio/wav", familia: "audio" },
  m4a: { ext: "m4a", contentType: "audio/mp4", familia: "audio" },
} satisfies Record<string, TipoArchivo>;

/** Reconoce el archivo por sus bytes; null si no es un formato admitido. */
export function detectarTipo(data: Uint8Array): TipoArchivo | null {
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  const texto = (desde: number, hasta: number) => b.toString("latin1", desde, hasta);
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return T.jpg;
  if (texto(0, 8) === "\x89PNG\r\n\x1a\n") return T.png;
  if (texto(0, 4) === "RIFF") return texto(8, 12) === "WEBP" ? T.webp : texto(8, 12) === "WAVE" ? T.wav : null;
  if (b.readUInt32BE(0) === 0x1a45dfa3) return b.subarray(0, 128).includes("webm") ? T.webm : null;
  if (texto(4, 8) === "ftyp") {
    // La marca no basta: HEIC y AVIF también usan ftyp, y hay audios marcados como mp42.
    if (tienePista(b, "vide")) return texto(8, 12) === "qt  " ? T.mov : T.mp4;
    return tienePista(b, "soun") ? T.m4a : null;
  }
  if (texto(0, 3) === "ID3" || esCuadroMp3(b)) return T.mp3;
  return null;
}

/** Busca un `hdlr` del tipo dado; el tipo va 12 bytes después del nombre de la caja. */
function tienePista(b: Buffer, tipo: "vide" | "soun") {
  for (let i = b.indexOf("hdlr"); i !== -1; i = b.indexOf("hdlr", i + 4))
    if (b.toString("latin1", i + 12, i + 16) === tipo) return true;
  return false;
}

function esCuadroMp3(b: Buffer) {
  return b[0] === 0xff && (b[1]! & 0xe0) === 0xe0 && (b[1]! & 0x18) !== 0x08 && (b[1]! & 0x06) === 0x02
    && (b[2]! & 0xf0) !== 0xf0 && (b[2]! & 0x0c) !== 0x0c;
}
