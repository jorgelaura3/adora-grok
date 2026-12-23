// Detecta y quita lo que pertenece al anuncio original: sus frases, su marca y su gente.
import type { Brief, Guion } from "../../shared/schemas.ts";
import { LIMITE_TEXTO, type Ajeno, type Analisis } from "./esquema.ts";
import { buscarNombre } from "./nombres.ts";
import { comun, deCortesia, deVenta, tokens, type Token } from "./palabras.ts";

export interface Copia {
  texto: string; desde: number; hasta: number;
  /** true si es sin duda del original: una frase larga con palabras propias, o su lema. */
  clara: boolean;
  /** true si trae entera una frase del original que no diría cualquier anuncio, aunque sea corta. */
  literal?: boolean;
  /** Palabras que no diría cualquier anuncio. */
  peso: number;
}
const LARGA = 7;

function iguales(a: Token[], i: number, b: Token[], j: number) {
  let n = 0;
  while (i + n < a.length && j + n < b.length && a[i + n]!.p === b[j + n]!.p) n++;
  return n;
}
const oraciones = (t: string) => t.split(/(?<=[.!?…])\s+|\n+/).map(tokens).filter((x) => x.length);

/** Marca las palabras que ya venían en los textos de la persona: son suyas aunque el otro anuncio también las diga. */
function propias(texto: Token[], suyos: string[]): boolean[] {
  const salida = texto.map(() => false);
  for (const s of suyos.flatMap(oraciones))
    texto.forEach((_, i) => s.forEach((_, j) => {
      const n = iguales(texto, i, s, j);
      if (n >= 3 || n === s.length) salida.fill(true, i, i + n);
    }));
  return salida;
}

/** Cuántas palabras se pueden cambiar en una frase sin que deje de ser la misma. */
const cambios = (n: number) => (n < 5 ? 0 : n < 8 ? 1 : 2);
/** Dónde aparece `frase` en `t` con pocos cambios, y qué palabras coinciden. */
function parecidas(t: Token[], frase: Token[]): { desde: number; hasta: number; iguales: number[] }[] {
  const n = frase.length, tope = cambios(n);
  // d[i][j]: cambios para que las primeras i palabras de la frase terminen en la palabra j del texto; puede empezar en cualquiera.
  const d = Array.from({ length: n + 1 }, (_, i) => Array<number>(t.length + 1).fill(i));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= t.length; j++)
    d[i]![j] = Math.min(d[i - 1]![j - 1]! + (frase[i - 1]!.p === t[j - 1]!.p ? 0 : 1), d[i - 1]![j]! + 1, d[i]![j - 1]! + 1);
  const salida = [];
  for (let fin = 1; fin <= t.length; fin++) {
    if (d[n]![fin]! > tope) continue;
    const coinciden: number[] = [];
    let i = n, j = fin;
    while (i > 0 && j > 0) {
      const igual = frase[i - 1]!.p === t[j - 1]!.p;
      if (d[i]![j] === d[i - 1]![j - 1]! + (igual ? 0 : 1)) { if (igual) coinciden.unshift(j - 1); i--; j--; }
      else if (d[i]![j] === d[i - 1]![j]! + 1) i--;
      else j--;
    }
    if (coinciden.length) salida.push({ desde: coinciden[0]!, hasta: coinciden.at(-1)! + 1, iguales: coinciden });
  }
  return salida;
}

/**
 * Tramos de `texto` que repiten lo que se oye o se lee en el anuncio, aunque cambien una o dos palabras, el trato o los signos.
 * Las frases de venta de siempre y lo que ya escribió la persona (`suyos`) no cuentan.
 */
export function repeticiones(texto: string, { frases, lemas = [] }: { frases: string[]; lemas?: string[] }, suyos: string[] = []): Copia[] {
  const t = tokens(texto);
  const suyas = propias(t, suyos);
  const peso = (indices: number[]) => new Set(indices.filter((i) => !suyas[i] && !comun(t[i]!.p)).map((i) => t[i]!.p)).size;
  const venta = (indices: number[]) => indices.filter((i) => deVenta(t[i]!.p)).length;
  const halladas: Copia[] = [], literales: { desde: number; hasta: number }[] = [];
  const anotar = (desde: number, hasta: number, p: number, clara: boolean) =>
    halladas.push({ desde: t[desde]!.desde, hasta: t[hasta - 1]!.hasta, texto: texto.slice(t[desde]!.desde, t[hasta - 1]!.hasta).replace(/\s+/g, " "), clara, peso: p });

  const esLema = new Set(lemas.flatMap(oraciones).map((o) => o.map((x) => x.p).join(" ")));
  const oidas = [...frases, ...lemas].flatMap(oraciones);
  for (const frase of oidas) {
    if (frase.length < 2) continue;
    const lema = esLema.has(frase.map((x) => x.p).join(" "));
    for (const m of parecidas(t, frase)) {
      const p = peso(m.iguales);
      const exacta = m.iguales.length === frase.length;
      const suya = peso(m.iguales.filter((i) => !deCortesia(t[i]!.p)));
      if (exacta && m.hasta - m.desde === frase.length && suya >= 2 && suya > venta(m.iguales)) literales.push({ desde: t[m.desde]!.desde, hasta: t[m.hasta - 1]!.hasta });
      // Un lema hecho solo de palabras corrientes puede ser una oferta mal clasificada: avisa, pero no impide.
      const minimo = !exacta ? 2 : lema && frase.length >= 3 && !m.iguales.every((i) => suyas[i]) ? 0
        // Con palabras de venta, una sola palabra propia no distingue: «Visita nuestra tienda del centro».
        : venta(m.iguales) ? 2 : 1;
      if (p >= minimo) anotar(m.desde, m.hasta, p, p > 0 && (lema || (frase.length >= LARGA && p >= 3 && p > venta(m.iguales))));
    }
  }
  // Un trozo de una frase, o el final de una y el principio de otra.
  const seguidas = oidas.flat();
  for (let i = 0; i < t.length; i++) for (let j = 0; j < seguidas.length; j++) {
    const n = iguales(t, i, seguidas, j);
    if (n < 5) continue;
    const tramo = Array.from({ length: n }, (_, k) => i + k), p = peso(tramo);
    if (p >= 3 || (n >= LARGA && p >= 2)) anotar(i, i + n, p, n >= LARGA && p >= 3 && p > venta(tramo));
  }
  const elegidas: Copia[] = [];
  for (const c of halladas.sort((a, b) => Number(b.clara) - Number(a.clara) || b.peso - a.peso || (b.hasta - b.desde) - (a.hasta - a.desde)))
    if (!elegidas.some((e) => c.desde < e.hasta && e.desde < c.hasta)) elegidas.push(c);
  return elegidas.map((c) => ({ ...c, ...(literales.some((l) => c.desde < l.hasta && l.desde < c.hasta) && { literal: true }) })).sort((a, b) => a.desde - b.desde);
}

const esNombre = (p: string) => /[\p{Lu}@]/u.test(p);
function sinNombres(texto: string, nombres: string[], reemplazo: string, propio = false) {
  return nombres.toSorted((a, b) => b.length - a.length)
    .reduce((t, n) => buscarNombre(t, n, { propio }).reverse().reduce((x, m) => x.slice(0, m.desde) + reemplazo + x.slice(m.hasta), t), texto);
}
/** El mismo texto sin nada del original. */
export function limpiarTexto(texto: string, ajeno: Ajeno): string {
  // En una descripción, una sola palabra en común no es una cita.
  const sinFrases = repeticiones(texto, ajeno).filter((c) => c.clara || c.peso >= 2).reverse().reduce((t, c) => t.slice(0, c.desde) + t.slice(c.hasta), texto);
  // "una mujer" descrita como persona no es un nombre propio.
  const limpio = sinNombres(sinNombres(sinFrases, ajeno.marcas, "la marca"), ajeno.personas.filter(esNombre), "la persona", true);
  return limpio.replace(/[«"“'‘]\s*[¿¡]?\s*[.,!?…]*\s*[»"”'’]/g, "").replace(/\s+([.,;:!?])/g, "$1").replace(/\s+/g, " ").trim();
}
export function limpiarAnalisis(a: Analisis, ajeno: Ajeno): Analisis {
  const t = (x: string) => limpiarTexto(x, ajeno).slice(0, LIMITE_TEXTO);
  return {
    ...a, formato: t(a.formato), gancho: t(a.gancho), ritmo: t(a.ritmo), tono: t(a.tono), estiloVisual: t(a.estiloVisual),
    escenas: a.escenas.map((e) => ({ ...e, encuadre: t(e.encuadre), movimiento: t(e.movimiento), queSeVe: t(e.queSeVe) })),
  };
}

export interface Parecido { /** Impiden usar el guion. */ graves: string[]; /** Conviene cambiarlo, pero puede ser casualidad. */ dudas: string[]; /** Las `dudas` que repiten una frase entera. */ literales?: string[] }
/** Lo que un guion nuevo comparte con el original. `suyos`: otros textos de la persona, como su gancho o sus indicaciones. */
export function compararGuion(g: Guion, ajeno: Ajeno, brief: Brief, suyos: string[] = []): Parecido {
  const { cierre: c, copy } = g;
  const deLaPersona = [...Object.values(brief).flat().filter((v) => typeof v === "string"), ...suyos].filter(Boolean);
  const dichos: [string, string][] = [
    ...g.escenas.map((e): [string, string] => [`Escena ${e.numero}`, e.voz]),
    ["Cierre", [c.titular, c.oferta, c.detalle, c.voz].join("\n")], ["Texto del anuncio", [g.titulo, copy.titulo, copy.textoPrincipal, copy.mensajePrecargado].join("\n")],
  ];
  const todo: [string, string][] = [...dichos, ...g.escenas.map((e): [string, string] => [`Imagen ${e.numero}`, e.queSeVe])];
  const graves: string[] = [], dudas: string[] = [], literales: string[] = [];
  const buscar = (lugar: string, t: string) => repeticiones(t, ajeno, deLaPersona).map((r) => {
    const aviso = `${lugar}: repite «${r.texto}», del anuncio de referencia. Dilo de otra forma.`;
    (r.clara ? graves : dudas).push(aviso);
    if (r.literal && !r.clara) literales.push(aviso);
  }).length;
  // Una frase ajena repartida entre dos escenas también es una copia.
  if (!todo.map(([lugar, t]) => buscar(lugar, t)).slice(0, g.escenas.length).some(Boolean)) buscar("Escenas seguidas", g.escenas.map((e) => e.voz).join("\n"));

  // «No menciones a X» no es permiso para nombrarla.
  const suyo = deLaPersona.filter((s) => s !== brief.prohibido).flatMap((s) => s.split(/(?<=[.!?…;])\s+|\n+/)).filter((s) => !/\b(?:no|nunca|sin|evita\w*)\b/i.test(s)).join("\n");
  const nombrar = (nombres: string[], destino: string[], propio = false) => {
    for (const n of nombres.filter((x) => !buscarNombre(suyo, x, { propio }).length)) for (const [lugar, t] of todo)
      if (buscarNombre(t, n, { alInicio: propio, propio }).length) destino.push(`${lugar}: nombra a «${n}», del anuncio de referencia.`);
  };
  const personas = ajeno.personas.filter(esNombre);
  const completo = (p: string) => /\S\s+\S|@/.test(p);
  nombrar(ajeno.marcas, graves);
  nombrar(personas.filter(completo), graves);
  // Un nombre de pila suelto puede coincidir con el de un personaje nuevo.
  nombrar(personas.filter((p) => !completo(p)), dudas, true);
  return { graves: [...new Set(graves)], dudas: [...new Set(dudas)], ...(literales.length && { literales: [...new Set(literales)] }) };
}
