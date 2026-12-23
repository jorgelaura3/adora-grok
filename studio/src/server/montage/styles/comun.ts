// Piezas que comparten los estilos: ritmo de las entradas, cajas y movimiento de la imagen.
import { medirTexto, texto, type Peso } from "../dibujo.ts";
import type { BloqueColocado, PalabraColocada } from "./base.ts";

export const suave = (x: number) => 1 - (1 - x) ** 3;
/** Se pasa un poco y vuelve. */
export const rebote = (x: number) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;
/** Azar repetible entre -1 y 1. */
export const azar = (semilla: number) => { const x = Math.sin(semilla * 127.1 + 11.7) * 43758.5453; return 2 * (x - Math.floor(x)) - 1; };
export const n = (x: number) => String(Math.round(x * 100) / 100);

export const grupo = (cuerpo: string, transform: string, o = 1) =>
  (o <= 0.01 ? "" : `<g transform="${transform}"${o < 1 ? ` opacity="${o.toFixed(2)}"` : ""}>${cuerpo}</g>`);
/** Agranda alrededor de un punto. */
export const alrededor = (x: number, y: number, s: number, giro = 0) =>
  `translate(${n(x)} ${n(y)}) rotate(${n(giro)}) scale(${Math.max(0.01, s).toFixed(4)}) translate(${n(-x)} ${n(-y)})`;

export const letra = (p: PalabraColocada, tam: number, peso: Peso, attrs: string) => texto(p.texto, p.x, p.y, p.tam ?? tam, peso, attrs);

export interface Caja { x: number; y: number; ancho: number; alto: number }
/** Lo que ocupan unas palabras de la misma fila. */
export function cajaDe(palabras: PalabraColocada[], tam: number, aireX = 0, aireY = 0): Caja {
  const t = palabras[0]!.tam ?? tam, x = palabras[0]!.x, u = palabras.at(-1)!;
  return { x: x - aireX * t, y: palabras[0]!.y - (0.78 + aireY) * t, ancho: u.x + u.ancho - x + 2 * aireX * t, alto: (1.02 + 2 * aireY) * t };
}
/** Palabras por fila, cada una con su lugar en el bloque. */
export function filasDe({ palabras }: BloqueColocado) {
  const filas = new Map<number, { p: PalabraColocada; i: number }[]>();
  palabras.forEach((p, i) => { const f = p.fila ?? p.y; filas.set(f, [...(filas.get(f) ?? []), { p, i }]); });
  return [...filas.values()];
}

/** Cada letra suelta, con su propio giro y altura, para que parezca escrita a mano. */
export function letrasSueltas(p: PalabraColocada, tam: number, peso: Peso, attrs: string): string {
  const t = p.tam ?? tam, letras = [...p.texto];
  const anchos = letras.map((l) => (l === " " ? 0.3 * t : medirTexto(l, t, peso)));
  const ajuste = p.ancho / anchos.reduce((a, b) => a + b, 0);
  let x = p.x;
  return letras.map((l, i) => {
    const s = i * 7.3 + l.codePointAt(0)!, a = anchos[i]! * ajuste, cx = x + a / 2;
    x += a;
    return l === " " ? "" : `<g transform="translate(${n(cx)} ${n(p.y + azar(s) * t * 0.035)}) rotate(${n(azar(s + 3) * 5)})">${texto(l, 0, 0, t, peso, `text-anchor="middle" ${attrs}`)}</g>`;
  }).join("");
}

/** Acerca la imagen: `margen` es la fracción que se recorta por lado y `dx` cuánto se corre. Las comas van escapadas y `on` es el cuadro. */
export function encuadre(margen: string, dx = "0"): string {
  const m = `(${margen})`, d = `(${dx})`;
  return `perspective=x0=W*(${m}+${d}):y0=H*${m}:x1=W*(1-${m}+${d}):y1=H*${m}:x2=W*(${m}+${d}):y2=H*(1-${m}):x3=W*(1-${m}+${d}):y3=H*(1-${m}):interpolation=linear:eval=frame`;
}
