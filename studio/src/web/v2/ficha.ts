// Los datos del paso «datos» como los escribe la persona. Sin React.
import type { DatosProyecto } from "../../server/v2/projects/tipos.ts";
import type { Catalogo, Formato } from "../../shared/catalog.ts";
import { armarBrief, VACIO, validar, type Borrador, type Errores } from "../v1/borrador.ts";
import type { Foto } from "./Archivos.tsx";

type Negocio = Pick<Borrador, "marca" | "queVende" | "publico" | "dolor" | "oferta" | "comoFunciona" | "beneficios" | "precio" | "mostrarPrecio" | "prohibido" | "indicaciones" | "pais" | "destino" | "fotos">;
export interface Ficha extends Negocio {
  /** null: la mitad del rango del formato. */
  duracion: number | null;
  opciones: Record<string, string>;
  video: Foto | null;
}
const { marca, queVende, publico, dolor, oferta, comoFunciona, beneficios, precio, mostrarPrecio, prohibido, indicaciones, pais, destino, fotos } = VACIO;
export const FICHA_VACIA: Ficha = {
  marca, queVende, publico, dolor, oferta, comoFunciona, beneficios, precio, mostrarPrecio, prohibido, indicaciones, pais, destino, fotos, duracion: null, opciones: {}, video: null,
};

const mitad = ([min, max]: Formato["duracion"]) => Math.round((min + max) / 2);
export function duracionesDe({ duracion: [min, max] }: Formato, actual: number | null) {
  const base: [string, number][] = [["Corto", min], ["Medio", mitad([min, max])], ["Largo", max]];
  return actual && !base.some(([, s]) => s === actual) && actual >= min && actual <= max ? [...base, ["Actual", actual] as [string, number]] : base;
}
/** El estilo de edición se elige sobre el resultado, y la voz propia todavía no se puede producir. */
export const gruposDe = (f: Formato) => f.opciones.filter((g) => g !== "estilo");
export const opcionesDe = (cat: Catalogo, grupo: Formato["opciones"][number]) => cat.opciones[grupo].filter((o) => !(grupo === "modoVoz" && o.id === "clonada"));

const usaFotos = (f: Formato) => f.archivo !== null;
export const maxFotos = (f: Formato) => (f.archivo?.tipo === "imagen" ? f.archivo.max : 4);
export const minFotos = (f: Formato) => (f.archivo?.tipo === "imagen" ? f.archivo.min : 0);

export const aFicha = ({ brief, duracion, opciones, video }: DatosProyecto): Ficha => ({
  ...brief, beneficios: brief.beneficios.join("\n"), duracion, opciones, video: video ? { key: video, nombre: "guardado" } : null,
  fotos: brief.fotosProducto.map((key, i) => ({ key, nombre: `${i + 1}` })),
});
/** Lo que se envía. Deja fuera lo que este formato no usa, p. ej. al venir de otro. */
export function aDatos(x: Ficha, f: Formato): DatosProyecto {
  const [min, max] = f.duracion;
  return {
    formato: f.id, brief: armarBrief({ ...VACIO, ...x, fotos: usaFotos(f) ? x.fotos : [] }),
    duracion: x.duracion !== null && x.duracion >= min && x.duracion <= max ? x.duracion : mitad(f.duracion),
    opciones: Object.fromEntries(Object.entries(x.opciones).filter(([g, id]) => id && f.opciones.includes(g as never))),
    ...(f.archivo?.tipo === "video" && x.video && { video: x.video.key }),
  };
}
export function revisarFicha(x: Ficha, f: Formato, cat: Catalogo, subiendo: number): Errores {
  // Las mismas reglas que con guion propio: solo la marca y lo que se vende son obligatorios.
  const e = validar("negocio", { ...VACIO, ...x, modo: "propio" }, cat);
  if (usaFotos(f)) {
    if (x.fotos.length < minFotos(f)) e.fotos = minFotos(f) === 1 ? "Sube al menos una foto." : `Sube al menos ${minFotos(f)} fotos.`;
    if (x.fotos.length > maxFotos(f)) e.fotos = `Este formato usa como máximo ${maxFotos(f)}: quita ${x.fotos.length - maxFotos(f)}.`;
  }
  if (f.archivo?.tipo === "video" && f.archivo.min && !x.video) e.video = "Sube el video para seguir.";
  if (subiendo) e.subida = "Espera a que termine de subir el archivo.";
  return e;
}
