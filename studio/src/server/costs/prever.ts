// De un trabajo encolado a los pedidos que hará. Usa las mismas funciones con que cada trabajo arma los suyos.
import type { PedidoNarracion, PedidoVozEscena } from "../audio/voz.ts";
import type { Ctx, Trabajo } from "../contracts.ts";
import { TIPO_CANCION } from "../music/module.ts";
import { pedidoMusica, type PedidoCancion } from "../music/pedido.ts";
import { pedidoClip, pedidoImagen } from "../scenes/pedidos.ts";
import { TIPO_CLIP, TIPO_IMAGEN } from "../scenes/servicio.ts";
import type { CargaClip, CargaImagen } from "../scenes/tipos.ts";
import { palabras } from "../script/reparto.ts";
import { PALABRAS_CANTADAS_POR_SEGUNDO, PALABRAS_POR_SEGUNDO } from "../script/revision.ts";
import type { Previsto } from "./tipos.ts";

/** El precio de un texto o una voz no depende de lo que dice. */
export const TEXTO: Previsto["pedido"] = { kind: "text", prompt: "-", jsonSchema: {} };
export const VOZ: Previsto["pedido"] = { kind: "voice", prompt: "-", language: "es", voice: "-" };

/** Lo que dura una voz: medido si ya se grabó; si no, según su texto. */
function segundosDeVoz(ctx: Ctx, id: string): number {
  const t = ctx.queue.get(id);
  const { seconds } = (t?.result ?? {}) as { seconds?: number };
  if (seconds) return seconds;
  const carga = t?.payload as Partial<PedidoVozEscena> & { narracionId?: string; parte?: string };
  if (!carga.narracionId) return palabras(carga.texto ?? "").length / PALABRAS_POR_SEGUNDO;
  const fuente = ctx.queue.get(carga.narracionId)!;
  if (fuente.type === TIPO_CANCION)
    return palabras((fuente.payload as PedidoCancion).secciones.find((s) => s.id === carga.parte)?.texto ?? "").length / PALABRAS_CANTADAS_POR_SEGUNDO;
  return palabras((fuente.payload as PedidoNarracion).partes.find((p) => p.id === carga.parte)?.texto ?? "").length / PALABRAS_POR_SEGUNDO;
}

export const crearPrevision = (ctx: Ctx) => (trabajos: Trabajo[]): Previsto[] => trabajos.flatMap((t): Previsto[] => {
  const { motor } = t.payload as { motor?: string };
  switch (t.type) {
    case TIPO_IMAGEN: {
      const c = t.payload as CargaImagen, veces = { minimo: 1, maximo: 1 + (ctx.services.revisorImagen ? ctx.services.maxCorreccionesImagen ?? 0 : 0) };
      return [{ motor, pedido: pedidoImagen(c, c.producto.fotos, []), ...veces }, ...(ctx.services.revisorImagen ? [{ motor, pedido: TEXTO, ...veces }] : [])];
    }
    case TIPO_CLIP: {
      const c = t.payload as CargaClip, { vozJobId, segundos = 0 } = c.escena;
      const pedido = pedidoClip(c, "imagen.png", c.producto.fotos, vozJobId ? segundosDeVoz(ctx, vozJobId) : segundos);
      // Con un clip anterior quizá no haga falta otro: depende de lo que dure la voz nueva.
      return [{ motor, pedido, minimo: c.anteriorJobId ? 0 : 1, maximo: 1 }];
    }
    case "voz.narracion": {
      // Si el audio no se puede cortar con seguridad, cada parte se pide además por separado.
      const { length } = (t.payload as PedidoNarracion).partes;
      return [{ motor, pedido: VOZ, minimo: 1, maximo: 1 + (length > 1 ? length : 0) }];
    }
    case "voz.escena": return [{ motor, pedido: VOZ, minimo: 1, maximo: 1 }];
    case TIPO_CANCION: return [{ motor, pedido: pedidoMusica(ctx, t.payload as PedidoCancion), minimo: 1, maximo: 1 }];
    default: return [];
  }
});
