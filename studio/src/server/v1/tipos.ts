import type { CierreEncargado } from "../cierre/module.ts";
import type { Costo, Cotizacion } from "../costs/tipos.ts";
import type { Brief, Calidad, CierreMedida, Etapa, EstadoVideo, Guion, ItemCarrito } from "../../shared/schemas.ts";

export const TIPO_GUION = "v1.guion";
export const TIPO_VOZ = "v1.voz";
export const TIPO_MONTAJE = "v1.montaje";

/** Lo que se pidió para un video; solo cambia `brief.cierre`, si la persona pide otro. */
export interface PedidoVideoV1 {
  brief: Brief; item: ItemCarrito;
  /** Falta en los videos creados antes de guardarlo: usan el de por defecto. */
  motor?: string;
  /** El video es anterior a guardarlo y se averiguó después. */
  motorDeducido?: true;
  /** Sin ella, 720p. */
  calidad?: Calidad;
  /** Con varias copias de la misma idea en el lote, cuál es esta (desde 0). */
  toma: number; tomas: number;
}
export interface FilaVideo {
  id: string; seq: number; lote: string; creado: string;
  pedido: PedidoVideoV1; guion: Guion | null; avisos: string[];
  videoKey: string | null; cancelado: boolean; progreso: number;
}
export interface VistaVideo {
  id: string; lote: string; creado: string;
  estado: EstadoVideo; etapa: Etapa; progreso: number;
  etiqueta?: string;
  /** Por qué falló. En un video `completado`, qué pasó con el último cambio: el video anterior sigue siendo válido. */
  error?: string;
  /** Al rehacer sigue siendo el anterior hasta que el nuevo está listo. */
  videoKey?: string;
  guion?: Guion;
  /** Detalles que conviene revisar; no impiden usar el video. */
  avisos: string[]; textoAnuncio?: string;
  /** Lo último terminado de cada escena. */
  escenas: { numero: number; imagenKey?: string; clipKey?: string }[];
  /** La voz es una sola canción: la letra no se cambia por escena. */
  cantado?: true;
  pedido: { brief: Brief; item: ItemCarrito; calidad?: Calidad };
  /** Solo para el administrador: el invitado que lo pidió. */
  pedidoPor?: string;
  /** Con el que se hace todo lo del video. Falta en los que son anteriores a esta opción. */
  motor?: { id: string; nombre: string; /** Se averiguó después: su cuenta de gastos puede estar incompleta. */ deducido?: true };
}

/** Lo que un cambio pondría en marcha de verdad, incluidos los cambios anteriores que no se terminaron. */
export interface Estimacion {
  /** Ejecuciones del motor. Difieren si un clip se aprovecha cuando la voz nueva dura lo mismo. */
  minimo: number; maximo: number;
  /** Hay imágenes que la revisión puede rechazar: cada corrección suma otras. */
  puedeCorregir: boolean;
  /** Lo mismo por motor y en dinero, ya con las correcciones en el máximo. */
  costo: Costo;
  /** `clip` es false si quizá se aprovecha el que hay. */
  escenas: { numero: number; imagen: boolean; voz: boolean; clip: boolean }[];
}
/** Sin `cierre` vuelve a ser el de siempre. */
export interface CambioCierre { cierre?: CierreMedida; /** Lo que se dice al final. */ voz?: string }

/** Lo que costaría un pedido que todavía no se crea. */
export interface EstimacionPedido extends Cotizacion { videos: number }

export interface CargaGuion { videoId: string }
export interface CargaVoz { narracionId: string; parte: string }
export interface CargaMontaje {
  videoId: string;
  /** Ids de los trabajos que dan cada pieza. La voz es `v1.voz` o, si se cambió el texto, `voz.escena`. */
  escenas: { numero: number; clip: string; voz?: string }[];
  vozCierre?: string;
  /** En las temáticas cantadas, el trabajo de la canción; las voces son entonces sus tramos. */
  cancion?: string;
  /** La llamada a la acción a medida. Falta si es la de siempre. */
  cierre?: CierreEncargado;
}
export interface ResultadoMontaje { key: string; seconds: number }
