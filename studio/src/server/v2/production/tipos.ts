// Contrato entre el paso de producción y los formatos. Cada carpeta registra los suyos:
//   ctx.services.produccion.registrar({ formatos: ["podcast"], producir })
// El módulo que lo hace necesita `order` mayor que 21, que es el de producción.
import type { PedidoVideo } from "../../../shared/engine.ts";
import type { Guion, VOCES } from "../../../shared/schemas.ts";
import type { Costo, Cotizacion, FilaDesglose } from "../../costs/tipos.ts";
import type { NuevoTrabajo, Trabajo } from "../../contracts.ts";
import type { EntradaMontaje } from "../../montage/montar.ts";
import type { EntradaDatos, Proyecto } from "../projects/tipos.ts";

export interface PedidoProduccion {
  proyecto: Proyecto;
  /** El mismo id que su ángulo. Cada guion aprobado es un video. */
  guionId: string; guion: Guion;
  /** Avatares aprobados, en orden: el primero es la persona A y el segundo la B. Vacío si el formato no usa personas. */
  avatares: string[];
  /** Carpeta de almacenamiento propia de este video. */
  prefijo: string;
  /** Lo que ya se hizo de este video. Solo llega a quien declara `reutiliza`. */
  anterior?: PlanProduccion;
  /** Crea un trabajo del proyecto. La misma `key` no lo crea dos veces. */
  encolar(trabajo: Pick<NuevoTrabajo, "type" | "dependsOn" | "maxAttempts"> & { key: string; payload: object }): string;
}

export interface PlanProduccion {
  /** Videos terminados que se entregan, p. ej. con voz original y con voz fija. El resultado de cada trabajo es `VideoTerminado`. */
  versiones: { nombre: string; jobId: string }[];
  /** Piezas por escena, para mostrarlas y rehacerlas. */
  escenas: {
    numero: number; imagenJobId?: string; clipJobId?: string;
    /** Para las tomas de apoyo, que no son una escena del guion y se numeran después de la última. */
    nombre?: string;
    /** Resumen de lo que decide cada pieza: si no cambia, la pieza sirve para otra producción. */
    huellas?: { imagen: string; clip: string };
  }[];
  /** Voces del catálogo ya encargadas, por parte del guion. */
  voces?: Record<string, { jobId: string; huella: string }>;
}
export interface VideoTerminado {
  key: string; seconds: number; avisos: string[];
  /** Con esto se vuelve a montar el mismo video, p. ej. con otro estilo, sin generar nada. */
  entrada?: EntradaMontaje;
}

/** Pedidos a los motores para un video. */
export interface Estimacion {
  imagenes: number; clips: number; voces: number;
  /** Revisiones de las imágenes. */
  revisiones: number;
  /** Si todo sale a la primera. */
  minimo: number;
  /** Si la revisión hace corregir todas las imágenes y cada narración se repite por partes. No cuenta los reintentos por entregas que fallan o no sirven. */
  maximo: number;
  /** Cómo será cada clip, para calcular su precio y saber si el motor lo admite. Sin esto se deduce del guion. No sale en la respuesta. */
  detalleClips?: Pick<PedidoVideo, "aspect" | "seconds" | "audio" | "speech">[];
  /** Todo lo que se graba con las voces del catálogo, para calcular su precio. No sale en la respuesta. */
  locucion?: string;
}

export interface ProductorFormato {
  /** Ids de formatos.json. */
  formatos: string[];
  /** Lo que impide producir, en español. Se comprueba antes de gastar. */
  faltan?(proyecto: Proyecto): string[];
  /** Ejecuciones que usará un video. Solo lee: no crea trabajos. */
  estimar?(proyecto: Proyecto, guion: Guion): Estimacion;
  /**
   * Con true, si algo cambia recibe el plan `anterior` y el mismo `prefijo`, y hace de nuevo solo lo afectado:
   * la `key` de cada trabajo debe depender de su contenido. Sin esto, cada cambio llega con otro prefijo y se hace todo.
   */
  reutiliza?: boolean;
  /** Encola todo el video. Síncrona y todo o nada. */
  producir(p: PedidoProduccion): PlanProduccion;
  /** Rehace una escena y vuelve a montar. Sin ella, la escena no se puede rehacer. */
  rehacer?(p: PedidoProduccion, plan: PlanProduccion, escena: { numero: number; que: "imagen" | "clip" }): PlanProduccion;
}

export interface VideoProyecto {
  guionId: string;
  /** Resume el guion, las personas y los datos con que se hizo. */
  huella: string;
  prefijo: string; avatares: string[];
  plan: PlanProduccion;
  /** Trabajos de la última producción o del último cambio. */
  trabajos: string[];
  /** Lo último terminado de cada versión. Sigue aquí mientras se rehace. */
  versiones: (VideoTerminado & { nombre: string; jobId: string })[];
}
export interface ProduccionProyecto { videos: VideoProyecto[] }

export interface PersonaProyecto { etiqueta: "A" | "B"; avatarId: string;
  /** Cuál de las opciones de esa persona. Se guarda aquí para que elegir otra en otro proyecto no cambie este. */
  opcion?: number;
  /** Id de la voz en el catálogo. */ voz: (typeof VOCES)[number];
}
export interface AvatarProyecto {
  personas: PersonaProyecto[];
  /** Nombre de `hablante` en los guiones → su letra. La misma en todos los guiones del proyecto. */
  nombres?: Record<string, PersonaProyecto["etiqueta"]>;
}
/** Quién es cada letra, también antes de elegir a las personas. */
export interface PapelProyecto { etiqueta: PersonaProyecto["etiqueta"]; nombres: string[]; avatarId?: string; voz?: PersonaProyecto["voz"] }

declare module "../projects/tipos.ts" { interface Pasos { avatar: AvatarProyecto; produccion: ProduccionProyecto } }

type EstadoPieza = Trabajo["status"];
export interface VistaVideoProyecto {
  guionId: string; titulo: string;
  estado: "produciendo" | "listo" | "fallido" | "cancelado";
  progreso: number;
  /** Si ya hay `versiones`, habla del último cambio: el video anterior sigue valiendo. */
  error: string | null;
  etapas: Record<"imagenes" | "clips" | "voz" | "montaje", { hechas: number; total: number }>;
  versiones: Omit<VideoProyecto["versiones"][number], "entrada">[];
  escenas: { numero: number; nombre?: string; estado: EstadoPieza; progreso: number; error: string | null; imagenKey?: string; clipKey?: string }[];
  /** false si el formato no permite rehacer una escena suelta. */
  rehacible: boolean;
}
export interface VistaProduccion { videos: VistaVideoProyecto[]; avisos: string[] }
export interface EstimacionProyecto {
  /** null si el formato no la calcula. */
  videos: { guionId: string; titulo: string; estimacion: Omit<Estimacion, "detalleClips" | "locucion"> | null }[];
  minimo: number; maximo: number;
  /** Los mismos pedidos por motor, con el dinero de los que cobran. */
  costo: Costo;
  desglose: FilaDesglose[];
}

export interface ServicioProduccion {
  /** Falla si el formato ya tiene productor. */
  registrar(productor: ProductorFormato): void;
  /** Ids de los formatos que ya se pueden producir. */
  formatos(): string[];
  /** Hace falta tener guiones, aprobados o no. */
  estimar(proyectoId: string): EstimacionProyecto;
  /** Al crear un proyecto, con un guion supuesto. Lanza ErrorDefinitivo si su motor no hace los clips del formato o no se sabe cuánto cobra. */
  comprobarPrecio(proyecto: Proyecto): void;
  /** Lo que costaría un video de ese proyecto, con sus textos, antes de crearlo. */
  cotizar(datos: EntradaDatos, motor?: string): Cotizacion;
  ver(proyectoId: string): VistaProduccion;
  /** Detiene lo que la producción tenga en marcha, y nada más. Ejecutar otra vez el paso continúa desde lo terminado. */
  cancelar(proyectoId: string): VistaProduccion;
  /** Una imagen nueva trae su clip nuevo. El video anterior sigue hasta que el nuevo está listo. */
  rehacer(proyectoId: string, guionId: string, escena: { numero: number; que: "imagen" | "clip" }): VistaProduccion;
}

declare module "../../contracts.ts" { interface Servicios { produccion: ServicioProduccion } }
