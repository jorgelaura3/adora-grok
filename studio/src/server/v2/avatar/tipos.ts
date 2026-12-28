import { z } from "zod";
import type { Entrada } from "../../../shared/engine.ts";
import { AssetKey, Brief, PAISES } from "../../../shared/schemas.ts";
import type { PersonaVisual } from "../../scenes/tipos.ts";
import { problemaDePersona } from "./adultos.ts";

/** Texto libre sobre la persona: no puede describir a un menor ni pedir el parecido de alguien real. */
const sobreLaPersona = (max: number) => z.string("Debe ser un texto").trim().max(max, `Máximo ${max} caracteres`)
  .superRefine((t, ctx) => { const message = problemaDePersona(t); if (message) ctx.addIssue({ code: "custom", message }); });
const texto = (max: number) => z.string("Debe ser un texto").trim().max(max, `Máximo ${max} caracteres`).default("");
const Foto = z.string("Indica la foto subida").refine((k) => AssetKey.safeParse(k).success, "La foto no es válida");

export const PedidoAvatar = z.object({
  nombre: texto(80),
  descripcion: sobreLaPersona(1500).default(""),
  /** Guía estilo, edad, ropa y ánimo; nunca la cara. */
  fotoInspiracion: Foto.optional(),
  fotosPropias: z.array(Foto, "Debe ser una lista de fotos").max(3, "Usa como máximo 3 fotos").default([]),
  /** Lo declara la persona de las fotos. */
  consentimiento: z.boolean("Debe ser verdadero o falso").default(false),
  marca: texto(100),
  queVende: texto(500),
  publico: texto(200),
  pais: z.enum(PAISES, "País no válido").default(Brief.shape.pais.parse(undefined)),
  /** Distingue a las personas de un mismo video. */
  etiqueta: z.enum(["A", "B"], "Usa A o B").default("A"),
  motor: z.string("Motor no válido").optional(),
}, "Envía los datos de la persona").superRefine((p, ctx) => {
  const error = (campo: string, message: string) => ctx.addIssue({ code: "custom", path: [campo], message });
  if (p.fotoInspiracion && p.fotosPropias.length) error("fotosPropias", "Elige una foto de inspiración o tus propias fotos, no ambas");
  if (!p.descripcion && !p.fotoInspiracion && !p.fotosPropias.length) error("descripcion", "Describe a la persona o sube una foto");
  if (p.fotosPropias.length && !p.consentimiento) error("consentimiento", "Para usar tus fotos, confirma que son tuyas y que das tu consentimiento");
});
export type PedidoAvatar = z.output<typeof PedidoAvatar>;

/** Sin nota se piden otras personas distintas. */
export const PedidoOtras = z.object({ nota: sobreLaPersona(1000).default("") }, "Envía la nota");
export const PedidoElegir = z.object({ opcion: z.number("Indica el número de la opción").int("Indica el número de la opción") }, "Indica la opción");

export interface Opcion {
  /** Único en todo el avatar: la segunda ronda sigue la cuenta. */
  numero: number;
  key: string;
  /** De 0 a 10. */
  puntaje: number;
  motivo: string;
  recomendada: boolean;
  /** Cómo se ve la persona, para repetirla en las escenas. */
  descripcion: string;
}
export interface Ronda {
  numero: number; nota: string; estado: "creando" | "lista" | "fallida"; error: string | null; opciones: Opcion[];
}
export interface Avatar {
  id: string; nombre: string; etiqueta: string;
  origen: "descripcion" | "inspiracion" | "propias";
  /** `opciones`: falta elegir. `preparando`: se crean las referencias de la elegida. */
  estado: "creando" | "opciones" | "preparando" | "listo" | "fallido";
  etapa: string; progreso: number; error: string | null; avisos: string[];
  rondas: Ronda[];
  /** La de la última ronda con opciones. */
  recomendada: number | null;
  elegida: number | null;
  descripcion: string;
  /** Vacío hasta que esté lista la persona elegida. */
  referencias: Entrada[];
  /** Cuándo se dio el consentimiento para usar las fotos propias. */
  consentimientoEn: string | null;
  creadoEn: string;
}
export type AvatarGuardado = Pick<Avatar, "id" | "nombre" | "etiqueta" | "origen" | "descripcion" | "referencias" | "creadoEn"> & { /** Solo para el administrador: el invitado que la creó. */ pedidoPor?: string; /** La opción que muestran sus referencias. */ elegida: number };

/** Los errores de uso son HTTPException (400, 404 o 409) o ZodError. `jobId` sirve para `dependsOn`. */
export interface Avatares {
  crear(pedido: z.input<typeof PedidoAvatar>): Promise<{ id: string; jobId: string }>;
  /** `opcion` es la que usa un proyecto, aunque después se eligiera otra en otro lado. Igual en los métodos que siguen. */
  obtener(id: string, opcion?: number): Avatar;
  otras(id: string, nota?: string): { jobId: string };
  /** 409 si la opción no pasó la revisión. Repetirlo con una cuya preparación falló la reintenta. */
  elegir(id: string, opcion: number): { jobId: string };
  /** Repite lo último que falló; si las imágenes ya estaban hechas, solo su revisión. */
  reintentar(id: string, opcion?: number): { jobId: string };
  /** Personas listas para usar, primero las más nuevas. */
  listar(): AvatarGuardado[];
  /** Lista para `escenas.encolar`. `label` reemplaza la etiqueta guardada. */
  persona(id: string, label?: string, opcion?: number): PersonaVisual;
  /** Una o dos personas de un mismo video: la primera es A y la segunda, B. */
  personas(ids: string[], opciones?: (number | undefined)[]): PersonaVisual[];
  referencias(id: string, label?: string): Entrada[];
}

export interface CargaRonda {
  pedido: PedidoAvatar;
  nota: string;
  /** Las de todas las rondas, de la más antigua a la más nueva. */
  notas: string[];
  anteriores: { opcion: number; descripcion: string }[];
  primera: number;
}
/**
 * `opciones` solo trae las que aprobó la revisión, que es también el control de mayoría de edad.
 * Un veredicto en contra es un resultado con `error`, no un fallo: así no se puede volver a tirar los dados.
 */
export interface ResultadoRonda { opciones: Opcion[]; descartadas: { numero: number; motivo: string }[]; avisos: string[]; error?: string }
export interface CargaReferencias { pedido: PedidoAvatar; opcion: Opcion; edad: string }
/** La primera es la opción elegida, de frente. Vacío, con `error`, si parece menor de edad. */
export interface ResultadoReferencias { keys: string[]; descripcion: string; avisos: string[]; error?: string }

declare module "../../contracts.ts" { interface Servicios { avatares: Avatares } }
