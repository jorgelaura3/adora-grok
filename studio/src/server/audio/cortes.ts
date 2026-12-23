// Dónde cortar una narración completa para darle a cada escena su audio.
import type { Palabra } from "../../shared/schemas.ts";
import type { Onda, Tramo } from "./sonido.ts";
import { palabrasDe, pesoTexto } from "./texto.ts";

const medio = (s: Tramo) => (s.inicio + s.fin) / 2;
const largo = (s: Tramo) => s.fin - s.inicio;
const crecientes = (c: number[]) => c.every((t, i) => !i || t > c[i - 1]!);

/** Un corte por límite entre partes, usando los tiempos por palabra. null si la onda los contradice. */
export function cortesPorPalabras(partes: string[], palabras: Palabra[], onda: Onda): number[] | null {
  let n = 0, sinPausa = 0;
  const cortes = partes.slice(0, -1).map((p) => {
    n += palabrasDe(p).length;
    const a = palabras[n - 1]!.end, b = palabras[n]!.start;
    const comun = (s: Tramo) => Math.min(s.fin, b) - Math.max(s.inicio, a);
    // Manda la pausa que cae entre las dos palabras (la de más parte común), no la más larga de los alrededores.
    const cerca = onda.silencios.filter((s) => comun(s) >= -0.3).sort((x, y) => comun(y) - comun(x))[0];
    if (!cerca) sinPausa++;
    return cerca ? medio(cerca) : (a + b) / 2;
  });
  // Si el locutor hace pausas pero ninguna cae en un cambio de escena, los tiempos no son de fiar.
  if (sinPausa && onda.silencios.length >= cortes.length) return null;
  return crecientes(cortes) ? cortes : null;
}

/** Sin tiempos: solo si hay justo una pausa clara por límite y las partes salen con un ritmo parecido. */
export function cortesPorSilencio(partes: string[], onda: Onda): number[] | null {
  const faltan = partes.length - 1;
  if (!onda.habla) return null;
  const orden = [...onda.silencios].sort((a, b) => largo(b) - largo(a));
  const elegidas = orden.slice(0, faltan);
  if (elegidas.length < faltan) return null;
  const menor = largo(elegidas.at(-1)!), siguiente = orden[faltan] ? largo(orden[faltan]) : 0;
  if (menor < 0.3 || siguiente > menor * 0.65) return null;
  const pausas = elegidas.sort((a, b) => a.inicio - b.inicio);
  const ritmos = partes.map((p, i) => {
    const desde = i ? pausas[i - 1]!.fin : onda.habla!.inicio;
    const hasta = i < faltan ? pausas[i]!.inicio : onda.habla!.fin;
    return pesoTexto(p) / (hasta - desde);
  });
  const total = partes.reduce((s, p) => s + pesoTexto(p), 0) / (largo(onda.habla) - pausas.reduce((s, p) => s + largo(p), 0));
  if (ritmos.some((r) => r < total * 0.6 || r > total * 1.6)) return null;
  return pausas.map(medio);
}
