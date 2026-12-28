import type { GastoDetalle, GastoPersona } from "../../server/gasto/tipos.ts";

export type Periodo = "mes" | "anterior" | "todo";
/** Con la hora de quien mira: el mes empieza a su medianoche. */
export function rango(p: Periodo, hoy = new Date()): { desde?: string; hasta?: string } {
  const mes = (n: number) => new Date(hoy.getFullYear(), hoy.getMonth() + n, 1).toISOString();
  return p === "todo" ? {} : p === "mes" ? { desde: mes(0) } : { desde: mes(-1), hasta: mes(0) };
}
export const usd = (n: number) => (n > 0 && n < 0.005 ? "menos de US$ 0.01" : `US$ ${n.toFixed(2)}`);

const TIPO: Record<NonNullable<GastoDetalle["tipo"]>, string> = {
  video: "Video", proyecto: "Paso a paso", persona: "Persona", analisis: "Anuncio analizado", consulta: "Guion", muestra: "Voz", musica: "Música",
};
export const tipoDe = (d: GastoDetalle) => (d.tipo ? TIPO[d.tipo] : "Otro");

/** Lo que empieza así, una hoja de cálculo lo ejecuta como fórmula. */
const celda = (v: string | number) => {
  const t = typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
  return /[",\n\r]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t;
};
/** Con la marca del principio, Excel reconoce las tildes. */
export const csv = (personas: GastoPersona[]) => `\uFEFF${[
  ["Persona", "Tipo", "Título", "Último pedido", "Total USD", "Cobrado USD", "Estimado USD", "Pedidos sin precio"],
  ...personas.flatMap((p) => p.detalle.map((d) => [p.nombre, tipoDe(d), d.titulo, d.ultimo, d.usd, d.cobrado, d.estimado, d.sinPrecio])),
].map((f) => f.map(celda).join(",")).join("\r\n")}\r\n`;
