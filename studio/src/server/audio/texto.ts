// Palabras de un texto y cuánto tarda en decirse cada una.
import type { Palabra } from "../../shared/schemas.ts";

const plano = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** Solo letras y números, para comparar lo escrito con lo que dice el motor. */
export const letras = (s: string) => plano(s).replace(/[^\p{L}\p{N}]/gu, "");

/** Separa por espacios. Un signo suelto se une a la palabra vecina, así nada del texto se pierde. */
export function palabrasDe(texto: string): string[] {
  const salida: string[] = [];
  let pendiente = "";
  for (const t of texto.split(/\s+/).filter(Boolean)) {
    if (letras(t)) { salida.push(pendiente + t); pendiente = ""; }
    else if (!salida.length || /^[¿¡"“«([]+$/.test(t)) pendiente += `${t} `;
    else salida[salida.length - 1] += ` ${t}`;
  }
  if (pendiente && salida.length) salida[salida.length - 1] += ` ${pendiente.trim()}`;
  return salida;
}

/** Peso al hablar, en sílabas aproximadas. */
export function peso(palabra: string): number {
  if (/^\P{L}*\p{Lu}{2,4}\P{L}*$/u.test(palabra) && !/[AEIOUÁÉÍÓÚ]/.test(palabra)) return letras(palabra).length * 1.5; // sigla: se deletrea
  const p = plano(palabra);
  const silabas = (p.match(/[aeo]|[iuy]+(?![aeo])/g) ?? []).length - (p.match(/[aeo][iuy]+(?![aeo])/g) ?? []).length;
  const digitos = (p.match(/\d/g) ?? []).length;
  return Math.max(1, silabas + digitos * 2) + 0.4;
}
export const pausa = (palabra: string) =>
  /[.!?…]["”»)\]]*\s*$/.test(palabra) ? 2.5 : /[,;:—–]["”»)\]]*\s*$/.test(palabra) ? 1.2 : 0;

export const pesoTexto = (texto: string) =>
  palabrasDe(texto).reduce((n, p) => n + peso(p), 0);

const ms = (n: number) => Math.round(n * 1000) / 1000;

/** Reparte el tramo hablado entre las palabras: más a las largas y una pausa tras cada signo. */
export function estimarTiempos(texto: string, inicio: number, fin: number): Palabra[] {
  const lista = palabrasDe(texto);
  const pausas = lista.map((p, i) => (i < lista.length - 1 ? pausa(p) : 0));
  const pesos = lista.map(peso);
  const total = [...pesos, ...pausas].reduce((a, b) => a + b, 0);
  let t = 0;
  const en = (n: number) => inicio + ((fin - inicio) * n) / total;
  return lista.map((text, i) => {
    const start = ms(en(t));
    t += pesos[i]!;
    const end = ms(en(t));
    t += pausas[i]!;
    return { text, start, end };
  });
}

/**
 * Pasa los tiempos del motor a las palabras del texto, con su ortografía.
 * El motor puede partir o unir palabras de otra forma, por eso se compara letra a letra.
 * null si faltan tiempos, están desordenados o lo dicho no es el texto.
 */
export function alinear(texto: string, dichas: Palabra[] | undefined, habla: { inicio: number; fin: number }): Palabra[] | null {
  const lista = palabrasDe(texto);
  const utiles = (dichas ?? []).map((w) => ({ l: letras(w.text), start: w.start, end: w.end })).filter((w) => w.l);
  if (!lista.length || !utiles.length) return null;
  let antes = -Infinity;
  for (const w of utiles) {
    if (!Number.isFinite(w.start) || !Number.isFinite(w.end) || w.start < antes || w.end < w.start) return null;
    antes = w.start;
  }
  // Una palabra sin duración se alarga hasta la siguiente; si empiezan a la vez, `ajustar` las separa.
  utiles.forEach((w, i) => { if (w.end === w.start) w.end = Math.max(w.start, Math.min(w.start + 0.3, utiles[i + 1]?.start ?? habla.fin)); });
  // Unos tiempos inventados no suelen empezar ni acabar donde lo hace la voz.
  const margen = Math.max(0.4, (habla.fin - habla.inicio) * 0.05);
  if (Math.abs(utiles[0]!.start - habla.inicio) > margen || Math.abs(utiles.at(-1)!.end - habla.fin) > margen) return null;

  const escritas = lista.map(letras);
  if (escritas.join("") !== utiles.map((w) => w.l).join("")) {
    // «50» puede llegar como «cincuenta»: con las mismas palabras y casi todas iguales, vale la posición.
    const iguales = escritas.filter((l, i) => l === utiles[i]?.l).length;
    if (escritas.length !== utiles.length || iguales < escritas.length * 0.8) return null;
    return lista.map((text, i) => ({ text, start: utiles[i]!.start, end: utiles[i]!.end }));
  }
  let w = 0, usadas = 0;
  const momento = (letra: number, final: boolean) => {
    while (letra > usadas + utiles[w]!.l.length || (!final && letra === usadas + utiles[w]!.l.length)) usadas += utiles[w++]!.l.length;
    const u = utiles[w]!;
    return u.start + ((u.end - u.start) * (letra - usadas)) / u.l.length;
  };
  let n = 0;
  return lista.map((text, i) => {
    const start = momento(n, false);
    n += escritas[i]!.length;
    return { text, start, end: momento(n, true) };
  });
}

/** Mueve los tiempos al origen nuevo y garantiza que crezcan, sin solaparse y dentro del audio. */
export function ajustar(palabras: Palabra[], origen: number, duracion: number): Palabra[] {
  const minimo = Math.min(0.02, duracion / (palabras.length * 2));
  let suelo = 0;
  const ida = palabras.map(({ text, start, end }) => {
    const s = Math.max(start - origen, suelo);
    suelo = Math.max(end - origen, s + minimo);
    return { text, start: s, end: suelo };
  });
  let techo = duracion;
  for (const p of ida.toReversed()) {
    p.end = Math.min(p.end, techo);
    p.start = techo = Math.min(p.start, p.end - minimo);
  }
  return ida.map((p) => ({ text: p.text, start: Math.max(0, ms(p.start)), end: Math.min(ms(p.end), duracion) }));
}
