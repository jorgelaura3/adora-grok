// Traduce los errores de fal.ai. Formatos: https://fal.ai/docs/documentation/model-apis/errors
import type { EstadoMotor } from "../../../shared/engine.ts";
import type { Respuesta } from "./http.ts";

export const RECARGAR = "https://fal.ai/dashboard/billing";
const fallo = (error: string, retryable: boolean): EstadoMotor => ({ status: "failed", error, retryable });

/** Motivo que da fal.ai, corto y sin enlaces ni nada parecido a la clave. */
export function motivo(cuerpo: any, clave: string): string {
  const d = cuerpo?.detail ?? cuerpo?.error;
  const texto = Array.isArray(d) ? d.map((e) => e?.msg).filter((m) => typeof m === "string").join("; ") : typeof d === "string" ? d : "";
  return texto.replaceAll(clave, "[clave]").replace(/\b(https?|data):\S+/gi, "[enlace]").replace(/\s+/g, " ").trim().slice(0, 300);
}
const con = (frase: string, detalle: string) => (detalle ? `${frase}: ${detalle}` : `${frase}.`);

/** Rechazos de la cuenta o de la cola, iguales en cualquier llamada; null si es otra cosa. */
export function errorDeCuenta({ status, cuerpo }: Respuesta, clave: string): string | null {
  const detalle = motivo(cuerpo, clave);
  if (status === 401) return "fal.ai rechazó la clave. Revisa FAL_KEY.";
  if (status === 402 || (status === 403 && /balance|locked|spend|credit/i.test(detalle)))
    return `La cuenta de fal.ai no tiene saldo o llegó a su límite de gasto. Recárgala en ${RECARGAR}.`;
  if (status === 403) return con("La clave de fal.ai no tiene permiso para usar este modelo", detalle);
  if (status === 429) return "fal.ai recibió demasiados pedidos a la vez. Se vuelve a intentar más tarde.";
  return null;
}

/** true si el error lo dio el modelo y es el resultado final; false si solo falló la consulta. */
export const esFinal = (estado: any, r: Respuesta) =>
  !!estado?.error || !!estado?.error_type || Array.isArray(r.cuerpo?.detail) || !!r.cuerpo?.error_type
  || r.headers.has("x-fal-error-type") || r.status === 422 || r.status === 499;

export function errorDelModelo(estado: any, r: Respuesta, clave: string): EstadoMotor {
  const detalle = motivo(r.cuerpo, clave) || motivo(estado, clave);
  const tipos: unknown[] = Array.isArray(r.cuerpo?.detail) ? r.cuerpo.detail.map((e: any) => e?.type) : [];
  if (tipos.includes("content_policy_violation")) return fallo(con("refused: el modelo rechazó el contenido", detalle), false);
  if (tipos.includes("no_media_generated")) return fallo(con("el modelo no generó nada con este pedido", detalle), false);
  const tipo = r.cuerpo?.error_type ?? r.headers.get("x-fal-error-type") ?? estado?.error_type;
  if (r.status === 499 || tipo === "client_cancelled") return { status: "failed", error: "el pedido fue cancelado", retryable: false, anulado: true };
  // fal.ai no cobra los errores 5xx, así que repetir no paga dos veces.
  if (r.status >= 500) return fallo(con("falló al generar", detalle), r.headers.get("x-fal-needs-retry") !== "0");
  return fallo(con("no aceptó el pedido", detalle), false);
}
