// Contrato entre el paso de producción y los formatos. Cada carpeta registra los suyos:
//   ctx.services.produccion.registrar({ formatos: ["podcast"], producir })
// El módulo que lo hace necesita `order` mayor que 21, que es el de producción.
import type { Guion } from "../../../shared/schemas.ts";
import type { NuevoTrabajo } from "../../contracts.ts";
import type { Proyecto } from "../projects/tipos.ts";

export interface PedidoProduccion {
  proyecto: Proyecto;
  /** El mismo id que su ángulo. Cada guion aprobado es un video. */
  guionId: string; guion: Guion;
  /** Avatares aprobados, en orden: el primero es la persona A y el segundo la B. Vacío si el formato no usa personas. */
  avatares: string[];
  /** Carpeta de almacenamiento propia de este video. */
  prefijo: string;
  /** Crea un trabajo del proyecto. La misma `key` no lo crea dos veces. */
  encolar(trabajo: Pick<NuevoTrabajo, "type" | "dependsOn" | "maxAttempts"> & { key: string; payload: object }): string;
}

export interface PlanProduccion {
  /** Videos terminados que se entregan, p. ej. con voz original y con voz fija. El resultado de cada trabajo es `VideoTerminado`. */
  versiones: { nombre: string; jobId: string }[];
  /** Piezas por escena, para mostrarlas y rehacerlas. */
  escenas: { numero: number; imagenJobId?: string; clipJobId?: string }[];
}
export interface VideoTerminado { key: string; seconds: number; avisos: string[] }

export interface ProductorFormato {
  /** Ids de formatos.json. */
  formatos: string[];
  /** Lo que impide producir, en español. Se comprueba antes de gastar. */
  faltan?(proyecto: Proyecto): string[];
  /** Encola todo el video. Síncrona y todo o nada. */
  producir(p: PedidoProduccion): PlanProduccion;
  /** Rehace una escena y vuelve a montar. Sin ella, la escena no se puede rehacer. */
  rehacer?(p: PedidoProduccion, plan: PlanProduccion, escena: { numero: number; que: "imagen" | "clip" }): PlanProduccion;
}

export interface ServicioProduccion {
  /** Falla si el formato ya tiene productor. */
  registrar(productor: ProductorFormato): void;
}

declare module "../../contracts.ts" { interface Servicios { produccion: ServicioProduccion } }
