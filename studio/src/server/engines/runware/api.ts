// Llamadas HTTP a Runware. Ningún mensaje de error lleva la clave ni direcciones.
export const API = "https://api.runware.ai/v1";

export interface ErrorRunware { code?: string; message?: string; parameter?: string; taskUUID?: string; retryable?: boolean; retryAfter?: number }
export interface Respuesta { status: number; data: Record<string, unknown>[]; errors: ErrorRunware[]; esperarSeg?: number }
/** No llegó una respuesta que se entienda: Runware pudo recibir el pedido o no. */
export class SinRespuesta extends Error {}

export function crearApi(url: string, clave: () => string) {
  const limpiar = (v: unknown) => {
    const t = typeof v === "string" ? v : "";
    return (clave() ? t.replaceAll(clave(), "[clave]") : t).replace(/(https?|data):\S+/gi, "[enlace]").replace(/\s+/g, " ").trim().slice(0, 300);
  };
  async function pedir(tarea: Record<string, unknown>, ms: number): Promise<Respuesta> {
    let r: Response, json: unknown;
    try {
      r = await fetch(url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(ms),
        headers: { Authorization: `Bearer ${clave()}`, "Content-Type": "application/json" }, body: JSON.stringify([tarea]),
      });
      json = JSON.parse(await r.text());
    } catch { throw new SinRespuesta("No hubo respuesta de Runware."); }
    const { data, errors } = (json && typeof json === "object" ? json : {}) as { data?: unknown; errors?: unknown };
    const lista = <T>(v: unknown) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []) as T[];
    const fallos = lista<ErrorRunware>(errors);
    return { status: r.status, data: lista(data), errors: fallos, esperarSeg: fallos[0]?.retryAfter ?? (Number(r.headers.get("retry-after")) || undefined) };
  }
  return { pedir, limpiar };
}

/** Problemas de la cuenta o de cupo: no dicen nada del pedido. undefined si el error es del pedido. */
export function errorDeCuenta({ status, errors }: Respuesta): string | undefined {
  const codigo = errors[0]?.code ?? "";
  // Un pedido rechazado o fallido puede llegar con cualquier código HTTP.
  if (/^(rejected|sensitive|invalidProvider|failed|timedOut|unavailable)/.test(codigo)) return;
  if (status === 401 || /apikey/i.test(codigo)) return "Runware no aceptó la clave. Revisa RUNWARE_API_KEY.";
  if (status === 402 || /insufficient(credit|balance|fund)/i.test(codigo)) return "No hay saldo en Runware. Recarga la cuenta y vuelve a intentarlo.";
  if (status === 403) return "La clave de Runware no tiene permiso para este pedido. Debe tener el permiso «inference».";
  if (esDeCupo({ status, errors })) return "Runware está recibiendo demasiados pedidos. Espera un momento y vuelve a intentarlo.";
}
export const esDeCupo = ({ status, errors }: Pick<Respuesta, "status" | "errors">) => status === 429 || /^(serviceOverloaded|inferenceRateLimitExceeded)$/.test(errors[0]?.code ?? "");
