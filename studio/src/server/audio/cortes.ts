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

/** Una pausa entre escenas dura al menos esto. */
const PAUSA_MINIMA = 0.3;
/** Un chasquido más corto que esto no separa dos pausas. */
const RUIDO = 0.15;
/** Un reparto así de peor que el mejor no hace dudar. En 8 narraciones reales el bueno dio de 0,01 a 0,17. */
const VENTAJA = 0.5;
/** Si dos repartos quedan cerca, decide la pausa solo cuando es así de larga frente a la otra. */
const MAS_LARGA = 1.5;

/** Sin tiempos: elige las pausas con las que todas las partes salen con un ritmo parecido. null si otro reparto sería casi igual de bueno y sus pausas también. */
export function cortesPorSilencio(partes: string[], { habla, silencios }: Onda): number[] | null {
  if (!habla) return null;
  const dentro: Tramo[] = [];
  for (const s of silencios.filter((x) => x.inicio > habla.inicio && x.fin < habla.fin).sort((a, b) => a.inicio - b.inicio)) {
    const previo = dentro.at(-1);
    if (previo && s.inicio - previo.fin <= RUIDO) previo.fin = s.fin;
    else dentro.push({ ...s });
  }
  const pausas = dentro.filter((s) => largo(s) >= PAUSA_MINIMA);
  if (pausas.length < partes.length - 1) return null;
  const hablado = (desde: number, hasta: number) => hasta - desde - dentro.reduce((n, s) => n + Math.max(0, Math.min(hasta, s.fin) - Math.max(desde, s.inicio)), 0);
  const ritmo = partes.reduce((n, p) => n + pesoTexto(p), 0) / hablado(habla.inicio, habla.fin);
  /** Cuánto se aleja del ritmo general; Infinity si es imposible que la parte ocupe ese tramo. */
  const desvio = (parte: string, desde: number, hasta: number) => {
    const r = pesoTexto(parte) / hablado(desde, hasta) / ritmo;
    return r > 0.6 && r < 1.6 ? Math.log(r) ** 2 : Infinity;
  };
  // Los mejores repartos que terminan en cada pausa, parte por parte.
  type Reparto = { error: number; cortes: Tramo[] };
  const mejores = (r: Reparto[]) => r.filter((x) => x.error < Infinity).sort((a, b) => a.error - b.error).slice(0, 4);
  const seguir = (previos: Reparto[], parte: string, hasta: number, corte?: Tramo) => mejores(previos.map(({ error, cortes }) => ({
    error: error + desvio(parte, cortes.at(-1)?.fin ?? habla.inicio, hasta), cortes: corte ? [...cortes, corte] : cortes,
  })));
  let hasta: Reparto[][] = pausas.map((p) => seguir([{ error: 0, cortes: [] }], partes[0]!, p.inicio, p));
  for (const parte of partes.slice(1, -1)) hasta = pausas.map((p, i) => seguir(hasta.slice(0, i).flat(), parte, p.inicio, p));
  const [mejor, ...otros] = seguir(hasta.flat(), partes.at(-1)!, habla.fin);
  const dudoso = otros.some((o) => o.error - mejor!.error < VENTAJA
    && o.cortes.some((c, i) => c !== mejor!.cortes[i] && largo(mejor!.cortes[i]!) < largo(c) * MAS_LARGA));
  return mejor && !dudoso ? mejor.cortes.map(medio) : null;
}
