// Compara lo que se cantó con la letra y dice cuándo suena cada palabra.
import type { Palabra } from "../../shared/schemas.ts";
import { emparejar } from "../audio/fidelidad.ts";
import type { Onda } from "../audio/sonido.ts";
import { alinear, estimarTiempos, letras, palabrasDe } from "../audio/texto.ts";
import type { Seccion } from "./pedido.ts";

/** Cantando se transcribe peor que hablando. */
const MARGEN = 0.34;
const COBERTURA_MINIMA = 0.6;
/** Palabras ajenas seguidas a partir de las que se añadió un verso. */
const VERSO_AJENO = 8;
const RITMO_IMPOSIBLE = 7;
const RELLENO = /^(?:(?:[aeou]+h*|h[aeiou]+|e+y|hey|ye+a*h*|la+|na+|pa+|ra+|m+h*|uo+h*|wo+w?h*|sha+|du+|tu)+)$/;

/** Una palabra que suena y a qué sección de la letra pertenece. */
export interface Cantada extends Palabra {
  seccion: number;
  /** true si es otra vuelta de un verso ya cantado. */
  repetida?: boolean;
}
export interface Comparacion {
  /** Parte de la letra que se reconoce en lo cantado, de 0 a 1. */
  similitud: number;
  /** Por qué no sirve, o null. */
  defecto: string | null;
  /** En orden; null si los tiempos del motor no son de fiar. */
  palabras: Cantada[] | null;
}

const cuentan = (p: string) => p.length > 2;

/** Una «palabra» del motor puede traer un verso entero: se reparte. */
const separar = (dichas: Palabra[]): Palabra[] => dichas.flatMap((w) => {
  const partes = String(w.text).split(/\s+/).filter(letras);
  return partes.length > 1 ? estimarTiempos(partes.join(" "), w.start, w.end) : partes.map((text) => ({ text, start: w.start, end: w.end }));
});

/** Tiempos posibles: en orden, dentro del audio, a un ritmo humano y donde de verdad suena algo. */
function fiables(ws: Palabra[], { duracion, habla, silencios }: Onda): boolean {
  if (!habla || ws.some((w, i) => !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.end < w.start || w.start < (i ? ws[i - 1]!.start : 0))) return false;
  const inicio = ws[0]!.start, fin = ws.at(-1)!.end;
  if (fin > duracion + 0.5 || ws.length / Math.max(0.1, fin - inicio) > RITMO_IMPOSIBLE) return false;
  const callada = (w: Palabra) => {
    const m = (w.start + w.end) / 2;
    return m < habla.inicio - 0.3 || m > habla.fin + 0.3 || silencios.some((s) => s.inicio + 0.1 < m && m < s.fin - 0.1);
  };
  return ws.filter(callada).length <= ws.length * 0.2;
}

export function comparar(secciones: Seccion[], dichas: Palabra[], onda: Onda): Comparacion {
  const letra = secciones.flatMap((s, seccion) => palabrasDe(s.texto).map((text) => ({ text, seccion })));
  const cantado = separar(dichas);
  const e = letra.map((p) => letras(p.text)), d = cantado.map((w) => letras(w.text));
  const conTiempos = fiables(cantado, onda);

  // Un motor puede entregar sílabas o unir palabras: si las letras son las mismas, no hay nada que discutir.
  if (e.join("") === d.join("")) {
    const exactas = conTiempos ? alinear(letra.map((p) => p.text).join(" "), cantado, { inicio: cantado[0]!.start, fin: cantado.at(-1)!.end }) : null;
    return { similitud: 1, defecto: null, palabras: exactas && exactas.map((w, i) => ({ ...w, seccion: letra[i]!.seccion })) };
  }

  const pares = emparejar(e, d, MARGEN);
  const palabras: Cantada[] = [];
  const hechas = new Set<number>();
  const poner = (i: number, { start, end }: { start: number; end: number }, repetida?: boolean) => {
    palabras.push({ text: letra[i]!.text, start, end, seccion: letra[i]!.seccion, ...(repetida && { repetida }) });
  };
  let ajenas = 0, versoAjeno = 0;
  const bordes: [number, number][] = [[-1, -1], ...pares, [e.length, d.length]];
  for (let k = 1; k < bordes.length; k++) {
    const [i0, j0] = bordes[k - 1]!, [i1, j1] = bordes[k]!;
    const faltan = letra.slice(i0 + 1, i1), sobran = cantado.slice(j0 + 1, j1);
    const vuelta = sobran.length > 1 ? emparejar(e, d.slice(j0 + 1, j1), MARGEN) : [];
    if (vuelta.length > 1 && vuelta.length >= sobran.length * 0.6) {
      // Repitió el coro: los subtítulos también.
      for (const [i, j] of vuelta) poner(i, sobran[j]!, true);
    } else {
      const extra = d.slice(j0 + 1, j1).filter((p) => !RELLENO.test(p)).length - faltan.length;
      if (extra > 0) { ajenas += extra; versoAjeno = Math.max(versoAjeno, extra); }
      // Palabras mal oídas: vale la letra en el lugar donde sonaron. Si no sonó nada ahí, no se cantaron.
      if (faltan.length && sobran.length && faltan.length <= sobran.length * 3)
        estimarTiempos(faltan.map((p) => p.text).join(" "), sobran[0]!.start, sobran.at(-1)!.end).forEach((w, n) => poner(i0 + 1 + n, w));
    }
    if (i1 < e.length) { hechas.add(i1); poner(i1, cantado[j1]!); }
  }

  const parte = (indices: number[]) => {
    const utiles = indices.filter((i) => cuentan(e[i]!));
    const base = utiles.length ? utiles : indices;
    return base.length ? base.filter((i) => hechas.has(i)).length / base.length : 1;
  };
  const similitud = parte(e.map((_, i) => i));
  const perdida = secciones.findIndex((_, s) => {
    const suyas = letra.flatMap((p, i) => (p.seccion === s ? [i] : []));
    return suyas.length > 3 && parte(suyas) < 0.2;
  });
  const defecto = similitud < COBERTURA_MINIMA ? `solo coincide un ${Math.round(similitud * 100)} % de la letra`
    : perdida >= 0 ? `falta el verso «${secciones[perdida]!.texto}»`
      : versoAjeno >= VERSO_AJENO || ajenas > d.length * 0.35 ? "agrega versos que no están en la letra" : null;
  return { similitud, defecto, palabras: conTiempos ? palabras : null };
}
