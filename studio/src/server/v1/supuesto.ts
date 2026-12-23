// Un guion de relleno con el tamaño que tendrá el de verdad: sirve para saber cuánto habrá que pedir antes de escribirlo.
import type { Escena, Guion, ItemCarrito } from "../../shared/schemas.ts";
import { dividirTexto } from "../script/reparto.ts";
import { conTiempos, presupuesto, SEGUNDOS_CIERRE, SEGUNDOS_POR_ESCENA } from "../script/revision.ts";

export function guionSupuesto(item: Pick<ItemCarrito, "clips" | "guionPropio">, tipo: Escena["tipo"], segundosPorEscena = SEGUNDOS_POR_ESCENA): Guion {
  const decir = (segundos: number) => Array(presupuesto(segundos, tipo)).fill("palabra").join(" ");
  const propio = item.guionPropio.trim() ? dividirTexto(item.guionPropio, item.clips) : undefined;
  const voces = propio ?? Array<string>(item.clips).fill(decir(segundosPorEscena));
  return conTiempos({
    titulo: "-", angulo: "", copy: { titulo: "", textoPrincipal: "", mensajePrecargado: "" },
    escenas: voces.map((voz, i) => ({ numero: i + 1, objetivo: "producto", tipo, hablante: "Narrador", voz, queSeVe: "-" })),
    // El guion propio no lleva voz en el cierre.
    cierre: { titular: "-", oferta: "", detalle: "", llamado: "-", voz: propio ? "" : decir(SEGUNDOS_CIERRE) },
  });
}
