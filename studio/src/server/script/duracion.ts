// Una duración escrita por la persona: qué admite cada estilo, cuántas escenas salen y cuánto durará un guion.
import { DURACION, MAX_CLIPS, type Escena, type Guion } from "../../shared/schemas.ts";
import { palabras } from "./reparto.ts";
import { presupuesto, ritmoDe, SEGUNDOS_CIERRE, SEGUNDOS_POR_ESCENA } from "./revision.ts";

type Tipo = Escena["tipo"];
/** Ninguna canción sale más corta: es lo mínimo que hace el modelo de música. */
const CANTADO_MIN = 30;
/** Música sin voz antes del primer verso y después del último. */
const MUSICA_SOLA = 4;
/** Silencio al final de un clip en el que alguien habla, y lo menos que dura ese clip. */
const RESPIRO = 0.5, CLIP_MIN = 3;
/** Hasta aquí se alargan las escenas cuando ya son muchas. */
const ESCENA_LARGA = 5;
const POCAS = 15;

export const rangoDe = (tipo?: Tipo) => (tipo === "cancion" ? { min: CANTADO_MIN, max: DURACION.max } : DURACION);
export const fueraDeRango = (segundos: number, tipo?: Tipo) => { const { min, max } = rangoDe(tipo); return !Number.isInteger(segundos) || segundos < min || segundos > max; };

/** Cuántas escenas hacen falta para hablar ese tiempo: de 4 s y, si pasan de 15, de hasta 5 s. */
export const escenasPara = (hablado: number, redondear: (n: number) => number = Math.round) =>
  Math.min(MAX_CLIPS, Math.max(Math.min(POCAS, redondear(hablado / SEGUNDOS_POR_ESCENA)), Math.ceil(hablado / ESCENA_LARGA)));

/** Lo que se habla en una escena de esos segundos. Los clips hablados se piden en segundos enteros y dejan un respiro. */
export const habladoEn = (escena: number, tipo: Tipo) => (tipo === "dialogo" ? Math.max(CLIP_MIN, Math.round(escena)) - RESPIRO : Math.round(escena * 10) / 10);

/** `segundosPorEscena` es lo que se habla en cada una. */
export function medidaPropia(segundos: number, tipo: Tipo) {
  const cuerpo = segundos - SEGUNDOS_CIERRE - (tipo === "cancion" ? MUSICA_SOLA : 0);
  const clips = Math.max(2, escenasPara(cuerpo));
  return { clips, segundosPorEscena: habladoEn(cuerpo / clips, tipo) };
}

/** Palabras por escena para no quedarse corto ni pasarse. */
export const palabrasPorEscena = (segundos: number, tipo: Tipo) => {
  // Un clip hablado se redondea al segundo siguiente: ahí una palabra de más cuesta un segundo entero.
  const max = tipo === "dialogo" ? presupuesto(segundos, tipo) : Math.ceil(segundos * ritmoDe(tipo) - 1e-9);
  return { min: max - 1, max };
};

const decir = (t: string, tipo?: Tipo) => palabras(t).length / ritmoDe(tipo);
/** Lo que se tarda en decir, o en cantar, un texto propio. */
export const segundosHablados = (texto: string, tipo?: Tipo) => Math.round(decir(texto, tipo));

export function duracionPrevista({ escenas, cierre }: Guion): number {
  const tipo = escenas.find((e) => e.tipo !== "mudo")?.tipo;
  const cuerpo = escenas.reduce((s, e) => s + (tipo === "dialogo" ? Math.max(CLIP_MIN, Math.ceil(decir(e.voz) + RESPIRO)) : decir(e.voz, tipo)), 0);
  return Math.round(cuerpo + decir(cierre.voz, tipo) + (tipo === "cancion" ? MUSICA_SOLA : 0));
}
/** Más lejos que esto de lo pedido se nota. */
const MARGEN = 0.15;
export function avisosDeDuracion(g: Guion, pedida: number): string[] {
  const s = duracionPrevista(g);
  return Math.abs(s - pedida) > pedida * MARGEN ? [`Duración: con este texto el video dura unos ${s} s y pediste ${pedida} s.`] : [];
}
