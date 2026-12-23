// Llamadas HTTP a Replicate. Ningún mensaje de error lleva la clave ni direcciones.
import { setTimeout as dormir } from "node:timers/promises";
import { ErrorDefinitivo } from "../../contracts.ts";

export const API = "https://api.replicate.com/v1";
export interface Tiempos {
  /** Límite de cada consulta. */
  consulta: number;
  /** Límite para subir una imagen o crear la predicción. */
  envio: number;
  descarga: number;
  /** Lo que se espera la respuesta de una creación cuando el servidor se apaga. */
  alParar: number;
  /** Pausa entre búsquedas de una predicción cuya respuesta se perdió. */
  busqueda: number;
}
export const TIEMPOS: Tiempos = { consulta: 15_000, envio: 60_000, descarga: 5 * 60_000, alParar: 3000, busqueda: 2000 };

const INTENTOS_429 = 3;
const ESPERA_429_MAX_S = 60;
/** Fallos anteriores a enviar: Replicate no recibió nada. */
const SIN_ENVIAR = /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|CERT_\w+|DEPTH_ZERO_\w+|SELF_SIGNED_\w+|ERR_TLS_\w+)$/;

/** No llegó una respuesta útil. `enviado` = Replicate pudo recibir el pedido. */
export class SinRespuesta extends Error {
  constructor(mensaje: string, readonly enviado: boolean) { super(mensaje); }
}
export class ErrorHttp extends Error {
  constructor(mensaje: string, readonly status: number) { super(mensaje); }
}

export function crearApi(base: string, token: () => string, tiempos: Tiempos) {
  const limpiar = (v: unknown) => {
    const t = typeof v === "string" ? v : "";
    return (token() ? t.replaceAll(token(), "[clave]") : t)
      .replace(/\br8_\w+/g, "[clave]").replace(/(https?|data):\S+/gi, "[enlace]").replace(/\s+/g, " ").trim().slice(0, 300);
  };

  function errorDe(status: number, cuerpo: unknown): Error {
    const c = (cuerpo && typeof cuerpo === "object" ? cuerpo : {}) as Record<string, unknown>;
    const detalle = limpiar(c.detail) || limpiar(c.title);
    const con = (m: string) => `Replicate: ${m}${detalle ? `: ${detalle}` : ""}.`.replace(/\.\.$/, ".");
    switch (status) {
      case 401: return new ErrorHttp("Replicate no aceptó la clave. Revisa REPLICATE_API_TOKEN.", status);
      case 402: return new ErrorHttp("No hay saldo en Replicate. Recarga la cuenta y vuelve a intentarlo.", status);
      case 403: return new ErrorHttp("La cuenta de Replicate no tiene permiso para usar este modelo.", status);
      case 404: return new ErrorHttp("Replicate no encontró lo pedido: puede que el modelo ya no exista.", status);
      case 413: return new ErrorHttp("Una de las imágenes es demasiado grande para Replicate.", status);
      case 429: return new ErrorHttp("Replicate recibió demasiados pedidos seguidos. Espera un momento; si se repite, revisa el saldo de la cuenta.", status);
    }
    return new ErrorHttp(status >= 500 ? `Replicate tiene un problema temporal (HTTP ${status}).` : con(`rechazó los datos (HTTP ${status})`), status);
  }

  /** Una llamada. Devuelve el JSON, o undefined si la respuesta correcta no lo trae. */
  async function pedir(ruta: string, init: RequestInit, ms: number, signal?: AbortSignal): Promise<unknown> {
    const reloj = AbortSignal.timeout(ms);
    let res: Response, texto: string;
    try {
      res = await fetch(`${base}${ruta}`, {
        ...init, headers: { ...init.headers as Record<string, string>, Authorization: `Bearer ${token()}` },
        signal: signal ? AbortSignal.any([reloj, signal]) : reloj,
      });
      texto = await res.text();
    } catch (e) {
      const codigo = String((e as { cause?: { code?: unknown } }).cause?.code ?? "");
      if (SIN_ENVIAR.test(codigo)) throw new SinRespuesta("No se pudo conectar con Replicate.", false);
      throw new SinRespuesta(reloj.aborted ? `Replicate no respondió en ${Math.round(ms / 1000)} segundos.` : "Se cortó la conexión con Replicate.", true);
    }
    let json: unknown;
    try { json = JSON.parse(texto); } catch { /* lo decide quien llama */ }
    if (res.ok) return json;
    const error = errorDe(res.status, json);
    if (res.status === 429) {
      const s = Number(res.headers.get("retry-after")) || Number(/~?(\d+)\s*s/.exec(limpiar((json as { detail?: unknown } | undefined)?.detail))?.[1]);
      throw Object.assign(error, { esperarSeg: s });
    }
    throw error;
  }

  /** Para los POST: con 429 Replicate no hizo nada, así que se espera lo que pide y se repite. */
  async function enviar(ruta: string, init: RequestInit, opts: { corte?: AbortSignal; signal?: AbortSignal }): Promise<unknown> {
    for (let i = 1; ; i++) {
      try {
        return await pedir(ruta, { ...init, method: "POST" }, tiempos.envio, opts.corte);
      } catch (e) {
        const s = (e as { esperarSeg?: number }).esperarSeg;
        if (!(e instanceof ErrorHttp) || e.status !== 429 || i >= INTENTOS_429 || (s ?? 0) > ESPERA_429_MAX_S) throw e;
        await dormir((s || 5) * 1000, undefined, { signal: opts.signal }).catch(() => opts.signal?.throwIfAborted());
      }
    }
  }

  return { pedir, enviar, limpiar };
}
export type Api = ReturnType<typeof crearApi>;

/** Antes de crear, un 4xx no se arregla repitiendo (salvo 408 y 429). */
export const definitivoSi4xx = (e: unknown): unknown =>
  e instanceof ErrorHttp && e.status < 500 && ![408, 429].includes(e.status) ? new ErrorDefinitivo(e.message) : e;
