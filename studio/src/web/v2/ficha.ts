// Los datos del paso «datos» como los escribe la persona. Sin React.
import type { z } from "zod";
import type { DatosProyecto, EntradaDatos } from "../../server/v2/projects/tipos.ts";
import type { Catalogo, Formato } from "../../shared/catalog.ts";
import { CALIDAD_NORMAL, conCalidad, type Calidad } from "../../shared/schemas.ts";
import { aCierreEditable, armarBrief, VACIO, validar, type Borrador, type Errores } from "../v1/borrador.ts";
import type { Foto } from "./Archivos.tsx";

/** Con el video de una tendencia, `key` puede ser la de su análisis y `archivo` el video que se subió. */
export interface VideoSubido extends Foto { archivo?: string; /** Su análisis. */ referencia?: string; analizado?: boolean }
export const esTendencia = (f: Formato) => f.id === "trend";

type Negocio = Pick<Borrador, "marca" | "queVende" | "publico" | "dolor" | "oferta" | "comoFunciona" | "beneficios" | "precio" | "mostrarPrecio" | "prohibido" | "indicaciones" | "pais" | "destino" | "fotos" | "cierre">;
export interface Ficha extends Negocio {
  /** null: la mitad del rango del formato, o lo que dure la tendencia. */
  duracion: number | null;
  opciones: Record<string, string>;
  video: VideoSubido | null;
  calidad: Calidad;
}
const { marca, queVende, publico, dolor, oferta, comoFunciona, beneficios, precio, mostrarPrecio, prohibido, indicaciones, pais, destino, fotos, cierre } = VACIO;
export const FICHA_VACIA: Ficha = {
  marca, queVende, publico, dolor, oferta, comoFunciona, beneficios, precio, mostrarPrecio, prohibido, indicaciones, pais, destino, fotos, cierre, duracion: null, opciones: {}, video: null, calidad: CALIDAD_NORMAL,
};

const mitad = ([min, max]: Formato["duracion"]) => Math.round((min + max) / 2);
export function duracionesDe({ duracion: [min, max] }: Formato, actual: number | null) {
  const base: [string, number][] = [["Corto", min], ["Medio", mitad([min, max])], ["Largo", max]];
  return actual && !base.some(([, s]) => s === actual) && actual >= min && actual <= max ? [...base, ["Actual", actual] as [string, number]] : base;
}
/** La voz propia todavía no se puede producir. */
export const opcionesDe = (cat: Catalogo, grupo: Formato["opciones"][number]) => cat.opciones[grupo].filter((o) => !(grupo === "modoVoz" && o.id === "clonada"));

const usaFotos = (f: Formato) => f.archivo !== null;
export const maxFotos = (f: Formato) => (f.archivo?.tipo === "imagen" ? f.archivo.max : 4);
export const minFotos = (f: Formato) => (f.archivo?.tipo === "imagen" ? f.archivo.min : 0);

export const aFicha = ({ brief, duracion, duracionAutomatica, opciones, video, calidad = CALIDAD_NORMAL }: DatosProyecto): Ficha => ({
  ...brief, calidad, beneficios: brief.beneficios.join("\n"), duracion: duracionAutomatica ? null : duracion, opciones, video: video ? { key: video, nombre: "guardado", analizado: true } : null,
  cierre: aCierreEditable(brief.cierre), fotos: brief.fotosProducto.map((key, i) => ({ key, nombre: `${i + 1}` })),
});
/** Lo que se envía. Deja fuera lo que este formato no usa, p. ej. al venir de otro. */
export function aDatos(x: Ficha, f: Formato): z.input<typeof EntradaDatos> {
  const [min, max] = f.duracion;
  const elegida = x.duracion !== null && x.duracion >= min && x.duracion <= max;
  const duracion = elegida ? x.duracion : esTendencia(f) ? undefined : mitad(f.duracion);
  return {
    formato: f.id, brief: armarBrief({ ...VACIO, ...x, fotos: usaFotos(f) ? x.fotos : [] }),
    ...(duracion && { duracion }), ...(duracion && esTendencia(f) && { duracionAutomatica: false }),
    opciones: Object.fromEntries(Object.entries(x.opciones).filter(([g, id]) => id && f.opciones.includes(g as never))),
    ...(f.archivo?.tipo === "video" && x.video && { video: esTendencia(f) ? x.video.key : x.video.archivo ?? x.video.key }),
    ...(f.usaMotorVideo && conCalidad(x.calidad)),
  };
}
/** Lo que decide el precio. Lo que se escribe no lo cambia, así que no se vuelve a preguntar con cada letra. */
export function paraPrecio(x: Ficha, f: Formato, motor?: string | null) {
  const d = aDatos(x, f), { pais, fotosProducto, cierre } = d.brief;
  return { ...d, brief: { marca: "-", queVende: "-", pais, fotosProducto, ...(cierre && { cierre: { ...cierre, boton: "", instrucciones: cierre.instrucciones && "-" } }) }, ...(motor && { motor }) };
}
export function revisarFicha(x: Ficha, f: Formato, cat: Catalogo, subiendo: number): Errores {
  // Las mismas reglas que con guion propio: solo la marca y lo que se vende son obligatorios.
  const e = validar("negocio", { ...VACIO, ...x, modo: "propio" }, cat);
  if (usaFotos(f)) {
    if (x.fotos.length < minFotos(f)) e.fotos = minFotos(f) === 1 ? "Sube al menos una foto." : `Sube al menos ${minFotos(f)} fotos.`;
    if (x.fotos.length > maxFotos(f)) e.fotos = `Este formato usa como máximo ${maxFotos(f)}: quita ${x.fotos.length - maxFotos(f)}.`;
  }
  if (f.archivo?.tipo === "video" && f.archivo.min && !x.video) e.video = "Sube el video para seguir.";
  if (esTendencia(f) && x.video && !x.video.analizado) e.video = "Todavía no se puede usar: hace falta terminar el análisis del video.";
  if (subiendo) e.subida = "Espera a que termine de subir el archivo.";
  return e;
}
