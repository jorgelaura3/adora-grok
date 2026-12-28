// Contrato de los proyectos por pasos. Otras carpetas agregan pasos sin tocar esta:
//   declare module "../projects/tipos.ts" { interface Pasos { avatar: MiDato } }
//   ctx.services.proyectos.registrarPaso({ id: "avatar", orden: ORDEN.avatar, … })
// El módulo que lo hace necesita `order` mayor que 20.
import { z } from "zod";
import { Angulo, AssetKey, Brief, Calidad, Guion } from "../../../shared/schemas.ts";
import type { ContextoTrabajo, NuevoTrabajo, OpcionesMotor, Trabajo } from "../../contracts.ts";

/** Lugar de cada paso en el recorrido. */
export const ORDEN = { datos: 10, estrategia: 20, angulos: 30, guiones: 40, avatar: 50, escenas: 60, produccion: 70 } as const;

export const DatosProyecto = z.object({
  formato: z.string().min(1),
  brief: Brief,
  /** Segundos del video, con el cierre. */
  duracion: z.number(),
  /** Solo en los formatos que siguen un video: la persona no eligió `duracion`, y sale del análisis cada vez que cambia. */
  duracionAutomatica: z.boolean().optional(),
  /** Grupo del catálogo → id elegido, p. ej. { gancho: "curiosidad" }. */
  opciones: z.record(z.string(), z.string()).default({}),
  /** Para los formatos que parten de una grabación o un video. */
  video: AssetKey.optional(),
  /** De los clips y del video terminado. Sin ella, 720p. */
  calidad: Calidad.optional(),
});
export type DatosProyecto = z.infer<typeof DatosProyecto>;
/** Sin `duracion` se usa la del video que se sigue o, si no hay, la mitad del rango del formato. */
export const EntradaDatos = DatosProyecto.extend({ duracion: z.number().optional() });
export type EntradaDatos = z.input<typeof EntradaDatos>;

export const ESTADOS_SUPUESTO = ["sin_confirmar", "confirmado", "corregido", "descartado"] as const;
/** Algo que la IA dio por hecho y la persona no dijo. */
export interface Supuesto { id: string; texto: string; estado: (typeof ESTADOS_SUPUESTO)[number]; /** Solo si está `corregido`: lo que es cierto. */ correccion?: string }
export interface Idea {
  id: string; texto: string;
  /** Ids de los supuestos de los que depende. */
  supuestos: string[];
  /** La escribió o cambió la persona: se conserva al generar otra vez. */
  propia?: boolean;
}
export interface Estrategia {
  dolores: Idea[]; deseos: Idea[]; objeciones: Idea[];
  mecanismo: { problema: Idea; solucion: Idea };
  supuestos: Supuesto[];
  /** Lo que la persona escribió en el mecanismo; vale como dato. Los dolores, deseos y objeciones nunca lo son. */
  escrito: string[];
}

export interface AnguloProyecto extends Angulo { id: string; escrito: string[] }
export interface AngulosProyecto { propuestos: AnguloProyecto[]; /** Ids, hasta 3. */ elegidos: string[] }

export interface GuionProyecto {
  /** El mismo id que su ángulo. */
  id: string;
  /** Cambia con cada ajuste o edición. */
  version: number;
  guion: Guion; avisos: string[];
  /** Notas y textos de la persona sobre este guion. */
  escrito: string[];
  /** De `escrito`, las notas de ajuste: lo que citan entre comillas no es texto de la persona. */
  notas?: string[];
  /** Resume los datos con que se pidió o se aprobó. */
  huella: string;
  ajuste?: { desde: number; nota: string };
}
export interface GuionesProyecto { guiones: GuionProyecto[] }

/** Datos de cada paso. Se amplía desde cada carpeta. */
export interface Pasos { datos: DatosProyecto; estrategia: Estrategia; angulos: AngulosProyecto; guiones: GuionesProyecto }
export type IdPaso = keyof Pasos & string;

/** `desactualizado`: conserva su resultado, pero cambió un paso anterior. */
export type EstadoPaso = "pendiente" | "generando" | "listo" | "aprobado" | "fallido" | "desactualizado";
export interface VistaPaso<K extends IdPaso = IdPaso> {
  id: K; nombre: string; estado: EstadoPaso;
  /** true si se puede pedir a la IA; false si solo lo llena la persona. */
  generable: boolean;
  version: number; datos: Pasos[K] | null;
  progreso: number; error: string | null;
  /** Trabajos en marcha o fallidos, por parte (p. ej. un guion). */
  partes: Record<string, { estado: Trabajo["status"]; progreso: number; error: string | null }>;
}
export interface VistaProyecto {
  id: string; nombre: string; formato: string; creado: string; actualizado: string;
  /** El primero sin aprobar; null si no queda ninguno. */
  actual: IdPaso | null;
  pasos: VistaPaso[];
  /** Con el que se hace todo el proyecto. Falta en los que son anteriores a esta opción: usan el de por defecto. */
  motor?: { id: string; nombre: string };
  /** Solo para el administrador: el invitado que lo pidió. */
  pedidoPor?: string;
}
export type ResumenProyecto = Omit<VistaProyecto, "pasos"> & { estado: EstadoPaso | null };

export interface Proyecto {
  /** También es el `groupId` de todos sus trabajos: al borrar el proyecto se cancelan. */
  id: string; motor?: string; creado: string;
  datos: DatosProyecto;
  /** Último resultado del paso, aprobado o no. */
  leer<K extends IdPaso>(paso: K): Pasos[K] | null;
  version(paso: IdPaso): number;
}

export type TrabajoDePaso = Pick<NuevoTrabajo, "type" | "dependsOn" | "maxAttempts" | "key"> & { payload?: object };
export interface Ejecucion<K extends IdPaso, P = unknown> {
  proyecto: Proyecto; parametros: P;
  antes: Pasos[K] | null;
  /** true si la persona pidió otra versión de algo que ya estaba al día. */
  repetir: boolean;
  /** Crea el trabajo de una parte. Su tipo se registra con `registrarTrabajo`. */
  encolar(parte: string, trabajo: TrabajoDePaso): Trabajo;
  /** Sigue un trabajo creado por otro servicio, p. ej. `escenas`. Primero los que otros esperan. */
  anotar(parte: string, jobId: string): void;
  guardar(datos: Pasos[K]): void;
}
export interface Revision {
  /** Lo que impide aprobar. */
  faltan?: string[];
  /** Lo que solo pasa si la persona lo acepta expresamente. */
  porAceptar?: string[];
  /** Igual, pero solo dice que cambió un paso anterior. */
  porCambio?: string[];
}
export interface DefinicionPaso<K extends IdPaso = IdPaso, P extends z.ZodType = z.ZodType> {
  id: K; nombre: string; orden: number;
  /** Si devuelve false, el proyecto se salta el paso. */
  aplica?(datos: DatosProyecto): boolean;
  /** Forma de los parámetros de `ejecutar`. */
  parametros?: P;
  /** Encola el trabajo. Es síncrona y todo o nada. Sin ella, el paso lo llena la persona. */
  ejecutar?(e: Ejecucion<K, z.output<P>>): void;
  /** Aplica un cambio hecho a mano. `version` es la que tendrá el resultado. Sin ella no se puede editar. */
  editar?(proyecto: Proyecto, antes: Pasos[K] | null, cambio: unknown, version: number): Pasos[K];
  revisar?(proyecto: Proyecto, datos: Pasos[K]): Revision | Promise<Revision>;
  /** Ajusta el resultado al aprobarlo, sin cambiar su versión. */
  alAprobar?(proyecto: Proyecto, datos: Pasos[K]): Pasos[K];
  /** Al borrar el proyecto, con sus trabajos ya detenidos: p. ej. quitar archivos. */
  borrar?(proyecto: Proyecto): void | Promise<void>;
}

/** Calcula el nuevo resultado a partir del que haya al terminar. */
export type Aplicar<K extends IdPaso> = (antes: Pasos[K] | null, version: number) => Pasos[K];
export interface TrabajoEnPaso<C> {
  proyecto: Proyecto; parte: string; carga: C; trabajo: ContextoTrabajo;
  /** Para un trabajo que hace un solo pedido al motor: lo retoma tras un reinicio. */
  opts: OpcionesMotor;
}

export interface ServicioProyectos {
  registrarPaso<K extends IdPaso, P extends z.ZodType>(def: DefinicionPaso<K, P>): void;
  /** Registra en la cola un tipo de trabajo cuyo resultado se guarda en el paso, una sola vez. */
  registrarTrabajo<K extends IdPaso, C extends object = object>(
    paso: K, type: string, hacer: (t: TrabajoEnPaso<C>) => Promise<Aplicar<K>>, opts?: { concurrency?: number },
  ): void;

  crear(p: { datos: EntradaDatos; motor?: string; pedidoId?: string }): VistaProyecto;
  ver(id: string): VistaProyecto;
  recientes(p: { antes?: number; limite: number }): { proyectos: ResumenProyecto[]; siguiente: number | null };
  borrar(id: string): Promise<void>;

  proyecto(id: string): Proyecto;
  leer<K extends IdPaso>(id: string, paso: K): Pasos[K] | null;
  /** El resultado, solo si está aprobado y al día; si no, 409. */
  exigir<K extends IdPaso>(id: string, paso: K): Pasos[K];
  /** Guarda desde código: sube la versión, quita la aprobación y deja desactualizado lo que sigue. */
  guardar<K extends IdPaso>(id: string, paso: K, aplicar: Aplicar<K>): VistaProyecto;
  /** La ficha con los supuestos confirmados o corregidos ya como datos. */
  brief(id: string): Brief;

  /**
   * Repetir el mismo pedido no genera otra vez. Lo fallido se reintenta y conserva lo terminado.
   * `desde` (la versión que se está viendo) pide otra versión de algo que ya está al día.
   */
  ejecutar(id: string, paso: string, p?: { parametros?: unknown; desde?: number }): VistaProyecto;
  /** Suma un trabajo a un paso que ya tiene resultado. La misma `key` no lo crea dos veces. */
  agregarTrabajo(id: string, paso: IdPaso, parte: string, trabajo: TrabajoDePaso & { key: string }): VistaProyecto;
  /** Cambia qué trabajos ya creados sigue un paso: su avance, sus fallos y qué se repite al reintentar. */
  seguir(id: string, paso: IdPaso, cambiar: (trabajos: Record<string, string>) => Record<string, string>): VistaProyecto;
  editar(id: string, paso: string, p: { version: number; cambio: unknown }): VistaProyecto;
  aprobar(id: string, paso: string, p: { version: number; aceptarAvisos?: boolean; /** Ya vio que cambió un paso anterior y lo aprueba como está. */ aceptarCambio?: boolean }): Promise<VistaProyecto>;
  /** Reabre un paso aprobado. Lo que sigue se conserva y solo queda desactualizado si algo cambia. */
  volver(id: string, paso: string): VistaProyecto;
}

declare module "../../contracts.ts" { interface Servicios { proyectos: ServicioProyectos } }
