// El video que sigue un proyecto `trend`. Se guarda en `datos.video`: al principio puede ser el video subido y, al
// aprobar los datos, queda la clave de su análisis. Así una corrección hecha desde otro proyecto no cambia este.
import type { Formato, Tematica } from "../../../shared/catalog.ts";
import type { Brief, Guion } from "../../../shared/schemas.ts";
import type { Parecido } from "../../clone/copias.ts";
import type { Analisis, VistaReferencia } from "../../clone/esquema.ts";
import type { ParaProducir } from "../../clone/plan.ts";
import type { Ctx } from "../../contracts.ts";
import { SEGUNDOS_CIERRE } from "../../script/revision.ts";
import { habladoEn } from "../../script/duracion.ts";
import { comoTematica } from "../projects/contexto.ts";
import { error } from "../projects/errores.ts";
import { fueraDeLoSugerido } from "../projects/medidas.ts";
import type { DatosProyecto } from "../projects/tipos.ts";

export const FORMATO = "trend";
type Datos = Pick<DatosProyecto, "formato" | "video">;

export interface VistaTendencia {
  /** Versión del análisis que usa el proyecto; null si todavía no hay ninguna. */
  key: string | null;
  analisis: Analisis | null;
  /** Por qué no se puede usar todavía. */
  falta: string | null;
  /** El análisis tal como está ahora: puede tener correcciones posteriores a `key`. */
  referencia: VistaReferencia | null;
}

export function verReferencia(ctx: Ctx, { video }: Datos): VistaTendencia {
  const nada = { key: null, analisis: null, referencia: null };
  if (!video) return { ...nada, falta: "Falta el video de la tendencia." };
  const r = ctx.services.referencias.buscar(video);
  if (!r) return { ...nada, falta: "El video de la tendencia todavía no se ha analizado: analízalo antes de seguir." };
  const { vista: referencia, version } = r;
  if (version) return { ...version, falta: null, referencia };
  return {
    ...nada, referencia,
    falta: referencia.estado === "fallido" ? `No se pudo analizar el video de la tendencia: ${(referencia.error ?? "").replace(/[.\s]*$/, ".")} Analízalo otra vez o elige otro.`
      : referencia.estado === "cancelado" ? "El análisis del video de la tendencia se canceló: analízalo otra vez."
        : "El video de la tendencia todavía se está analizando. Espera a que termine.",
  };
}

export const sigue = (d: Datos) => d.formato === FORMATO;
export function faltaReferencia(ctx: Ctx, d: Datos): string[] {
  const falta = sigue(d) && verReferencia(ctx, d).falta;
  return falta ? [falta] : [];
}
export function fijarReferencia(ctx: Ctx, d: DatosProyecto): DatosProyecto {
  const key = sigue(d) && verReferencia(ctx, d).key;
  if (!key) return d;
  const fijo = { ...d, video: key };
  return d.duracionAutomatica ? { ...fijo, duracion: segundosDeReferencia(ctx, fijo, ctx.services.catalogo.formato(d.formato))! } : fijo;
}
/** Escenas tan largas como las del original y, aparte, la tarjeta final, hasta donde el formato lo permite. */
export function segundosDeReferencia(ctx: Ctx, d: Datos, { duracion: [min, max] }: Formato): number | undefined {
  const { analisis } = sigue(d) ? verReferencia(ctx, d) : {};
  return analisis ? Math.min(max, Math.max(min, Math.round(analisis.escenas.reduce((s, e) => s + e.segundos, SEGUNDOS_CIERRE)))) : undefined;
}

export function estiloDeReferencia(ctx: Ctx, datos: DatosProyecto, analisis: Pick<Analisis, "estiloVisual"> | null): string {
  return [comoTematica(ctx.services.catalogo, datos).estiloVisual, analisis?.estiloVisual.replace(/[.\s]+$/, "")].filter(Boolean).join(". ");
}

/** Tantas escenas como el original, mientras quepan en la duración elegida. */
export function medidasDe(escenas: number, { segundosPorEscena: [min, max] }: Pick<Formato, "segundosPorEscena">, duracion: number) {
  const cuerpo = duracion - SEGUNDOS_CIERRE;
  const clips = Math.max(3, Math.min(Math.max(15, Math.ceil(cuerpo / max)), Math.floor(cuerpo / min), Math.max(escenas, Math.ceil(cuerpo / max))));
  return { clips, segundosPorEscena: Math.min(max, Math.max(min, Math.round((cuerpo / clips) * 10) / 10)) };
}

/**
 * Qué escena del original sigue la escena `i` de `escenas`. Sale del mismo grupo de momentos que recibe el guionista
 * (`repartirMomentos`), y siempre se usan la primera y la última.
 */
export function escenaImitada(i: number, escenas: number, originales: number): number {
  const desde = Math.floor((i * originales) / escenas), hasta = Math.max(desde + 1, Math.floor(((i + 1) * originales) / escenas));
  return desde + (escenas > 1 ? Math.round((i / (escenas - 1)) * (hasta - desde - 1)) : 0);
}

export interface GuiaReferencia {
  clave: string; tematica: Tematica; clips: number; segundosPorEscena: number; referencia: ParaProducir;
  /** `suyos`: textos de la persona, que no cuentan como copia. */
  comparar(g: Guion, suyos: string[]): Parecido;
}
/** Lo que el paso de guiones toma del video de referencia; null si el formato no sigue ninguno. */
export function guiaDeReferencia(ctx: Ctx, datos: DatosProyecto, brief: Brief): GuiaReferencia | null {
  if (!sigue(datos)) return null;
  const { catalogo, referencias } = ctx.services;
  const { key, analisis, falta } = verReferencia(ctx, datos);
  if (!key || !analisis) throw error(409, falta!);
  const { referencia: original } = referencias.paraGuion(key, brief);
  const estiloVisual = estiloDeReferencia(ctx, datos, analisis);
  const { estructura, tipoEscena } = original, formato = catalogo.formato(datos.formato);
  const medidas = medidasDe(analisis.escenas.length, formato, datos.duracion);
  if (fueraDeLoSugerido(formato, datos.duracion)) medidas.segundosPorEscena = habladoEn(medidas.segundosPorEscena, tipoEscena);
  return {
    clave: key, ...medidas, referencia: { ...original, estiloVisual, plan: { ...medidas, segundos: datos.duracion } },
    tematica: { ...comoTematica(catalogo, datos, tipoEscena === "narrador"), estructura, estiloVisual },
    comparar: (g, suyos) => referencias.paraGuion(key, brief, suyos).comparar(g),
  };
}
