// ¿Lo que el motor dice haber leído es el guion? Los deslices de transcripción se toleran; frases de más o de menos, no.
import { letras } from "./texto.ts";

/** Partes de una cifra o de un precio, en minúsculas y sin tildes. */
export const CIFRA = /\d|^(un[oa]?s?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci\p{L}+|veint\p{L}+|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|cient\p{L}+|\p{L}+cient[oa]s|quinient[oa]s|mil|mill\p{L}+|punto|coma|sol(es)?|pesos?|dolar(es)?|euros?|bolivianos?|centavos?|centimos?|usd)$/u;
/** Palabras seguidas de más o de menos desde las que ya no es un desliz. */
const TOPE = 3;

function distancia(a: string, b: string): number {
  let fila = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const nueva = [i];
    for (let j = 1; j <= b.length; j++)
      nueva.push(Math.min(fila[j]! + 1, nueva[j - 1]! + 1, fila[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    fila = nueva;
  }
  return fila[b.length]!;
}
const parecidas = (a: string, b: string, margen: number) => {
  const largo = Math.max(a.length, b.length);
  return a === b || (Math.abs(a.length - b.length) <= largo * margen && distancia(a, b) <= largo * margen);
};

/** Parejas [escrita, dicha] de la subsecuencia común más larga. */
export function emparejar(escritas: string[], dichas: string[], margen = 0.25): [number, number][] {
  const n = escritas.length, m = dichas.length;
  const igual = escritas.map((e) => dichas.map((d) => parecidas(e, d, margen)));
  const t = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      t[i]![j] = Math.max(t[i + 1]![j]!, t[i]![j + 1]!, igual[i]![j] ? 1 + t[i + 1]![j + 1]! : 0);
  const pares: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m;) {
    if (igual[i]![j] && t[i]![j] === 1 + t[i + 1]![j + 1]!) pares.push([i++, j++]);
    else if (t[i + 1]![j]! >= t[i]![j + 1]!) i++; else j++;
  }
  // Un «de» o «la» suelto coincide en cualquier par de textos: sin una vecina que también coincida no cuenta.
  const hay = new Set(pares.map(([i, j]) => `${i},${j}`));
  return pares.filter(([i, j]) => escritas[i]!.length > 3 || n === 1 || hay.has(`${i - 1},${j - 1}`) || hay.has(`${i + 1},${j + 1}`));
}

/** Palabras que puede sumar al leerse una sigla, un correo o una web. */
const deletreo = (p: string) =>
  /\p{L}[./@]\p{L}/u.test(p) ? 8 : /^\P{L}*\p{Lu}{2,5}\P{L}*$/u.test(p) ? letras(p).length : letras(p).length <= 3 ? 1 : 0;

/** true si lo dicho contradice el texto. Sin palabras no hay con qué comparar: false. */
export function contradice(texto: string, dichas: { text: string }[] | undefined): boolean {
  const d = (dichas ?? []).flatMap((w) => String(w.text).split(/\s+/)).map(letras).filter(Boolean);
  const originales = texto.split(/\s+/).filter((p) => letras(p));
  const e = originales.map(letras);
  if (!d.length || e.join("") === d.join("")) return false;
  const pares = emparejar(e, d);

  const cuentan = (lista: string[]) => lista.filter((p) => p.length > 2 && !CIFRA.test(p));
  const bordes: [number, number][] = [[-1, -1], ...pares, [e.length, d.length]];
  for (let k = 1; k < bordes.length; k++) {
    const [i0, j0] = bordes[k - 1]!, [i1, j1] = bordes[k]!;
    const faltan = e.slice(i0 + 1, i1), sobran = d.slice(j0 + 1, j1);
    if (!faltan.length && !sobran.length) continue;
    // «contigo» y «con tigo», o un motor que entrega sílabas.
    if (parecidas(faltan.join(""), sobran.join(""), 0.35)) continue;
    const permitidas = originales.slice(i0 + 1, i1).reduce((n, p) => n + deletreo(p), 0);
    if (cuentan(faltan).length >= TOPE || cuentan(sobran).length - permitidas >= TOPE) return true;
    // Una frase corta entera que nadie dijo tampoco es un desliz.
    let inicio = 0;
    for (const [i, p] of originales.entries()) {
      if (!/[.!?…]["”»)]*$/.test(p) && i < originales.length - 1) continue;
      const frase = e.slice(inicio, i + 1);
      if (inicio > i0 && i < i1 && cuentan(frase).some((x) => x.length > 3) && sobran.length < frase.length / 2) return true;
      inicio = i + 1;
    }
  }
  return false;
}
