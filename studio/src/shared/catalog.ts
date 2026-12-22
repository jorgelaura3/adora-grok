import { z } from "zod";
import { DESTINOS, OBJETIVOS, PAISES, TIPOS_ESCENA, VOCES } from "./schemas.ts";

const Id = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const Rango = z.tuple([z.number().positive(), z.number().positive()]).refine(([a, b]) => a <= b, "rango invertido");

export const Tematica = z.object({
  id: Id, nombre: z.string().min(1), resumen: z.string().min(1),
  grupo: z.enum(["personas", "animada", "musical", "referencia"]),
  voz: z.enum(["personas", "personajes", "narrador", "cancion", "referencia"]),
  tipoEscena: z.enum(TIPOS_ESCENA),
  duracionIdeal: Rango.nullable(), recomendada: z.boolean().default(false), idealPara: z.string(),
  /** Hilo del relato, en orden. Se reparte entre las escenas pedidas. */
  estructura: z.array(z.object({ objetivo: z.enum(OBJETIVOS), instruccion: z.string().min(1) })),
  /** Aspecto que se repite en todas las imágenes y clips. */
  estiloVisual: z.string(),
});
export type Tematica = z.infer<typeof Tematica>;

export const Formato = z.object({
  id: Id, nombre: z.string().min(1), resumen: z.string().min(1),
  personas: z.number().int().min(0).max(2),
  /** Archivos que se piden antes de empezar. */
  archivo: z.object({ tipo: z.enum(["imagen", "video"]), min: z.number().int().min(0), max: z.number().int().min(0), etiqueta: z.string() }).nullable(),
  duracion: Rango, segundosPorEscena: Rango,
  calidadEconomica: z.boolean(), musica: z.boolean(),
  /** false = se dibuja con código, sin motor de video. */
  usaMotorVideo: z.boolean(),
  /** Pasos por los que pasa el proyecto. */
  avatar: z.boolean(),
  opciones: z.array(z.enum(["estilo", "tipoAnuncio", "gancho", "grabacion", "acabado", "estiloAnimacion", "estiloGrafico", "modoVoz"])),
  direccion: z.string().min(1),
});
export type Formato = z.infer<typeof Formato>;

export const Opcion = z.object({ id: Id, nombre: z.string().min(1), descripcion: z.string().default(""), prompt: z.string().default("") });
export type Opcion = z.infer<typeof Opcion>;
const porId = <T extends readonly [string, ...string[]]>(ids: T) => z.array(Opcion.extend({ id: z.enum(ids) }));

export const Catalogo = z.object({
  tematicas: z.array(Tematica), formatos: z.array(Formato),
  opciones: z.object({
    estilo: z.array(Opcion), tipoAnuncio: z.array(Opcion), gancho: z.array(Opcion), grabacion: z.array(Opcion),
    acabado: z.array(Opcion), estiloAnimacion: z.array(Opcion), estiloGrafico: z.array(Opcion), modoVoz: z.array(Opcion),
  }),
  voces: porId(VOCES), destinos: porId(DESTINOS),
  paises: z.array(z.object({ id: z.enum(PAISES), nombre: z.string(), idioma: z.string(), habla: z.string(), moneda: z.string() })),
});
export type Catalogo = z.infer<typeof Catalogo>;
