import type { Aspecto, PedidoVideo } from "../../shared/engine.ts";
import type { Trabajo } from "../contracts.ts";

export interface EscenaVisual {
  numero: number;
  queSeVe: string;
  /** Los de `Escena`; otro valor también sirve, con un movimiento de cámara neutro. */
  objetivo: string;
  /** Duración del clip. Hace falta esto o `vozJobId`. */
  segundos?: number;
  /** Trabajo de voz cuyo resultado trae `seconds`: el clip lo espera y toma su duración. */
  vozJobId?: string;
  speech?: PedidoVideo["speech"];
  /** Por defecto, true si hay `speech`. */
  audio?: boolean;
  /** `label` de quienes salen. Sin esto salen todas. */
  personas?: string[];
}
export interface ProductoVisual { nombre: string; descripcion: string; fotos: string[] }
export interface PersonaVisual { label: string; descripcion: string; keys: string[] }

export interface PedidoEscenas {
  groupId: string;
  /** Único por video: con el mismo prefijo se devuelven los trabajos ya creados. */
  prefijo: string;
  escenas: EscenaVisual[];
  estiloVisual: string;
  producto: ProductoVisual;
  personas?: PersonaVisual[];
  aspecto: Aspecto;
  motor?: string;
  dependsOn?: string[];
}

export interface PedidoRepetir {
  groupId: string; numero: number; que: "imagen" | "clip";
  /** Solo hace falta si el grupo tiene varios videos. */
  prefijo?: string;
}

export interface PedidoCambio {
  groupId: string; numero: number; prefijo?: string;
  escena: Partial<Pick<EscenaVisual, "queSeVe" | "vozJobId" | "segundos" | "speech">>;
}

export interface ResultadoImagenEscena { key: string; avisos: string[] }
/** `seconds` es la duración medida del archivo. */
export interface ResultadoClipEscena { key: string; seconds: number; keyImagen: string; avisos: string[] }

interface CargaComun {
  prefijo: string; version: number; escena: EscenaVisual; producto: ProductoVisual; estiloVisual: string;
  /** Solo las que salen en esta escena. */
  personas: PersonaVisual[];
  aspecto: Aspecto; motor?: string;
  /** Imagen que fija el producto cuando no hay fotos. */
  referenciaJobId?: string;
  dependsOn: string[];
}
export interface CargaImagen extends CargaComun { esReferencia: boolean }
export interface CargaClip extends CargaComun {
  imagenJobId: string;
  /** Clip de la misma imagen: si la voz nueva pide los mismos segundos, se aprovecha en vez de generar otro. */
  anteriorJobId?: string;
}

export interface EscenaVigente {
  prefijo: string; numero: number;
  imagen: Trabajo<CargaImagen, ResultadoImagenEscena>;
  clip: Trabajo<CargaClip, ResultadoClipEscena>;
}

export interface Escenas {
  /** Ids en el mismo orden que `escenas`. */
  encolar(pedido: PedidoEscenas): { imagenes: string[]; clips: string[] };
  /**
   * Rehace una sola escena. Lo terminado se rehace en trabajos nuevos; lo fallido se reintenta con su mismo id,
   * y así revive también lo que dependía de él. Con la escena aún en curso no hace nada. Devuelve los ids vigentes.
   */
  repetir(pedido: PedidoRepetir): { imagen: string; clip: string };
  /**
   * Nueva versión de una escena con otro contenido. La imagen solo se rehace si cambia `queSeVe`, y el clip se
   * aprovecha si nada más cambió la voz y dura lo mismo. Lo que estaba detenido no se reintenta aquí.
   */
  cambiar(pedido: PedidoCambio): { imagen: string; clip: string };
  /** Última versión de cada escena, por número. */
  vigentes(groupId: string, prefijo?: string): EscenaVigente[];
}

/** `producto.fotos` trae la imagen de referencia si no hay fotos reales; vacío en la propia escena de referencia. */
export type RevisorImagen = (args: {
  key: string; escena: EscenaVisual; producto: ProductoVisual; personas: PersonaVisual[]; signal: AbortSignal;
}) => Promise<{ aprobada: boolean; puntaje: number; motivo: string }>;

declare module "../contracts.ts" {
  interface Servicios { escenas: Escenas; revisorImagen?: RevisorImagen }
}
