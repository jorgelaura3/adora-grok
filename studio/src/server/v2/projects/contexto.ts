// Qué se le cuenta a la IA en cada paso: lo que dijo o confirmó la persona es un dato; lo demás, solo una idea.
import type { Formato, Tematica } from "../../../shared/catalog.ts";
import type { Brief, Guion } from "../../../shared/schemas.ts";
import type { ServicioCatalogo } from "../../catalog/module.ts";
import { bloque } from "../../script/pedir.ts";
import { plano, SEGUNDOS_CIERRE } from "../../script/revision.ts";
import type { DatosProyecto, Estrategia, Idea } from "./tipos.ts";

/** Lo que es cierto según la persona. */
export const hechosDe = (e: Estrategia | null): string[] => (e ? [
  ...e.supuestos.flatMap((s) => (s.estado === "confirmado" ? [s.texto] : s.estado === "corregido" ? [s.correccion!] : [])),
  ...e.escrito,
] : []);
/** Lo que no se puede afirmar: sin confirmar, descartado, o la versión equivocada de algo corregido. */
export const sinConfirmarDe = (e: Estrategia | null): string[] =>
  (e?.supuestos ?? []).filter((s) => s.estado !== "confirmado").map((s) => s.texto);

/** Van en `comoFunciona` porque la revisión del guion toma de la ficha los datos permitidos. */
export function conHechos(brief: Brief, e: Estrategia | null): Brief {
  const hechos = hechosDe(e);
  return hechos.length ? { ...brief, comoFunciona: [brief.comoFunciona, "Datos confirmados por el vendedor:", ...hechos.map((h) => `- ${h}`)].filter(Boolean).join("\n") } : brief;
}

/** La estrategia sin nada que dependa de un supuesto no confirmado. */
export function ideasFirmes(e: Estrategia) {
  const firmes = new Set(e.supuestos.filter((s) => s.estado === "confirmado").map((s) => s.id));
  const textos = (ideas: Idea[]) => ideas.filter((i) => i.texto && i.supuestos.every((s) => firmes.has(s))).map((i) => i.texto);
  return {
    dolores: textos(e.dolores), deseos: textos(e.deseos), objeciones: textos(e.objeciones),
    mecanismo: { problema: textos([e.mecanismo.problema])[0] ?? "", solucion: textos([e.mecanismo.solucion])[0] ?? "" },
  };
}

export const seccionSinConfirmar = (lista: string[]) => (lista.length ? `# Sin confirmar
El vendedor no confirmó esto y puede ser falso. No lo afirmes, no lo insinúes ni lo muestres en la imagen.
${bloque("sin_confirmar", lista)}` : "");

export const seccionEstrategia = (e: Estrategia) => [`# Estrategia aprobada
Son ideas sobre el comprador para elegir el enfoque, no datos del producto: lo que no esté en la ficha no se afirma.
${bloque("estrategia", ideasFirmes(e))}`, seccionSinConfirmar(sinConfirmarDe(e))].filter(Boolean).join("\n\n");

const COMUNES = new Set("para como este esta estos estas esos esas tiene tienen puede pueden producto productos cliente clientes persona personas gente quiere quieren usar usan desde hasta cada todo toda todos todas sobre entre cuando donde porque muy mucho mucha muchos muchas algo solo sola tambien siempre nunca mejor mismo misma otro otra otros otras hacer hace ellos ellas suele suelen tener".split(" "));
const raiz = (p: string) => (/\d/.test(p) ? p : p.slice(0, 5));
const palabrasClave = (t: string) => new Set((plano(t).match(/[\p{L}\p{N}]+/gu) ?? []).filter((p) => /\d/.test(p) || (p.length >= 4 && !COMUNES.has(p))).map(raiz));

/** Supuestos que el texto repite, sin contar las palabras que ya están en `conocido`. */
export function daPorHecho(texto: string, supuestos: string[], conocido = ""): string[] {
  const dichas = palabrasClave(texto), sabidas = palabrasClave(conocido);
  return supuestos.filter((s) => {
    const claves = [...palabrasClave(s)].filter((p) => !sabidas.has(p));
    const estan = claves.filter((p) => dichas.has(p));
    if (!claves.length || claves.some((p) => /\d/.test(p) && !dichas.has(p))) return false;
    return estan.length >= (claves.length < 3 ? claves.length : claves.length * 0.75);
  });
}
/** Lo que la persona ya dijo, para no confundirlo con un supuesto. */
export const conocidoDe = ({ prohibido: _p, fotosProducto: _f, ...b }: Brief, fuentes: string[] = []) => [...Object.values(b).flat(), ...fuentes].join("\n");

export function supuestosEnGuion(g: Guion, sinConfirmar: string[], conocido: string): string[] {
  const { cierre: c, copy } = g;
  const lugares: [string, string][] = [
    ...g.escenas.flatMap((e): [string, string][] => [[`Escena ${e.numero}`, e.voz], [`Imagen ${e.numero}`, e.queSeVe]]),
    ["Cierre", [c.titular, c.oferta, c.detalle, c.voz].join("\n")], ["Texto del anuncio", [copy.titulo, copy.textoPrincipal, copy.mensajePrecargado].join("\n")],
  ];
  return lugares.flatMap(([lugar, texto]) => daPorHecho(texto, sinConfirmar, conocido).map((s) => `${lugar}: da por hecho «${s}», que no está confirmado.`));
}

const piezas = (t: string) => t.split(/\s+/).filter(Boolean);
const limpia = (p: string) => plano(p).replace(/[^\p{L}\p{N}]/gu, "");
/** Los trozos que la persona agregó al editar; el resto del texto sigue siendo de la IA. */
export function agregado(antes: string, despues: string): string[] {
  const previas = new Set(piezas(antes).map(limpia));
  const trozos: string[] = [];
  let trozo: string[] = [];
  for (const p of piezas(despues)) {
    const nueva = !previas.has(limpia(p));
    if (nueva || trozo.length) trozo.push(p);
    // La palabra que sigue dice de qué es la cantidad: "10 horas".
    if (!nueva && trozo.length) { trozos.push(trozo.join(" ")); trozo = []; }
  }
  return trozo.length ? [...trozos, trozo.join(" ")] : trozos;
}
/** Olvida los trozos que otra edición quitó. */
export const vigentes = (trozos: string[], texto: string) => {
  const t = piezas(texto).join(" ");
  return [...new Set(trozos)].filter((x) => t.includes(x));
};

/** Cuántas escenas y de cuántos segundos para llegar a la duración pedida. */
export function medidas({ segundosPorEscena: [min, max] }: Pick<Formato, "segundosPorEscena">, duracion: number) {
  const habladas = duracion - SEGUNDOS_CIERRE;
  const clips = Math.min(15, Math.max(3, Math.round(habladas / ((min + max) / 2))));
  return { clips, segundosPorEscena: Math.min(max, Math.max(min, Math.round((habladas / clips) * 10) / 10)) };
}

/** El servicio de guiones trabaja con temáticas; un formato se le presenta como una. */
export function comoTematica(catalogo: ServicioCatalogo, { formato, opciones }: DatosProyecto): Tematica {
  const f = catalogo.formato(formato);
  const elegidas = (...grupos: Formato["opciones"]) =>
    grupos.flatMap((g) => (opciones[g] ? [catalogo.opcion(g, opciones[g]).prompt] : [])).filter(Boolean).join(" ");
  const hablan = f.personas > 0 && f.id !== "voz-en-off";
  const quien = !hablan ? "" : f.personas === 1
    ? "Habla una sola persona en todo el video, con el mismo nombre en cada `hablante`."
    : "Hablan dos personas que se responden: usa siempre los mismos dos nombres en `hablante`.";
  return {
    id: f.id, nombre: f.nombre, resumen: [f.resumen, f.direccion, quien, elegidas("tipoAnuncio", "gancho")].filter(Boolean).join(" "),
    grupo: "personas", voz: hablan ? "personas" : "narrador", tipoEscena: hablan ? "dialogo" : "narrador",
    duracionIdeal: f.duracion, recomendada: false, idealPara: "", estructura: [],
    estiloVisual: elegidas("grabacion", "acabado", "estiloAnimacion").replace(/\.$/, ""),
  };
}

