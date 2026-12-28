// Lo que un invitado recibe de la API: todo menos con qué se hace. Se quita aquí, en un solo sitio, para que una ruta nueva no lo olvide.
import type { Context } from "hono";
import type { Ctx } from "../contracts.ts";
import { CATALOGO } from "../engines/modelos/catalogo.ts";
import { ID_MODELOS } from "../engines/modelos/motor.ts";
import { disfrazar } from "../storage/disfraz.ts";

/** Rutas que un invitado no puede pedir. */
export const soloAdministrador = (metodo: string, ruta: string) =>
  /^\/api\/(engines|modelos|gasto)(\/|$)/.test(ruta) || (metodo === "PUT" && ruta.startsWith("/api/files/"));

const DUENO: [RegExp, (id: string, ctx: Ctx) => string][] = [
  [/^\/api\/(?:videos|proyectos|usos)\/([^/]+)/, (id) => id],
  [/^\/api\/avatares\/([^/]+)/, (id) => `avatar-${id}`],
  [/^\/api\/referencias\/([^/]+)/, (id) => `referencia-${id}`],
  [/^\/api\/consultas\/([^/]+)/, (id, ctx) => ctx.queue.get(id)?.groupId ?? ""],
];
/** El recurso al que apunta una ruta; undefined si no es de nadie en particular. */
export function recursoDe(ctx: Ctx, ruta: string): string | undefined {
  for (const [r, id] of DUENO) { const m = r.exec(ruta); if (m) return id(m[1]!, ctx); }
}

/** Marcas y casas que un proveedor puede nombrar en sus mensajes, además de los nombres del catálogo. */
const FAMILIAS = ["gemini", "nano banana", "seedream", "seedance", "pixverse", "minimax", "happywan", "ace-step", "grok imagine", "grok", "piper", "bytedance", "google", "alibaba"];
/** Campos con mensajes del estudio. Lo que escribe la persona no se toca. */
const MENSAJE = /^(error|avisos|falta|faltan|motivo|mensaje|detalles|etapa|etiqueta)$/;
const OCULTO = /^(motor|motorDeducido|modelo|modelos|model|proveedor|con|desglose)$/;

type Fila = { pedidos?: Record<string, number>; usd?: number | Record<string, number> | null };
/** El desglose por motor, en una sola fila. */
function total(filas: Fila[]) {
  const sumar = (a: Record<string, number>, b: Record<string, number> = {}): Record<string, number> => { for (const k in b) a[k] = (a[k] ?? 0) + b[k]!; return a; };
  const pedidos = filas.reduce((s, f) => sumar(s, f.pedidos), {} as Record<string, number>);
  const rango = "minimo" in pedidos;
  const usd = filas.reduce((s, f) => sumar(s, typeof f.usd === "number" ? { total: f.usd } : f.usd ?? {}), (rango ? { minimo: 0, maximo: 0 } : { total: 0 }) as Record<string, number>);
  return { motor: "total", nombre: "Total", pedidos, usd: rango ? usd : usd.total! };
}

export function crearLimpieza(ctx: Ctx) {
  let deMensajes: RegExp | undefined;
  /** Se arma al primer uso, cuando ya están registrados todos los motores. */
  const nombres = () => deMensajes ??= new RegExp(`(?:\\b(?:el )?motor(?: por defecto)? )?[«"]?(?<![\\p{L}\\d])(?:${[...new Set([
    ...ctx.engines.list().flatMap((m) => [m.nombre, ...(m.id === ID_MODELOS ? [] : [m.id])]),
    ...CATALOGO.flatMap((m) => [m.id, m.nombre, ...Object.values(m.proveedores).filter((x) => x !== null)]), ...FAMILIAS,
  ])].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[ -]/g, "[ -]?")).join("|")})(?![\\p{L}\\d])[»"]?(\\s*:\\s*)?`, "giu");
  const mensaje = (t: string) => t
    .replace(/\b[\w-]+:[\w.-]+@[\w.-]+/g, "el servicio")
    .replace(/\b[A-Z][A-Z\d]*(?:_[A-Z\d]+)+\b/g, "una clave")
    .replace(nombres(), (_, dosPuntos?: string) => (dosPuntos ? "" : "el servicio"))
    .replace(/\s*Elige (?:otra temática u )?otro (?:motor|modelo)[^.]*\./gi, " Avisa a quien administra el estudio.")
    .replace(/(^|[.!?]\s+)el servicio/g, "$1El servicio");

  const limpiar = (v: unknown, enMensaje = false): unknown => {
    if (typeof v === "string") return enMensaje ? mensaje(v) : disfrazar(v);
    if (Array.isArray(v)) return v.map((x) => limpiar(x, enMensaje));
    if (!v || typeof v !== "object") return v;
    return Object.fromEntries(Object.entries(v).flatMap(([k, x]): [string, unknown][] => {
      if (k === "motores" && Array.isArray(x)) return [[k, x.length ? [total(x)] : []]];
      if (OCULTO.test(k)) return [];
      return [[k, limpiar(x, enMensaje || MENSAJE.test(k))]];
    }));
  };
  /** Cambia la respuesta ya hecha, también las de error. */
  return async (c: Context) => {
    if (!c.res.headers.get("content-type")?.includes("json") || c.req.path.startsWith("/api/files/")) return;
    const cuerpo = JSON.stringify(limpiar(await c.res.json()));
    const headers = new Headers(c.res.headers);
    headers.delete("content-length");
    c.res = new Response(cuerpo, { status: c.res.status, headers });
  };
}
