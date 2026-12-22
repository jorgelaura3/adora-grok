// Reparte textos y momentos del relato entre las escenas, sin IA.
import type { Tematica } from "../../shared/catalog.ts";
import type { Escena } from "../../shared/schemas.ts";

export const palabras = (t: string) => t.split(/\s+/).filter((p) => /[\p{L}\p{N}]/u.test(p));
export const normalizar = (t: string) => t.replace(/\s+/g, " ").trim();
const largo = (t: string) => t.split(/\s+/).length;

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

const ABREVIATURA = /(?:^|\s)(?:S\/|Sr|Sra|Dr|Dra|Ud|Uds|aprox|Av)\.$/i;

function frases(texto: string): string[] {
  const salida: string[] = [];
  for (const trozo of texto.split(/\n+|(?<=[.!?…]["»”')]*)\s+/)) {
    const previa = salida.at(-1);
    if (previa && ABREVIATURA.test(previa)) salida[salida.length - 1] = `${previa} ${normalizar(trozo)}`;
    else if (trozo.trim()) salida.push(normalizar(trozo));
  }
  return salida;
}

/** Corta en dos por la coma más cercana al centro o, si no hay, por la palabra del medio. */
function partir(texto: string): [string, string] {
  const p = texto.split(" ");
  const cortes = p.map((_, i) => i).slice(1);
  const comas = cortes.filter((i) => /[,;:]$/.test(p[i - 1]!));
  const lejos = (i: number) => Math.abs(i - p.length / 2);
  const corte = (comas.length ? comas : cortes).reduce((a, b) => (lejos(b) < lejos(a) ? b : a));
  return [p.slice(0, corte).join(" "), p.slice(corte).join(" ")];
}

/** Junta frases seguidas en `n` grupos con una cantidad de palabras parecida. Requiere al menos `n` palabras. */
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

const MAX_ESCENAS = 15;

/**
 * Divide un guion propio sin tocar sus palabras. Una línea en blanco siempre corta escena:
 * si hay menos párrafos que `clips` se subdividen, y si hay más se respetan (hasta 15).
 */
export function dividirTexto(texto: string, clips: number): string[] {
  const parrafos = texto.trim().split(/\r?\n[^\S\n]*\n\s*/);
  if (parrafos.length > MAX_ESCENAS) return agrupar(parrafos.join("\n"), MAX_ESCENAS);
  const partes = parrafos.map((t) => ({ t, n: 1 }));
  for (let faltan = clips - partes.length; faltan > 0; faltan--) {
    const libres = partes.filter((p) => p.n < largo(p.t));
    if (!libres.length) break;
    libres.reduce((a, b) => (largo(b.t) / b.n > largo(a.t) / a.n ? b : a)).n++;
  }
  return partes.flatMap((p) => agrupar(p.t, p.n));
}
