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
/** Hasta cuántas palabras seguidas sin transcribir se dan por cantadas. */
const SUELTAS = 3;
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
  const repartirEn = (indices: number[], start: number, end: number, repetida?: boolean) => {
    if (indices.length) estimarTiempos(indices.map((i) => letra[i]!.text).join(" "), start, end).forEach((w, n) => poner(indices[n]!, w, repetida));
  };
  const entre = (i0: number, i1: number) => Array.from({ length: i1 - i0 - 1 }, (_, n) => i0 + 1 + n);

  /** Otras vueltas de la letra entre `desde` y `hasta` (sin incluirlo). Devuelve los trozos cantados que no lo son. */
  function vueltas(desde: number, hasta: number): [number, number][] {
    if (desde >= hasta) return [];
    const suyos = emparejar(e, d.slice(desde, hasta), MARGEN).map(([i, j]): [number, number] => [i, j + desde]);
    const grupos: [number, number][][] = [];
    for (const p of suyos) {
      const u = grupos.at(-1)?.at(-1);
      if (u && p[0] - u[0] <= 3 && p[1] - u[1] <= 3) grupos.at(-1)!.push(p); else grupos.push([p]);
    }
    const mejor = grupos.sort((a, b) => b.length - a.length)[0];
    // Dos o tres palabras sueltas en común no hacen un coro, salvo que sea todo lo que queda.
    if (!mejor || mejor.length < 2 || (mejor.length < 4 && mejor.length < (hasta - desde) * 0.6)) return [[desde, hasta]];
    mejor.forEach(([i, j], n) => {
      const [ip, jp] = mejor[n - 1] ?? [i - 1, j - 1];
      const saltadas = entre(ip, i), { start, end } = cantado[j]!;
      // Sin nada mal oído en medio, comparten el tiempo de la palabra que sigue.
      const desde = j > jp + 1 || !saltadas.length ? start : start + (end - start) * Math.min(0.6, saltadas.length * 0.3);
      repartirEn(saltadas, cantado[jp + 1]!.start, j > jp + 1 ? cantado[j - 1]!.end : desde, true);
      poner(i, { start: desde, end }, true);
    });
    return [...vueltas(desde, mejor[0]![1]), ...vueltas(mejor.at(-1)![1] + 1, hasta)];
  }

  /** Palabras que el motor no transcribió: van pegadas a su vecina del mismo verso y le quitan un poco de tiempo si no hay hueco. */
  function intercalar(faltan: number[], previa: number, siguiente: number) {
    palabras.sort((a, b) => a.start - b.start);
    const antes = previa >= 0 ? cantado[previa]! : undefined, despues = cantado[siguiente];
    const seccionPrevia = palabras.at(-1)?.seccion;
    const deAntes = antes ? faltan.filter((i) => !despues || letra[i]!.seccion === seccionPrevia) : [];
    const deDespues = faltan.slice(deAntes.length);
    if (deAntes.length) {
      const tope = despues?.start ?? Math.max(antes!.end, onda.duracion), quiere = deAntes.length * 0.15;
      const inicio = Math.max((antes!.start + antes!.end) / 2, Math.min(antes!.end, tope - quiere));
      const p = palabras.at(-1);
      if (p && p.end > inicio) p.end = inicio;
      repartirEn(deAntes, inicio, Math.max(inicio + 0.02, Math.min(tope, inicio + quiere * 2)));
    }
    if (deDespues.length) {
      const suelo = Math.max(0, palabras.at(-1)?.end ?? 0);
      repartirEn(deDespues, Math.max(suelo, despues!.start - deDespues.length * 0.25), Math.max(suelo + 0.02, despues!.start));
    }
  }

  let ajenas = 0, versoAjeno = 0;
  const bordes: [number, number][] = [[-1, -1], ...pares, [e.length, d.length]];
  for (let k = 1; k < bordes.length; k++) {
    const [i0, j0] = bordes[k - 1]!, [i1, j1] = bordes[k]!;
    const faltan = entre(i0, i1), restos = vueltas(j0 + 1, j1);
    // Palabras mal oídas: vale la letra en el lugar donde sonaron.
    const malOidas = faltan.length ? restos.reduce<[number, number] | undefined>((a, b) => (a && a[1] - a[0] >= b[1] - b[0] ? a : b), undefined) : undefined;
    for (const r of restos) {
      const extra = d.slice(...r).filter((p) => !RELLENO.test(p)).length - (r === malOidas ? faltan.length : 0);
      if (extra > 0) { ajenas += extra; versoAjeno = Math.max(versoAjeno, extra); }
    }
    if (malOidas) repartirEn(faltan, cantado[malOidas[0]]!.start, cantado[malOidas[1] - 1]!.end);
    // Un verso entero que no suena no se pone; unas palabras sueltas sí se cantaron.
    else if (faltan.length && (faltan.length <= SUELTAS || faltan.every((i) => !cuentan(e[i]!)))) intercalar(faltan, j1 > j0 + 1 ? j1 - 1 : j0, j1);
    if (i1 < e.length) { hechas.add(i1); poner(i1, cantado[j1]!); }
  }
  palabras.sort((a, b) => a.start - b.start);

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
