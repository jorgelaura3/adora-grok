import { calidadesDe, calidadPosible, type PedidoVideo } from "../../shared/engine.ts";
import { conCalidad } from "../../shared/schemas.ts";
import type { Ctx } from "../contracts.ts";

/** Lo pedido se comprobó al crear, pero una escena muda en un diálogo la hace otro modelo, y la tabla de modelos pudo cambiar: antes que perder el video, sale en la más parecida. */
export function conCalidadPosible(ctx: Ctx, motor: string | undefined, pedido: PedidoVideo): PedidoVideo {
  const { calidad, ...sin } = pedido;
  if (!calidad) return pedido;
  try { return { ...sin, ...conCalidad(calidadPosible(calidad, calidadesDe(ctx.engines.resolve("video", motor), sin))) }; }
  // Lo explica mejor quien ponga el precio o haga el pedido.
  catch { return pedido; }
}
