// Avisos sobre un guion: lo que no cabe, cifras que nadie dio y palabras prohibidas.
import type { Brief, Guion } from "../../shared/schemas.ts";
import { palabras } from "./reparto.ts";

export const PALABRAS_POR_SEGUNDO = 2.4;
export const SEGUNDOS_POR_ESCENA = 4;
export const SEGUNDOS_CIERRE = 5;
const MINIMO_ESCENA = 3;

/** Palabras que se piden a la IA; se avisa solo al pasar de `tope`. */
export const presupuesto = (segundos: number) => Math.floor(segundos * PALABRAS_POR_SEGUNDO);
const tope = (segundos: number) => Math.ceil(segundos * PALABRAS_POR_SEGUNDO);

/** Tiempos previstos según lo que tarda en decirse cada texto. */
export function conTiempos(g: Guion): Guion {
  let t = 0;
  const tramo = (voz: string, minimo: number) => {
    const inicio = t;
    t = Math.round((t + Math.max(minimo, palabras(voz).length / PALABRAS_POR_SEGUNDO)) * 10) / 10;
    return { inicio, fin: t };
  };
  const escenas = g.escenas.map((e) => ({ ...e, ...tramo(e.voz, MINIMO_ESCENA) }));
  return { ...g, escenas, cierre: { ...g.cierre, ...tramo(g.cierre.voz, SEGUNDOS_CIERRE) } };
}

/** Sin tildes ni mayúsculas. */
export const plano = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const NUMEROS = new Map<string, number>([
  ..."cero un dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiun veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve"
    .split(" ").map((p, i) => [p, i] as const),
  ..."treinta cuarenta cincuenta sesenta setenta ochenta noventa".split(" ").map((p, i) => [p, (i + 3) * 10] as const),
  ..."ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos".split(" ").map((p, i) => [p, (i + 1) * 100] as const),
  ["uno", 1], ["una", 1], ["veintiuno", 21], ["veintiuna", 21], ["cien", 100],
]);
const UNIDAD = /^(por ciento|segundos?|minutos?|horas?|dias?|semanas?|mes(es)?|anos?|veces|clientes|personas|familias|soles|pesos|dolares|euros|bolivianos|kilos?|gramos|litros?|mililitros|metros?|centimetros|cuotas|unidades|estrellas)\b/;
/** "Día 7" o "paso 2" ordenan el relato; no afirman una cantidad. */
const ETIQUETA = /(?:^|[^\p{L}])(?:dia|paso)\s+$/u;

interface Cifra { texto: string; valores: number[] }

/** Cifras en dígitos y en letras. Las cantidades pequeñas en letras solo cuentan si llevan unidad ("tres minutos"). */
export function cifras(original: string): Cifra[] {
  const texto = plano(original);
  const salida: Cifra[] = [];
  for (const { 0: t, index } of texto.matchAll(/\d+(?:[.,]\d+)*/g)) {
    if (ETIQUETA.test(texto.slice(0, index))) continue;
    const junto = Number(t.replace(/[.,]/g, ""));
    const m = /^(.*)[.,](\d+)$/.exec(t);
    const decimal = m ? Number(`${m[1]!.replace(/[.,]/g, "")}.${m[2]}`) : junto;
    // "1.500" puede ser mil quinientos o uno y medio; con otra cantidad de decimales no hay duda.
    salida.push({ texto: t, valores: m && m[2]!.length !== 3 ? [decimal] : [...new Set([junto, decimal])] });
  }
  const p = [...texto.matchAll(/\p{L}+|[^\p{L}\s]/gu)];
  const en = (i: number) => p[i]?.[0] ?? "";
  for (let i = 0; i < p.length; ) {
    if (!NUMEROS.has(en(i)) && en(i) !== "mil") { i++; continue; }
    const inicio = i;
    let total = 0, grupo = 0;
    for (; i < p.length; i++) {
      const x = en(i), n = NUMEROS.get(x);
      if (x === "mil") { total += (grupo || 1) * 1000; grupo = 0; }
      else if (n !== undefined && (i === inicio || en(i - 1) === "y" || en(i - 1) === "mil" || (grupo >= 100 && n < 100))) grupo += n;
      else if (!(x === "y" && grupo % 100 >= 30 && (NUMEROS.get(en(i + 1)) ?? 10) < 10)) break;
    }
    const valor = total + grupo;
    const suelta = i - inicio === 1 && /^(mil|cien)$/.test(en(inicio));
    if (valor > 1 && !ETIQUETA.test(texto.slice(0, p[inicio]!.index)) && ((valor >= 10 && !suelta) || UNIDAD.test(`${en(i)} ${en(i + 1)}`)))
      salida.push({ texto: p.slice(inicio, i).map((m) => m[0]).join(" "), valores: [valor] });
  }
  return salida;
}

/** Valores de una fuente; "59.90" también autoriza decir "cincuenta y nueve con noventa". */
const valoresDe = (fuente: string) => new Set([
  ...cifras(fuente).flatMap((c) => c.valores),
  ...[...fuente.matchAll(/\d+/g)].map(([n]) => Number(n)),
]);

const hechosDe = (b: Brief) => [
  b.marca, b.queVende, b.publico, b.dolor, b.oferta, b.comoFunciona, ...b.beneficios, b.indicaciones, b.mostrarPrecio ? b.precio : "",
].join("\n");

const ORDEN = /^(por favor )?(no|nunca|evitar|evita|prohibido|sin)\s+((se\s+)?(puede\s+|debe\s+)?(decir|digas|usar|uses|mencionar|menciones|nombrar|nombres|hablar|hables|prometer|prometas|mostrar|muestres|poner|pongas|incluir|incluyas)(\s+(de|sobre|que))?\s+)?((la|las)\s+palabras?\s+)?/;
const ARTICULO = /^(el|la|los|las|un|una|unos|unas|palabras?)\s+/;

/** Palabras o frases cortas que se pueden buscar tal cual; las reglas largas quedan solo para la IA. */
export function terminosProhibidos(prohibido: string): string[] {
  return [...new Set(plano(prohibido).split(/[,;.\n"«»“”:()]|\s(?:ni|o)\s/)
    .map((t) => t.trim().replace(ORDEN, "").replace(ARTICULO, "").trim())
    .filter((t) => t.length >= 3 && t.split(/\s+/).length <= 4 && !/^(evitar|decir|usar|mencionar|nunca)$/.test(t)))];
}

const contiene = (texto: string, termino: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${termino.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(e?s)?(?![\\p{L}\\p{N}])`, "u").test(plano(texto));

/** Cifras sin respaldo y palabras prohibidas en un texto que verá el público. */
export function revisarTexto(lugar: string, texto: string, brief: Brief, fuentes: string[] = []): string[] {
  const conocidas = valoresDe([hechosDe(brief), ...fuentes].join("\n"));
  const precio = brief.mostrarPrecio ? new Set<number>() : valoresDe(brief.precio);
  return [
    ...cifras(texto).filter((c) => !c.valores.some((v) => conocidas.has(v))).map((c) => (c.valores.some((v) => precio.has(v))
      ? `${lugar}: dice el precio («${c.texto}») y pediste no mostrarlo.`
      : `${lugar}: la cifra «${c.texto}» no está en la ficha.`)),
    ...terminosProhibidos(brief.prohibido).filter((t) => contiene(texto, t)).map((t) => `${lugar}: usa «${t}», que está en lo prohibido.`),
  ];
}

export interface OpcionesRevision {
  segundosPorEscena?: number;
  /** Textos que también autorizan cifras: ángulo, nota, guion propio. */
  fuentes?: string[];
}

export function avisosDeGuion(g: Guion, brief: Brief, { segundosPorEscena = SEGUNDOS_POR_ESCENA, fuentes }: OpcionesRevision = {}): string[] {
  const cabe = (lugar: string, voz: string, segundos: number) => {
    const n = palabras(voz).length;
    return n > tope(segundos) ? [`${lugar}: tiene ${n} palabras y en ${segundos} s caben unas ${presupuesto(segundos)}; durará más.`] : [];
  };
  const { cierre: c, copy } = g;
  return [...new Set([
    ...g.escenas.flatMap((e) => [
      ...cabe(`Escena ${e.numero}`, e.voz, segundosPorEscena),
      ...revisarTexto(`Escena ${e.numero}`, e.voz, brief, fuentes),
    ]),
    ...cabe("Cierre", c.voz, SEGUNDOS_CIERRE),
    ...revisarTexto("Cierre", [c.titular, c.oferta, c.detalle, c.llamado, c.voz].join("\n"), brief, fuentes),
    ...revisarTexto("Texto del anuncio", [copy.titulo, copy.textoPrincipal, copy.mensajePrecargado].join("\n"), brief, fuentes),
  ])];
}
