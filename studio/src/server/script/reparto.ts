// Reparte textos y momentos del relato entre las escenas, sin IA.
import type { Tematica } from "../../shared/catalog.ts";
import type { Escena } from "../../shared/schemas.ts";
import { EMOJI } from "./limpieza.ts";

export const palabras = (t: string) => t.split(/\s+/).filter((p) => /[\p{L}\p{N}]/u.test(p));
export const normalizar = (t: string) => t.replace(/\s+/g, " ").trim();

const MONEDA = /^(?:S\/\.?|(?:US|R|MX)?\$|Bs\.?|€)$/i;
/** Unidades que no se separan: "S/ 99" es una, y un signo suelto va con su vecino. */
function piezas(texto: string): string[] {
  const salida: string[] = [];
  let unir = false;
  for (const p of texto.split(/\s+/).filter(Boolean)) {
    const signo = !/[\p{L}\p{N}]/u.test(p);
    if (salida.length && (unir || (signo && !MONEDA.test(p) && !/^[¿¡«“"(]+$/.test(p)))) salida[salida.length - 1] += ` ${p}`;
    else salida.push(p);
    unir = MONEDA.test(p) || (signo && salida.at(-1) === p);
  }
  return salida;
}
const largo = (t: string) => piezas(t).length;

export interface Momento { numero: number; objetivos: Escena["objetivo"][]; instruccion: string }

/** Para temáticas sin hilo propio. */
const RELATO_GENERAL: Tematica["estructura"] = [
  { objetivo: "gancho", instruccion: "Algo que detiene a la persona correcta." },
  { objetivo: "problema", instruccion: "El problema en una situación concreta." },
  { objetivo: "producto", instruccion: "El producto en uso." },
  { objetivo: "resultado", instruccion: "La situación ya resuelta." },
  { objetivo: "oferta", instruccion: "La oferta con el producto a la vista." },
];

/** Estira o junta los momentos hasta tener uno por escena, sin perder ninguno. */
export function repartirMomentos(estructura: Tematica["estructura"], escenas: number): Momento[] {
  const e = estructura.length ? estructura : RELATO_GENERAL;
  return Array.from({ length: escenas }, (_, i) => {
    const desde = Math.floor((i * e.length) / escenas);
    const partes = e.slice(desde, Math.max(desde + 1, Math.floor(((i + 1) * e.length) / escenas)));
    return { numero: i + 1, objetivos: [...new Set(partes.map((p) => p.objetivo))], instruccion: partes.map((p) => p.instruccion).join(" ") };
  });
}

const ABREVIATURA = /(?:^|\s)(?:S\/|Sr|Sra|Dr|Dra|Ud|Uds|aprox|Av|Bs)\.$/i;

function frases(texto: string): string[] {
  const salida: string[] = [];
  for (const trozo of texto.split(/\n+|(?<=[.!?…]["»”')]*)\s+/)) {
    const previa = salida.at(-1);
    if (previa && trozo.trim() && (ABREVIATURA.test(previa) || !/[\p{L}\p{N}]/u.test(trozo))) salida[salida.length - 1] = `${previa} ${normalizar(trozo)}`;
    else if (trozo.trim()) salida.push(normalizar(trozo));
  }
  return salida;
}

/** Corta en dos por la coma más cercana al centro o, si no hay, por la palabra del medio. */
function partir(texto: string): [string, string] {
  const p = piezas(texto);
  const cortes = p.map((_, i) => i).slice(1);
  const comas = cortes.filter((i) => /[,;:]$/.test(p[i - 1]!));
  const lejos = (i: number) => Math.abs(i - p.length / 2);
  const corte = (comas.length ? comas : cortes).reduce((a, b) => (lejos(b) < lejos(a) ? b : a));
  return [p.slice(0, corte).join(" "), p.slice(corte).join(" ")];
}

/** Junta frases seguidas en `n` grupos con una cantidad de palabras parecida. Requiere al menos `n` piezas. */
function agrupar(texto: string, n: number): string[] {
  const u = frases(texto);
  while (u.length < n) {
    const i = u.reduce((a, t, j) => (largo(t) > largo(u[a]!) ? j : a), 0);
    u.splice(i, 1, ...partir(u[i]!));
  }
  const acumulado = [0];
  for (const t of u) acumulado.push(acumulado.at(-1)! + largo(t));
  // costo[k][i]: menor suma de cuadrados al dejar las primeras i frases en k grupos.
  const costo = Array.from({ length: n + 1 }, () => Array<number>(u.length + 1).fill(Infinity));
  const corte = Array.from({ length: n + 1 }, () => Array<number>(u.length + 1).fill(0));
  costo[0]![0] = 0;
  for (let k = 1; k <= n; k++)
    for (let i = k; i <= u.length; i++)
      for (let j = k - 1; j < i; j++) {
        const c = costo[k - 1]![j]! + (acumulado[i]! - acumulado[j]!) ** 2;
        if (c < costo[k]![i]!) { costo[k]![i] = c; corte[k]![i] = j; }
      }
  const grupos: string[] = [];
  for (let k = n, i = u.length; k > 0; k--) {
    const j = corte[k]![i]!;
    grupos.unshift(u.slice(j, i).join(" "));
    i = j;
  }
  return grupos;
}

/** Hasta cuántos párrafos se respetan como escenas cuando no se pidieron más. */
const MAX_PARRAFOS = 15;

const NUM = "(?:\\d{1,2}|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)";
const TITULO = `(?:(?:escena|toma|plano|clip|parte)\\s*(?:n[º°.]\\s*)?${NUM}|cta|hook|gancho|llamado(?: a la acci[oó]n)?|narradora?|narrador|voz(?: en off)?|locutora?)`;
/** Palabras que también pueden ser parte de la venta ("Oferta: dos por uno"). */
const AMBIGUO = "(?:intro(?:ducci[oó]n)?|problema|soluci[oó]n|producto|beneficios?|resultados?|oferta|cierre|guion|gui[oó]n)";
const NOTA = "(?:\\s*[([][^)\\]]*[)\\]])?";
const SOLA = new RegExp(`^(?:${TITULO}|${AMBIGUO})${NOTA}\\s*[:.–—-]*$`, "iu");
const DELANTE = (que: string) => new RegExp(`^${que}${NOTA}(?:\\s*:\\s*|\\s*[.)–—-]+\\s+|\\s+(?=[¿¡«"“]))`, "iu");
const CON_TITULO = DELANTE(TITULO), CON_AMBIGUO = DELANTE(AMBIGUO);
const NUMERADA = /^(\d{1,2})\s*(?:[.)]\s*-?|-)(?:\s+|$)/;

/** Párrafos que se pronuncian: sin separadores, numeración, emojis ni títulos como "Escena 1:" o "CTA". */
export function parrafosHablados(texto: string): string[] {
  const lineas = texto.replace(EMOJI, "").replace(/([.!?…]["»”')]*)[^\S\n]+(?=\d{1,2}[.)]\s+[\p{Lu}¿¡])/gu, "$1\n").split(/\r?\n/)
    .map((l) => normalizar(l.replace(/\*\*|__/g, "").replace(/^\s*(?:#{1,6}|[-–—•*>])\s+/, "")));
  const conTitulo = lineas.filter((l) => SOLA.test(l) || CON_TITULO.test(l) || CON_AMBIGUO.test(l)).length;
  const parrafos: string[][] = [[]];
  const cortar = () => { if (parrafos.at(-1)!.length) parrafos.push([]); };
  let siguiente = 1;
  for (let l of lineas) {
    // Solo es numeración si va en orden desde 1; "50. " a mitad de un texto no lo es.
    const n = NUMERADA.exec(l);
    if (n && Number(n[1]) === siguiente) { siguiente++; l = l.slice(n[0].length); cortar(); }
    if (!/[\p{L}\p{N}]/u.test(l) || SOLA.test(l)) { cortar(); continue; }
    for (const re of conTitulo > 1 ? [CON_TITULO, CON_AMBIGUO, CON_TITULO] : [CON_TITULO, CON_TITULO])
      if (re.test(l)) { l = l.replace(re, ""); cortar(); }
    if (l) parrafos.at(-1)!.push(l);
  }
  return parrafos.filter((p) => p.length).map((p) => p.join("\n"));
}

/**
 * Divide un guion propio sin tocar sus palabras. Una línea en blanco o un título siempre cortan escena:
 * si hay menos párrafos que `clips` se subdividen, y si hay más se respetan (hasta 15 o `clips`, lo que sea mayor).
 */
export function dividirTexto(texto: string, clips: number): string[] {
  const parrafos = parrafosHablados(texto);
  const tope = Math.max(MAX_PARRAFOS, clips);
  if (parrafos.length > tope) return agrupar(parrafos.join("\n"), tope);
  const partes = parrafos.map((t) => ({ t, n: 1 }));
  for (let faltan = clips - partes.length; faltan > 0; faltan--) {
    const libres = partes.filter((p) => p.n < largo(p.t));
    if (!libres.length) break;
    libres.reduce((a, b) => (largo(b.t) / b.n > largo(a.t) / a.n ? b : a)).n++;
  }
  return partes.flatMap((p) => agrupar(p.t, p.n));
}
