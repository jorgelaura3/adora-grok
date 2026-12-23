import { ApiError } from "../api.ts";

const MB = 1024 * 1024;
export const MAX_MB = 80;

/** Lo que se nota sin subir el archivo. Algunos sistemas no dicen el tipo: entonces vale la extensión. */
export function motivoRechazo(f: File): string | null {
  if (!/^video\/(mp4|quicktime|webm|x-m4v)$/.test(f.type) && !(!f.type && /\.(mp4|mov|webm|m4v)$/i.test(f.name)))
    return `«${f.name}» no se puede usar. Sube un video MP4, MOV o WebM.`;
  if (f.size > MAX_MB * MB) return `«${f.name}» pesa ${Math.ceil(f.size / MB)} MB y el máximo es ${MAX_MB} MB. Recórtalo o expórtalo con menos calidad.`;
  return f.size ? null : `«${f.name}» está vacío.`;
}

/** `fetch` no informa cuánto se ha enviado; XMLHttpRequest sí. */
export function subir(archivo: File, alAvanzar: (parte: number) => void, signal: AbortSignal): Promise<{ key: string }> {
  return new Promise((ok, mal) => {
    const x = new XMLHttpRequest();
    x.open("POST", "/api/files");
    x.responseType = "json";
    x.upload.onprogress = (e) => { if (e.lengthComputable) alAvanzar(e.loaded / e.total); };
    x.onload = () => (x.status < 300 && x.response?.key ? ok(x.response) : mal(new ApiError(x.response?.error || `Error ${x.status}`, x.status)));
    x.onerror = () => mal(new TypeError("Sin conexión"));
    x.onabort = () => mal(signal.reason);
    signal.addEventListener("abort", () => x.abort(), { once: true });
    x.send(archivo);
  });
}
