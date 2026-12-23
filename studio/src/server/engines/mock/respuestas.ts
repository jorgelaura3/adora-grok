// Respuestas preparadas para los pedidos de texto del motor simulado.
import type { PedidoTexto } from "../../../shared/engine.ts";

type Coincide = (pedido: PedidoTexto) => boolean;
type Respuesta = (pedido: PedidoTexto) => unknown;
const respuestas: { match: Coincide; respuesta: Respuesta }[] = [];

/** La última registrada tiene prioridad. Devuelve una función para quitarla. */
export function registrarRespuestaMock(match: Coincide, respuesta: Respuesta): () => void {
  const r = { match, respuesta };
  respuestas.unshift(r);
  return () => { const i = respuestas.indexOf(r); if (i >= 0) respuestas.splice(i, 1); };
}

export async function respuestaRegistrada(pedido: PedidoTexto): Promise<{ valor: unknown } | null> {
  const r = respuestas.find((x) => x.match(pedido));
  return r ? { valor: await r.respuesta(pedido) } : null;
}
