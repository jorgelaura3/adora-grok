// Reparte la canción entre las escenas y la tarjeta final, sin huecos ni solapes.
import type { Palabra } from "../../shared/schemas.ts";
import type { Cantada } from "./letra.ts";

/** Un clip más largo se quedaría congelado al final. */
export const ESCENA = { min: 1.5, max: 10 };
export const TARJETA = { min: 3, max: 8 };
/** El corte cae un poco antes de que empiece el verso. */
const ANTES = 0.3;
/** El montaje descarta tiempos con palabras más largas. */
const PALABRA_MAX = 2.8;

export interface Tramo { seconds: number; /** Cuentan desde el inicio del tramo. */ words: Palabra[] }
export interface Reparto { tramos: Tramo[]; /** Duración del video. Puede pasar un poco de la canción, para leer la tarjeta. */ total: number; finVoz: number }

const ms = (n: number) => Math.round(n * 1000) / 1000;

/** `fin` es hasta dónde suena la canción y `n` cuántas secciones tiene, contando la tarjeta. */
export function repartir(palabras: Cantada[], n: number, fin: number): Reparto {
  const escenas = n - 1;
  const finVoz = Math.max(0, ...palabras.map((p) => p.end));
  const primera = (s: number) => palabras.findIndex((p) => p.seccion === s && !p.repetida);
  const corteAntesDe = (i: number) => {
    const p = palabras[i]!, previa = palabras[i - 1]?.end ?? 0;
    return Math.max(p.start - ANTES, Math.min(p.start, (previa + p.start) / 2));
  };
  const enTarjeta = primera(escenas);
  // Si la tarjeta no se canta, espera a que acabe el último verso para no taparlo.
  const tarjeta = enTarjeta >= 0 ? corteAntesDe(enTarjeta) : finVoz + 0.2;
  const total = Math.max(fin, tarjeta + TARJETA.min, finVoz + 0.3);

  const ideales = [0];
  for (let s = 1; s < escenas; s++) { const i = primera(s); ideales.push(i > 0 ? corteAntesDe(i) : NaN); }
  ideales.push(tarjeta);
  // Una escena sin letra reparte el tiempo con sus vecinas.
  for (let i = 1; i < ideales.length; i++) if (Number.isNaN(ideales[i])) {
    let j = i;
    while (Number.isNaN(ideales[j])) j++;
    ideales[i] = ideales[i - 1]! + (ideales[j]! - ideales[i - 1]!) / (j - i + 1);
  }

  const cortes = [0];
  for (let i = 1; i <= escenas; i++) {
    const quedan = escenas - i;
    const min = Math.max(cortes[i - 1]! + ESCENA.min, total - TARJETA.max - quedan * ESCENA.max);
    const max = Math.min(cortes[i - 1]! + ESCENA.max, total - TARJETA.min - quedan * ESCENA.min);
    cortes.push(ms(Math.max(min, Math.min(max, ideales[i]!))));
  }
  cortes.push(ms(total));

  // Cada palabra va en la escena que se ve cuando suena, aunque el corte se haya movido.
  const tramos = cortes.slice(1).map((hasta, k): Tramo => {
    const desde = cortes[k]!, dura = ms(hasta - desde);
    const suyas = palabras.filter((p) => p.start >= desde && p.start < hasta);
    return {
      seconds: dura,
      words: suyas.map((p, i) => {
        const start = ms(p.start - desde), tope = Math.min(dura, start + PALABRA_MAX, suyas[i + 1] ? suyas[i + 1]!.start - desde : Infinity);
        return { text: p.text, start, end: ms(Math.max(start, Math.min(Math.max(p.end - desde, start + 0.06), tope))) };
      }),
    };
  });
  return { tramos, total: ms(total), finVoz };
}
