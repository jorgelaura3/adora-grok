import type { Aspecto, PedidoVideo } from "../../shared/engine.ts";
import type { Calidad } from "../../shared/schemas.ts";
import type { OpcionesMotor, Trabajo } from "../contracts.ts";
import type { Zona } from "../montage/franja.ts";

export interface EscenaVisual {
  numero: number;
  queSeVe: string;
  /** Los de `Escena`; otro valor también sirve, con un movimiento de cámara neutro. */
  objetivo: string;
  /** Movimiento de cámara. Reemplaza al habitual de su objetivo. */
  camara?: string;
  /** Duración del clip. Hace falta esto o `vozJobId`. */
  segundos?: number;
  /** Trabajo de voz cuyo resultado trae `seconds`: el clip lo espera y toma su duración. */
  vozJobId?: string;
  speech?: PedidoVideo["speech"];
  /** Por defecto, true si hay `speech`. */
  audio?: boolean;
  /** `label` de quienes salen. Sin esto salen todas. */
  personas?: string[];
  /** Cómo suena quien habla (timbre y acento). Igual en todas sus escenas, para que la voz no cambie entre clips. */
  tono?: string;
  /** Lo que muestra la imagen inicial, si no es lo mismo que `queSeVe`. */
  fotograma?: string;
  /** Número de otra escena cuya imagen inicial se usa también aquí, p. ej. el mismo plano de un estudio. */
  imagenDe?: number;
  /** true si `queSeVe` siempre llama al producto por su nombre: donde no lo nombra, no se envían sus fotos, porque el modelo lo pondría igual. */
  nombraProducto?: boolean;
  /** Imagen inicial ya encargada en otro pedido del mismo grupo: se anima esa y no se crea otra. */
  imagenJobId?: string;
}
export interface ProductoVisual { nombre: string; descripcion: string; fotos: string[] }
export interface PersonaVisual {
  label: string; descripcion: string;
  /** Fotos de la persona. Vacío: la fija la primera escena donde sale. */
  keys: string[];
  /** Lo pone el servicio: imagen de esa primera escena. */
  imagenJobId?: string;
}

export interface PedidoEscenas {
  groupId: string;
  /** Único por video: con el mismo prefijo se devuelven los trabajos ya creados. */
  prefijo: string;
  escenas: EscenaVisual[];
  estiloVisual: string;
  producto: ProductoVisual;
  personas?: PersonaVisual[];
  /** Sin fotos, una escena fija el aspecto del producto para las demás. Con true no se hace: no hay un objeto que repetir. */
  sinReferencia?: boolean;
  aspecto: Aspecto;
  /** De los clips; la imagen inicial es siempre la misma. Sin ella, 720p. */
  calidad?: Calidad;
  motor?: string;
  dependsOn?: string[];
  /** Trabajos que esperan solo los clips. */
  antesDeClips?: string[];
}

export interface PedidoRepetir {
  groupId: string; numero: number; que: "imagen" | "clip";
  /** Solo hace falta si el grupo tiene varios videos. */
  prefijo?: string;
  /** Las del video ahora. Si la escena se hizo con otra cara, también se rehace su imagen. */
  personas?: PersonaVisual[];
}

export interface PedidoCambio {
  groupId: string; numero: number; prefijo?: string;
  escena: Partial<Pick<EscenaVisual, "queSeVe" | "vozJobId" | "segundos" | "speech">>;
}

export interface ResultadoImagenEscena { key: string; avisos: string[]; /** Lo que vio la revisión; sin ella no se sabe. */ zonas?: Zona[] }
/** `seconds` es la duración medida del archivo. */
export interface ResultadoClipEscena { key: string; seconds: number; keyImagen: string; avisos: string[]; /** Lo que la revisión vio mal. */ defectos?: string[]; /** Las de su imagen inicial. */ zonas?: Zona[] }

interface CargaComun {
  prefijo: string; version: number; escena: EscenaVisual; producto: ProductoVisual; estiloVisual: string;
  /** Solo las que salen en esta escena. */
  personas: PersonaVisual[];
  aspecto: Aspecto; motor?: string;
  /** Imagen que fija el producto cuando no hay fotos. */
  referenciaJobId?: string;
  dependsOn: string[];
}
export interface CargaImagen extends CargaComun {
  esReferencia: boolean;
  /** Lo que la revisión rechazó en versiones anteriores de esta imagen. */
  correcciones?: string[];
}
export interface CargaClip extends CargaComun {
  imagenJobId: string;
  calidad?: Calidad;
  /** Clip de la misma imagen: si la voz nueva pide los mismos segundos, se aprovecha en vez de generar otro. */
  anteriorJobId?: string;
  /** Lo que salió mal en el clip que este reemplaza. */
  correcciones?: string[];
}
export interface EstadoClip {
  externalId?: string;
  /** Por qué no sirvieron las entregas anteriores. */
  rechazos?: string[];
}

/** `puntaje` es null si no se pudo revisar. */
export interface IntentoImagen { key: string; aprobada: boolean; puntaje: number | null; motivo: string; zonas?: Zona[] }
export interface EstadoImagen {
  externalId?: string;
  /** Imagen válida que aún no pasó por el revisor. */
  porRevisar?: string;
  /** Pedido de revisión de `porRevisar` ya enviado. */
  revisionId?: string;
  intentos: IntentoImagen[];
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
  /** Vuelve a encargar en otra calidad los clips que aún no empezaron. Los que reemplaza quedan cancelados. */
  otraCalidad(groupId: string, prefijo: string, calidad: Calidad): void;
  /** Última versión de cada escena, por número. */
  vigentes(groupId: string, prefijo?: string): EscenaVigente[];
}

/**
 * `producto.fotos` trae la imagen de referencia si no hay fotos reales; vacío en la propia escena de referencia.
 * Las opciones del motor permiten retomar tras un reinicio una revisión ya pedida.
 */
export type RevisorImagen = (args: OpcionesMotor & {
  key: string; escena: EscenaVisual; estiloVisual: string; producto: ProductoVisual; personas: PersonaVisual[]; signal: AbortSignal;
}) => Promise<{ aprobada: boolean; puntaje: number; motivo: string; zonas?: Zona[] }>;

/** Devuelve los problemas graves, vacío si no hay. */
export type RevisorClip = (args: {
  key: string; imagen: string; seconds: number; escena: EscenaVisual; producto: ProductoVisual; motor?: string; signal: AbortSignal;
}) => Promise<string[]>;

declare module "../contracts.ts" {
  interface Servicios {
    escenas: Escenas;
    revisorImagen?: RevisorImagen;
    revisorClip?: RevisorClip;
    /** Imágenes nuevas que se piden, como máximo, si la revisión rechaza la primera. Por defecto, 2. */
    maxCorreccionesImagen?: number;
  }
}
