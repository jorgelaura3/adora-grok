// Texto sobre imagen: medir, repartir en líneas y convertir SVG en PNG.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { renderAsync, Resvg } from "@resvg/resvg-js";

export type Peso = 500 | 800;
const font = {
  loadSystemFonts: false, defaultFontFamily: "Montserrat",
  fontFiles: ["500Medium", "800ExtraBold"].map((f) => join(import.meta.dirname, "fuentes", `Montserrat_${f}.ttf`)),
};

/** Lo que no está entre los signos que la tipografía dibuja: latín, comillas, rayas, monedas, fracciones, flechas y matemáticos comunes. */
const AJENOS = /[^\s\u0021-\u007e\u00a1-\u00ac\u00ae-\u017f\u2010\u2012-\u2015\u2018-\u201a\u201c-\u201e\u2022\u2026\u2030\u2032\u2033\u2044\u20a1\u20a3\u20a4\u20a6\u20a7\u20a9\u20ab-\u20ae\u20b1\u20b2\u20b4\u20b5\u20b8-\u20ba\u20bc-\u20bd\u20bf\u2116\u2122\u2153\u2154\u215b-\u215e\u2190-\u2193\u2212\u2248\u2260\u2264\u2265]/gu;

/** Cambia por su equivalente lo que la tipografía no sabe dibujar; lo que no tiene (emojis, sobre todo) se quita. */
export const limpiar = (texto: string) => texto.normalize("NFC")
  .replace(/\u2011/g, "-").replace(/[\u00ad\u200b-\u200d\u2060\ufeff]/g, "")
  .replace(AJENOS, (c) => (/\p{M}/u.test(c) ? "" : c.normalize("NFKC").replace(AJENOS, " ")))
  .replace(/\s+/g, " ").trim();

export const escapar = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export const texto = (t: string, x: number, y: number, tam: number, peso: Peso, attrs = "") =>
  `<text x="${x}" y="${y}" font-family="Montserrat" font-weight="${peso}" font-size="${tam}" ${attrs}>${escapar(t)}</text>`;

const svg = (ancho: number, alto: number, vista: string, cuerpo: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${alto}" viewBox="${vista}">${cuerpo}</svg>`;

export async function guardarPng(ruta: string, ancho: number, alto: number, vista: string, cuerpo: string) {
  const img = await renderAsync(svg(ancho, alto, vista, cuerpo), { font });
  await writeFile(ruta, img.asPng());
}

/** Los puntos de la imagen, en RGBA y sin comprimir: para enviar muchos cuadros a FFmpeg. */
export const dibujarPuntos = async (ancho: number, alto: number, vista: string, cuerpo: string): Promise<Uint8Array> =>
  (await renderAsync(svg(ancho, alto, vista, cuerpo), { font })).pixels;

const anchos = new Map<string, number>();
const tinta = (t: string, peso: Peso) =>
  new Resvg(svg(9999, 200, "0 0 9999 200", texto(t, 0, 100, 100, peso)), { font }).getBBox()?.width ?? 0;
/** Ancho que ocupa el texto a ese tamaño, con los márgenes propios de cada letra. */
export function medirTexto(t: string, tam: number, peso: Peso): number {
  const id = peso + t;
  let a = anchos.get(id);
  if (a === undefined) {
    a = tinta(`|${t}|`, peso) - tinta("||", peso);
    if (anchos.size > 5000) anchos.clear();
    anchos.set(id, a);
  }
  return (a * tam) / 100;
}
/** Espacio entre palabras, en proporción al tamaño. */
export const ESPACIO = 0.3;

export const MONEDA = /^[¿¡(“"]*(S\/\.?|[A-Z]{0,3}\$|Bs\.?|Q|Gs\.?|€|£|₡|₲|USD|MXN|COP|PEN|CLP|ARS|BOB|PYG|CRC|GTQ|EUR)$/;
/** Con `monedas`, «S/ 99» es una sola palabra: no se parte entre dos líneas. */
export function enPalabras(t: string, monedas = false): string[] {
  const r: string[] = [];
  for (const p of limpiar(t).split(" ").filter(Boolean)) {
    if (monedas && r.length && MONEDA.test(r.at(-1)!) && /^\d/.test(p)) r.push(`${r.pop()} ${p}`); else r.push(p);
  }
  return r;
}

export interface Caja { ancho: number; alto: number; max: number; min: number; peso: Peso; interlinea?: number; /** Ver `enPalabras`. */ monedas?: boolean }
export interface TextoAjustado { lineas: string[]; tam: number; paso: number; alto: number; ancho: number }

function repartir(palabras: string[], tam: number, c: Caja, partir: boolean): string[] | null {
  const lineas: string[] = [];
  let actual = "", usado = 0;
  const cola = [...palabras];
  while (cola.length) {
    let p = cola.shift()!;
    let a = medirTexto(p, tam, c.peso);
    if (a > c.ancho) {
      if (!partir) return null;
      let n = p.length - 1;
      while (n > 1 && medirTexto(p.slice(0, n), tam, c.peso) > c.ancho) n--;
      cola.unshift(p.slice(n));
      p = p.slice(0, n);
      a = medirTexto(p, tam, c.peso);
    }
    if (actual && usado + ESPACIO * tam + a > c.ancho) { lineas.push(actual); actual = p; usado = a; }
    else { usado += a + (actual ? ESPACIO * tam : 0); actual = actual ? `${actual} ${p}` : p; }
  }
  return actual ? [...lineas, actual] : lineas;
}

/** El mayor tamaño con el que el texto cabe en la caja; si ni el mínimo alcanza, lo corta con «…». */
export function ajustar(t: string, c: Caja): TextoAjustado {
  const palabras = enPalabras(t, c.monedas);
  const inter = c.interlinea ?? 1.18;
  const hacer = (lineas: string[], tam: number): TextoAjustado => ({
    lineas, tam, paso: tam * inter, alto: lineas.length * tam * inter,
    ancho: Math.max(0, ...lineas.map((l) => medirTexto(l, tam, c.peso))),
  });
  if (!palabras.length) return hacer([], c.max);
  for (let tam = c.max; tam > c.min; tam -= 2) {
    const l = repartir(palabras, tam, c, false);
    if (!l || l.length * tam * inter > c.alto) continue;
    // Se estrecha la caja mientras no haga falta otra línea: evita una última línea con una palabra suelta.
    let mejor = l;
    for (let ancho = c.ancho * 0.95; ancho > c.ancho * 0.5; ancho -= c.ancho * 0.05) {
      const otra = repartir(palabras, tam, { ...c, ancho }, false);
      if (!otra || otra.length > l.length) break;
      mejor = otra;
    }
    return hacer(mejor, tam);
  }
  const l = repartir(palabras, c.min, c, true)!;
  const caben = Math.max(1, Math.floor(c.alto / (c.min * inter)));
  if (l.length > caben) {
    l.length = caben;
    let ultima = l[caben - 1]!;
    while (ultima && medirTexto(`${ultima}…`, c.min, c.peso) > c.ancho) ultima = ultima.slice(0, -1);
    l[caben - 1] = `${ultima.trimEnd()}…`;
  }
  return hacer(l, c.min);
}
