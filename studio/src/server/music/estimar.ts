// Sin tiempos del motor: dónde empieza y acaba cada verso, según el sonido y el largo de la letra.
import { ffmpeg, type Onda } from "../audio/sonido.ts";
import { estimarTiempos, letras, pesoTexto } from "../audio/texto.ts";
import type { Cantada } from "./letra.ts";
import { ENTRADA, salidaDe, segundosDe, type Seccion } from "./pedido.ts";
import { repartir } from "./tramos.ts";

const HZ = 8000, VENTANA = 0.1;
/** Lo que se puede mover un corte para caer en una bajada de la voz. */
const BUSCAR = 1.2;

/** Volumen en dB cada décima de segundo, solo en la zona donde está la voz. */
async function nivelesDeVoz(ruta: string, signal?: AbortSignal): Promise<number[]> {
  const { stdout } = await ffmpeg(["-v", "error", "-i", ruta, "-map", "0:a:0", "-af", "highpass=f=250,lowpass=f=3400", "-ac", "1", "-ar", String(HZ), "-f", "s16le", "-"], signal);
  const muestras = new Int16Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + (stdout.length & ~1)));
  const paso = HZ * VENTANA;
  return Array.from({ length: Math.floor(muestras.length / paso) }, (_, i) => {
    let suma = 0;
    for (let j = i * paso; j < (i + 1) * paso; j++) suma += (muestras[j]! / 32768) ** 2;
    return 10 * Math.log10(suma / paso + 1e-10);
  });
}

const conPeso = (secciones: Seccion[]) => secciones.flatMap((s, seccion) => (letras(s.texto) ? [{ ...s, seccion, peso: pesoTexto(s.texto) + 2 }] : []));

/** Lo que duraría cada sección, con la entrada y la salida, si la canción sale como se pide. */
export function tramosPrevistos(secciones: Seccion[]): number[] {
  const fin = segundosDe(secciones), cantadas = conPeso(secciones);
  const total = cantadas.reduce((s, c) => s + c.peso, 0), canto = fin - ENTRADA - salidaDe(secciones);
  let t = ENTRADA;
  const palabras = cantadas.flatMap((c) => {
    const desde = t;
    t += (canto * c.peso) / total;
    return estimarTiempos(c.texto, desde, t).map((w) => ({ ...w, seccion: c.seccion }));
  });
  return repartir(palabras, secciones.length, fin).tramos.map((x) => x.seconds);
}

export async function estimarCanto(ruta: string, secciones: Seccion[], onda: Onda, signal?: AbortSignal): Promise<Cantada[]> {
  const niveles = await nivelesDeVoz(ruta, signal);
  const suave = niveles.map((_, i) => { const v = niveles.slice(Math.max(0, i - 2), i + 3); return v.reduce((a, b) => a + b, 0) / v.length; });
  const habla = onda.habla!;
  const fuerte = [...niveles].sort((a, b) => a - b)[Math.floor(niveles.length * 0.7)]! - 8;
  const pedidos = segundosDe(secciones), escala = (habla.fin - habla.inicio) / pedidos;

  // La voz se nota porque sube el volumen. Si todo suena parejo, se supone la entrada y la salida que se pidieron.
  const primero = suave.findIndex((n) => n >= fuerte) * VENTANA, ultimo = (suave.findLastIndex((n) => n >= fuerte) + 1) * VENTANA;
  const medio = (habla.inicio + habla.fin) / 2;
  const salida = salidaDe(secciones);
  let inicio = primero > habla.inicio + 0.5 && primero < medio ? primero : habla.inicio + ENTRADA * escala;
  let fin = ultimo < habla.fin - 0.5 && ultimo > medio ? ultimo : habla.fin - salida * escala;
  if (!(fin - inicio > 1)) ({ inicio, fin } = habla);

  const cantadas = conPeso(secciones);
  const total = cantadas.reduce((s, c) => s + c.peso, 0);
  let n = 0;
  const cortes = cantadas.slice(0, -1).map((c) => {
    n += c.peso;
    const ideal = inicio + ((fin - inicio) * n) / total;
    const margen = Math.min(BUSCAR, ((fin - inicio) * c.peso) / total / 3);
    let mejor = ideal, valor = Infinity;
    for (let i = Math.ceil((ideal - margen) / VENTANA); i <= (ideal + margen) / VENTANA; i++) {
      // A igual bajada gana la más cercana.
      const v = (suave[i] ?? 0) + Math.abs(i * VENTANA - ideal) * 2;
      if (v < valor) { valor = v; mejor = (i + 0.5) * VENTANA; }
    }
    return mejor;
  });
  const bordes = [inicio, ...cortes, fin];
  return cantadas.flatMap((c, i) => {
    const desde = bordes[i]!, hasta = bordes[i + 1]!, aire = Math.min(0.2, (hasta - desde) * 0.1);
    return estimarTiempos(c.texto, desde + (i ? aire : 0), hasta - aire).map((w) => ({ ...w, seccion: c.seccion }));
  });
}
