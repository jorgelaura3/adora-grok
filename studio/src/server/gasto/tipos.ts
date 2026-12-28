import type { TipoRecurso } from "../access/recursos.ts";

export interface Gasto {
  /** `cobrado` + `estimado`, en USD. */
  usd: number;
  /** Lo que el servicio dijo que cobró. */
  cobrado: number;
  /** De los pedidos cuyo cobro no se sabe: su precio publicado. */
  estimado: number;
  /** Pedidos sin cobro por uso, como los de Grok Bot, o de precio desconocido. */
  sinPrecio: number;
}
export interface GastoDetalle extends Gasto {
  /** Grupo de la cola; las consultas del guion y las muestras de voz van juntas, con el id vacío. */
  id: string; tipo: TipoRecurso | null; titulo: string;
  /** ISO, del último pedido. */
  ultimo: string;
  /** Ya no está, pero se gastó. */
  borrado?: true;
  /** De otra persona: quién lo pidió al principio. */
  de?: string;
}
export interface GastoPersona extends Gasto {
  /** Vacío = administrador. */
  id: string; nombre: string;
  /** Videos y proyectos creados en el periodo. */
  videos: number;
  detalle: GastoDetalle[];
}
