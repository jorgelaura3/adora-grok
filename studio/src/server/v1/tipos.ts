import type { Brief, Etapa, EstadoVideo, Guion, ItemCarrito } from "../../shared/schemas.ts";

export const TIPO_GUION = "v1.guion";
export const TIPO_VOZ = "v1.voz";
export const TIPO_MONTAJE = "v1.montaje";

/** Lo que se pidió para un video; no cambia. */
export interface PedidoVideoV1 {
  brief: Brief; item: ItemCarrito;
  motor?: string;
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
  pedido: { brief: Brief; item: ItemCarrito };
}

export interface CargaGuion { videoId: string }
export interface CargaVoz { narracionId: string; parte: string }
export interface CargaMontaje {
  videoId: string;
  /** Ids de los trabajos que dan cada pieza. */
  escenas: { numero: number; clip: string; voz?: string }[];
  vozCierre?: string;
  /** En las temáticas cantadas, el trabajo de la canción; las voces son entonces sus tramos. */
  cancion?: string;
}
export interface ResultadoMontaje { key: string; seconds: number }
