// Un guion de relleno con el tamaño que tendrá el de verdad: sirve para saber cuánto habrá que pedir antes de escribirlo.
import type { Escena, Guion, ItemCarrito } from "../../shared/schemas.ts";
import { medidaPropia } from "../script/duracion.ts";
import { dividirTexto } from "../script/reparto.ts";
import { segundosDePropio } from "../script/servicio.ts";
import { conTiempos, presupuesto, SEGUNDOS_CIERRE, SEGUNDOS_POR_ESCENA } from "../script/revision.ts";

/** Escenas y segundos de cada una: las de la duración escrita por la persona o, si no hay, las elegidas. */
export function medidaDe({ clips, segundos, guionPropio }: Pick<ItemCarrito, "clips" | "segundos" | "guionPropio">, tipo: Escena["tipo"]) {
  return segundos ? medidaPropia(segundos, tipo) : { clips, segundosPorEscena: guionPropio.trim() ? segundosDePropio(clips) : SEGUNDOS_POR_ESCENA };
}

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

/** El de un pedido que no parte de un anuncio ajeno. */
export function supuestoDe(item: ItemCarrito, tipo: Escena["tipo"]): Guion {
  const { clips, segundosPorEscena } = medidaDe(item, tipo);
  return guionSupuesto({ ...item, clips }, tipo, segundosPorEscena);
}
