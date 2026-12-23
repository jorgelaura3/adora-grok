// Qué se le cuenta a la IA en cada paso: lo que dijo o confirmó la persona es un dato; lo demás, solo una idea.
import type { Formato, Tematica } from "../../../shared/catalog.ts";
import type { Brief, Guion } from "../../../shared/schemas.ts";
import type { ServicioCatalogo } from "../../catalog/module.ts";
import { bloque } from "../../script/pedir.ts";
import { cifras, plano, SEGUNDOS_CIERRE } from "../../script/revision.ts";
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

const COMUNES = new Set("para como este esta estos estas esos esas tiene tienen tengo tienes puede pueden producto productos cliente clienta clientes persona personas gente quiere quieren usar usan desde hasta cada todo toda todos todas sobre entre cuando donde porque muy mucho mucha muchos muchas algo solo sola tambien siempre nunca mejor mismo misma otro otra otros otras hacer hace ellos ellas suele suelen tener vendedor".split(" "));
/** Raíz corta: junta "dura" con "duran" y "pago" con "pagar". */
const raiz = (p: string) => { const r = p.slice(0, 5).replace(/(?:[aeiou][ns]?|[aeiou]r)$/, ""); return r.length >= 3 ? r : p.slice(0, 5); };
/** Coincidir solo en estas no prueba nada: "tengo poco tiempo". */
const GENERICAS = new Set("poco poca tiempo hora dias semana semanas meses casa trabajo trabajar vida manana noche tarde nuevo nueva bueno buena facil rapido grande primer primera momento forma veces compra comprar pide precio funciona sirve dura".split(" ").map(raiz));
const NUMERALES = ["dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve"];
/** "ocho" y "8" son lo mismo también sin unidad detrás. */
const enCifras = (t: string) => plano(t).replace(/\p{L}+/gu, (p) => { const i = NUMERALES.indexOf(p); return i < 0 ? p : String(i + 2); });

interface Claves { palabras: Set<string>; cifras: number[][] }
function clavesDe(t: string): Claves {
  const c = cifras(enCifras(t));
  const numeros = new Set(c.flatMap((x) => x.texto.split(/\s+/)));
  const palabras = (enCifras(t).match(/\p{L}+/gu) ?? []).filter((p) => p.length >= 4 && !COMUNES.has(p) && !numeros.has(p));
  return { palabras: new Set(palabras.map(raiz)), cifras: c.map((x) => x.valores) };
}

const NIEGA = /(?<!\p{L})(?:no|ni|nunca|jamas|tampoco|sin|ningun[ao]?)(?!\p{L})/u;
/** En una nota también niega quien manda quitar algo. */
const RECHAZA = /(?<!\p{L})(?:quit|elimin|borr|evit|sac[ao]|fals[oa]|mentira|incorrect|prohibid)\p{L}*/u;
const oraciones = (t: string) => t.match(/[^.!?\n]+(?:[.,]\d+[^.!?\n]*)*[.!?]*/g) ?? [];
/** Trozos con su propio sí o no: "no dura 8 horas, dura 3" son dos. */
const clausulas = (t: string) => t.split(/[,;:](?!\d)|\s(?:pero|sino|aunque)\s|\s+y\s+(?=(?:no|sin)\s)/i).filter((c) => c.trim());
const niega = (t: string) => NIEGA.test(plano(t));
/** La negación alcanza a lo que viene después: "tengo poco tiempo y él | no quiere salir". */
const tramos = (t: string) => clausulas(t).flatMap((c) => c.split(/\s(?=(?:no|ni|nunca|jam[aá]s|tampoco|sin|ning[uú]n[ao]?)\s)/i));
/** Lo esencial de una frase corta suele ir al final: "el vaso es irrompible". */
const esencia = (c: Claves) => [...c.palabras].at(-1);
/** Las palabras que el texto afirma, o las que niega junto con su sujeto. */
function conSigno(t: string, negativo: boolean, esencial?: string): Claves {
  const negados = tramos(t).filter(niega);
  if (!negativo) return clavesDe(tramos(t).filter((c) => !negados.includes(c)).join(" , "));
  const c = clavesDe(negados.join(" , "));
  return esencial && c.palabras.has(esencial) ? clavesDe(t) : c;
}

const tiene = (c: number[][], valores: number[]) => c.some((v) => v.some((x) => valores.includes(x)));
/** Cuánto de `s` aparece en `en`: cifras y palabras valen igual. */
function parecido(s: Claves, en: Claves) {
  const estan = [...s.palabras].filter((p) => en.palabras.has(p));
  const total = s.palabras.size + s.cifras.length;
  return { estan, total, hay: estan.length + s.cifras.length, cifras: s.cifras.every((c) => tiene(en.cifras, c)) };
}
type Certeza = "si" | "quiza" | null;
interface Trato { conocido?: string; delComprador?: boolean; /** La persona dijo que no es así: basta con nombrar lo esencial. */ negado?: boolean }

function comparar(texto: string, supuesto: string, { conocido = "", delComprador, negado }: Trato = {}): Certeza {
  const negativo = niega(supuesto);
  const todas = clavesDe(supuesto), final = esencia(todas);
  // Una pregunta de la persona no es un dato.
  const sabido = conSigno(oraciones(conocido).filter((o) => !o.includes("?")).join(" , "), negativo);
  const s: Claves = { palabras: new Set([...todas.palabras].filter((p) => !sabido.palabras.has(p))), cifras: todas.cifras.filter((c) => !tiene(sabido.cifras, c)) };
  if (!s.palabras.size && !s.cifras.length) return null;
  const partes = oraciones(texto);
  let mejor: Certeza = null;
  // De dos en dos: "¿Su batería? Ocho horas."
  for (let i = 0; i < Math.max(1, partes.length - 1); i++) {
    const p = parecido(s, conSigno(partes.slice(i, i + 2).join(" , "), negativo, final));
    if (!p.cifras) continue;
    if (negado && nombra(p, s, final)) return "si";
    if (p.hay < (p.total < 3 ? p.total : p.total * 0.75)) continue;
    if (s.cifras.length || (!delComprador && p.estan.some((x) => !GENERICAS.has(x)))) return "si";
    mejor = "quiza";
  }
  return mejor;
}
const nombra = (p: ReturnType<typeof parecido>, s: Claves, final?: string) => p.cifras && p.hay * 2 >= p.total && (s.cifras.length > 0 || p.estan.includes(final!));

/** Supuestos que el texto afirma, sin contar lo que ya está en `conocido`. */
export const daPorHecho = (texto: string, supuestos: string[], conocido = ""): string[] => supuestos.filter((s) => comparar(texto, s, { conocido }) === "si");

/** Lo último que la persona dijo de un supuesto. */
function segunPersona(s: string, dichos: string[]): "afirmado" | "negado" | null {
  const claves = clavesDe(s), negativo = niega(s), final = esencia(claves);
  let r: "afirmado" | "negado" | null = null;
  for (const c of dichos.flatMap(oraciones).filter((o) => !o.includes("?")).flatMap(clausulas)) {
    if (!nombra(parecido(claves, clavesDe(c)), claves, final)) continue;
    const donde = tramos(c).find((t) => clavesDe(t).palabras.has(final!)) ?? c;
    r = RECHAZA.test(plano(c)) || niega(donde) !== negativo ? "negado" : "afirmado";
  }
  return r;
}

const ES_COMPRADOR = /^(?:(?:el|la|los|las|tus?|sus?|un|una) )?(?:client|comprador|public|usuari|person|gente)/;
/**
 * Busca lo que nadie confirmó o la persona negó. `seguros` se corrige y frena la aprobación; `dudosos` solo se avisa.
 * `dichos`: notas y textos de la persona, en orden.
 */
export function crearRevisor(e: Estrategia, brief: Brief, dichos: string[] = []) {
  const { prohibido: _p, fotosProducto: _f, ...ficha } = conHechos(brief, e);
  const conocido = Object.values(ficha).flat().join("\n");
  const publico = clavesDe(brief.publico).palabras;
  const correcciones = e.supuestos.flatMap((s) => (s.estado === "corregido" ? [s.correccion!] : []));
  const vigilados = e.supuestos.flatMap((s) => {
    const segun = segunPersona(s.texto, [...correcciones, ...e.escrito, ...dichos]);
    if (segun === "afirmado" || (s.estado === "confirmado" && segun !== "negado")) return [];
    const [sujeto] = clavesDe(s.texto).palabras;
    const negado = segun === "negado" || s.estado === "corregido" || s.estado === "descartado";
    return [{ texto: s.texto, trato: { negado, conocido: negado ? "" : conocido, delComprador: ES_COMPRADOR.test(plano(s.texto)) || publico.has(sujeto!) } }];
  });
  return (texto: string) => {
    const r = vigilados.map((v) => ({ s: v.texto, c: comparar(texto, v.texto, v.trato) }));
    return { seguros: r.filter((x) => x.c === "si").map((x) => x.s), dudosos: r.filter((x) => x.c === "quiza").map((x) => x.s) };
  };
}
export type Revisor = ReturnType<typeof crearRevisor>;

export function supuestosEnGuion(g: Guion, revisor: Revisor) {
  const { cierre: c, copy } = g;
  const lugares: [string, string][] = [
    ...g.escenas.flatMap((e): [string, string][] => [[`Escena ${e.numero}`, e.voz], [`Imagen ${e.numero}`, e.queSeVe]]),
    ["Cierre", [c.titular, c.oferta, c.detalle, c.voz].join("\n")], ["Texto del anuncio", [copy.titulo, copy.textoPrincipal, copy.mensajePrecargado].join("\n")],
  ];
  const r = lugares.map(([lugar, texto]) => ({ lugar, ...revisor(texto) }));
  return {
    seguros: r.flatMap(({ lugar, seguros }) => seguros.map((s) => `${lugar}: da por hecho «${s}», que no está confirmado.`)),
    dudosos: r.flatMap(({ lugar, dudosos }) => dudosos.map((s) => `${lugar}: revisa si da a entender «${s}», que no está confirmado.`)),
  };
}

const piezas = (t: string) => t.split(/\s+/).filter(Boolean);
const limpia = (p: string) => plano(p).replace(/[^\p{L}\p{N}]/gu, "");
/** Los trozos que la persona agregó al editar; el resto del texto sigue siendo de la IA. */
export function agregado(antes: string, despues: string): string[] {
  const previas = new Set(piezas(antes).map(limpia));
  const trozos: string[] = [];
  let trozo: string[] = [], negado = false;
  const cerrar = () => { trozos.push(trozo.join(" ")); trozo = []; negado = false; };
  for (const p of piezas(despues)) {
    const nueva = !previas.has(limpia(p));
    if (nueva || trozo.length) trozo.push(p);
    if (nueva && niega(p)) negado = true;
    // La palabra que sigue dice de qué es la cantidad ("10 horas"); una negación necesita su frase entera.
    if (trozo.length && (negado ? /[.,;:!?]$/.test(p) : !nueva)) cerrar();
  }
  if (trozo.length) cerrar();
  return trozos;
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
export function comoTematica(catalogo: ServicioCatalogo, { formato, opciones }: DatosProyecto, enOff = formato === "voz-en-off"): Tematica {
  const f = catalogo.formato(formato);
  const elegidas = (...grupos: Formato["opciones"]) =>
    grupos.flatMap((g) => (opciones[g] ? [catalogo.opcion(g, opciones[g]).prompt] : [])).filter(Boolean).join(" ");
  const hablan = f.personas > 0 && !enOff;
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

