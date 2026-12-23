// Datos del análisis de un anuncio ajeno. Sin dependencias del servidor: también los usa la pantalla.
import { z } from "zod";
import { OBJETIVOS } from "../../shared/schemas.ts";

export const LIMITE_TEXTO = 400;
export const MAX_ESCENAS_ANUNCIO = 15;
/** Un texto largo se corta: no vale la pena repetir el análisis por eso. */
const cortado = (max: number) => z.string().trim().overwrite((t) => (t.length <= max ? t : t.slice(0, max).replace(/\s+\S*$/, ""))).meta({ maxLength: max });
const hasta = (max: number, largo: number) => z.array(cortado(largo)).overwrite((x) => x.filter(Boolean).slice(0, max)).meta({ maxItems: max });
const Texto = cortado(LIMITE_TEXTO);

export const EscenaAnuncio = z.object({
  objetivo: z.enum(OBJETIVOS),
  /** Segundo del original en que empieza; se conserva aunque se quiten otras escenas. */
  inicio: z.number().min(0),
  segundos: z.number().positive().max(300),
  encuadre: Texto, movimiento: Texto,
  /** Qué hace la escena por el anuncio, dicho sin el producto original. */
  queSeVe: Texto,
});
export type EscenaAnuncio = z.infer<typeof EscenaAnuncio>;

export const LLAMADOS = ["comprar", "escribir", "visitar", "registrarse", "ninguno"] as const;

/** Lo que se aprende de un anuncio y la persona puede corregir. */
export const Analisis = z.object({
  formato: Texto, gancho: Texto, ritmo: Texto, tono: Texto, estiloVisual: Texto,
  voz: z.enum(["personas", "narrador", "cancion", "ninguna"]),
  llamado: z.enum(LLAMADOS),
  escenas: z.array(EscenaAnuncio).min(1).max(MAX_ESCENAS_ANUNCIO),
});
export type Analisis = z.infer<typeof Analisis>;

/** Lo que pertenece al anuncio original. Solo sirve para comprobar que no se copia; nunca llega al guionista. */
export const Ajeno = z.object({
  marcas: hasta(30, 100), personas: hasta(30, 100), frases: hasta(200, 1000),
  /** Eslogan de la marca: aunque sea corto, repetirlo es copiar. */
  lemas: hasta(10, 200).default([]),
});
export type Ajeno = z.infer<typeof Ajeno>;

export const RespuestaIA = Analisis.extend({
  escenas: z.array(EscenaAnuncio.omit({ inicio: true })).min(1).max(MAX_ESCENAS_ANUNCIO), seEscucho: z.boolean(), ajeno: Ajeno,
});

/** Si el análisis falla en esta etapa, el problema es el archivo y repetir no sirve. */
export const ETAPA_ARCHIVO = "Revisando el video";

/** Tamaño del video nuevo. */
export interface Plan { clips: number; segundosPorEscena: number; segundos: number }

export interface VistaReferencia {
  id: string;
  /** Archivo original; se envía otra vez para repetir un análisis fallido. */
  video: string;
  estado: "pendiente" | "corriendo" | "listo" | "fallido" | "cancelado";
  etapa: string; error: string | null;
  resultado: {
    /** Valor de `referencia` en el carrito. Cambia cada vez que se guarda una corrección. */
    key: string;
    analisis: Analisis; plan: Plan;
    /** Segundos del anuncio original. */
    duracion: number;
    cortes: number;
    voz: "analizada" | "sin-audio" | "no-escuchada";
    frases: number;
    /** Problemas del archivo que no impidieron el análisis. */
    avisos: string[];
    cuadros: { key: string; segundo: number }[];
  } | null;
}
