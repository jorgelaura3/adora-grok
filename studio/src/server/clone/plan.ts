// Del análisis al video nuevo: cuántas escenas, cuánto dura cada una y qué se le cuenta al guionista.
import type { Analisis, EscenaAnuncio, Plan } from "./esquema.ts";
import { SEGUNDOS_CIERRE } from "../script/revision.ts";

const MAX_VIDEO = 60;
const MIN_CLIPS = 3, MAX_CLIPS = 15;
/** Un clip dura al menos 3 s; más de 6 s con el mismo plano se siente lento. */
const MIN_ESCENA = 3, MAX_ESCENA = 6;
const entre = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const decimo = (n: number) => Math.round(n * 10) / 10;

/** Tan largo y con tantas escenas como el anuncio, hasta donde el producto lo permite. */
export function planear(escenas: Pick<EscenaAnuncio, "segundos">[]): Plan {
  const duracion = escenas.reduce((s, e) => s + e.segundos, 0);
  const cuerpo = Math.max(MIN_CLIPS * MIN_ESCENA, Math.min(duracion, MAX_VIDEO) - SEGUNDOS_CIERRE);
  const clips = entre(entre(escenas.length, Math.ceil(cuerpo / MAX_ESCENA), Math.floor(cuerpo / MIN_ESCENA)), MIN_CLIPS, MAX_CLIPS);
  const segundosPorEscena = entre(decimo(cuerpo / clips), MIN_ESCENA, MAX_ESCENA);
  return { clips, segundosPorEscena, segundos: Math.round(clips * segundosPorEscena + SEGUNDOS_CIERRE) };
}

const FUNCION: Record<EscenaAnuncio["objetivo"], string> = {
  gancho: "Detiene a quien mira.", problema: "Muestra el problema.", producto: "Presenta el producto.",
  resultado: "Muestra la situación resuelta.", oferta: "Presenta la oferta.",
};
const frase = (t: string) => t.replace(/[.\s]+$/, "");

/**
 * Lo que lee el guionista. `estructura`, `tipoEscena` y `estiloVisual` tienen la forma de una temática del catálogo
 * y ocupan su lugar. Empieza en gancho y termina en oferta aunque el original no lo hiciera.
 */
export function paraProducir({ escenas, voz, ...resto }: Analisis) {
  const media = escenas.reduce((s, e) => s + e.segundos, 0) / escenas.length;
  return {
    ...resto,
    tipoEscena: voz === "personas" ? "dialogo" as const : "narrador" as const,
    estructura: escenas.map((e, i) => {
      const objetivo = i === 0 ? "gancho" as const : i === escenas.length - 1 ? "oferta" as const : e.objetivo;
      const ritmo = e.segundos < media * 0.6 ? "Momento breve." : e.segundos > media * 1.6 ? "Momento pausado." : "";
      return {
        objetivo,
        instruccion: [FUNCION[objetivo], e.queSeVe && `${frase(e.queSeVe)}.`, e.encuadre && `Encuadre: ${frase(e.encuadre)}.`,
          e.movimiento && `Movimiento: ${frase(e.movimiento)}.`, ritmo].filter(Boolean).join(" "),
      };
    }),
    plan: planear(escenas),
  };
}
export type ParaProducir = ReturnType<typeof paraProducir>;
