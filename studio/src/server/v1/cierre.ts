// La tarjeta final lleva la oferta y el llamado de la ficha, aunque la IA escriba otra cosa.
import type { Cierre } from "../../shared/schemas.ts";
import type { Ctx } from "../contracts.ts";
import { cifras, revisarTexto } from "../script/revision.ts";
import type { PedidoVideoV1 } from "./tipos.ts";

/** Textos de la persona, además de la ficha, que autorizan una cifra. */
export const fuentesDe = ({ item }: PedidoVideoV1) => [item.indicaciones, item.guionPropio].filter(Boolean);

export function cierreFiel(ctx: Ctx, pedido: PedidoVideoV1, cierre: Cierre): Cierre {
  const { brief } = pedido;
  const precio = new Set(brief.mostrarPrecio ? [] : cifras(brief.precio).flatMap((c) => c.valores));
  const sirve = (t: string) => !cifras(t).some((c) => c.valores.some((v) => precio.has(v))) && !revisarTexto("", t, brief, fuentesDe(pedido)).length;
  return {
    ...cierre,
    titular: sirve(cierre.titular) ? cierre.titular : brief.marca,
    oferta: brief.oferta,
    detalle: sirve(cierre.detalle) ? cierre.detalle : "",
    llamado: ctx.services.catalogo.todo.destinos.find((d) => d.id === brief.destino)!.descripcion,
  };
}
