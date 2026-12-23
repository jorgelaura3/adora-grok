import { symlink } from "node:fs/promises";
import { join } from "node:path";
import type { Palabra } from "../../shared/schemas.ts";
import { ESPACIO, guardarPng, limpiar, medirTexto } from "./dibujo.ts";
import type { Lienzo } from "./ffmpeg.ts";
import type { BloqueColocado, Estilo, PalabraColocada } from "./styles/base.ts";

export interface Bloque { palabras: Palabra[]; desde: number; hasta: number }

/** Sin tiempos reales, reparte el texto según el largo de cada palabra y sus pausas. */
export function repartirTexto(texto: string, duracion: number): Palabra[] {
  const palabras = limpiar(texto).split(" ").filter(Boolean);
  const pesos = palabras.map((p) => p.length + 1 + (/[.!?…]$/.test(p) ? 5 : /[,;:]$/.test(p) ? 2 : 0));
  const total = pesos.reduce((a, b) => a + b, 0);
  let t = 0;
  return palabras.map((text, i) => { const start = t; t += (pesos[i]! / total) * duracion; return { text, start, end: t }; });
}

/** Hay motores que devuelven tiempos en cero, vacíos, desordenados o fuera del audio: mejor no usarlos. */
export function tiemposValidos(palabras: Palabra[], duracion: number): boolean {
  const MARGEN = 0.05;
  return palabras.length > 0
    && palabras.every((p, i) => Number.isFinite(p.start) && Number.isFinite(p.end) && p.start >= -MARGEN && p.end >= p.start
      && p.end - p.start <= 3 && p.end <= duracion + 0.5 && (!i || p.start >= palabras[i - 1]!.start - MARGEN))
    && palabras.at(-1)!.end - palabras[0]!.start >= palabras.length * MARGEN;
}

/** Quita lo que no se puede dibujar, pega los signos sueltos a su palabra y ordena los tiempos. */
function sanear(palabras: Palabra[], duracion: number): Palabra[] {
  const r: Palabra[] = [];
  let antes = "", t = 0;
  for (const p of palabras) {
    const text = limpiar(p.text);
    if (!text || /^[-‐–—―•]+$/.test(text)) continue;
    const start = Math.min(Math.max(t, p.start), duracion), end = Math.min(Math.max(start, p.end), duracion);
    if (!/[\p{L}\p{N}]/u.test(text)) {
      if (/^[¿¡("“‘−]+$/.test(text)) antes += text;
      else if (r.length) { const u = r.at(-1)!; u.text += /^[%$€&+]/.test(text) ? ` ${text}` : text; u.end = Math.max(u.end, end); }
      continue;
    }
    r.push({ text: antes + text, start, end });
    antes = ""; t = start;
  }
  return r;
}

/** Palabras que piden la siguiente: mejor no terminar un bloque en ellas. */
const ENLACE = /^(a|al|con|de|del|el|en|es|la|las|lo|los|mi|más|muy|no|o|para|por|que|se|si|sin|su|sus|te|tu|tus|un|una|y)$/i;

const MONEDA = /^[¿¡(“"]*(S\/\.?|[A-Z]{0,3}\$|Bs\.?|Q|Gs\.?|€|£|₡|₲|USD|MXN|COP|PEN|CLP|ARS|BOB|PYG|CRC|GTQ|EUR)$/;
/** «S/» y «99» son una sola palabra: por separado no dicen nada. */
function juntarPrecios(ps: Palabra[]): Palabra[] {
  const r: Palabra[] = [];
  for (const p of ps) {
    const u = r.at(-1);
    // En «99 $ 2 cuotas» el signo es del número anterior.
    if (u && MONEDA.test(u.text.trim()) && /^\s*\d/.test(p.text) && !(/^[$€£₡₲]$/.test(u.text.trim()) && /\d\W*$/.test(r.at(-2)?.text ?? ""))) r[r.length - 1] = { text: `${u.text.trim()} ${p.text.trim()}`, start: u.start, end: p.end };
    else r.push(p);
  }
  return r;
}

/** Corta en bloques de 2 a `maxPalabras` palabras, prefiriendo los signos, las pausas y los bloques cortos. */
export function agrupar(entrada: Palabra[], duracion: number, estilo: Estilo["subtitulos"]): Bloque[] {
  const ps = sanear(estilo.juntarPrecios ? juntarPrecios(entrada) : entrada, duracion);
  const n = ps.length;
  const costo = [0, ...Array<number>(n).fill(Infinity)], previo = Array<number>(n + 1).fill(0);
  for (let j = 1; j <= n; j++) for (let k = 1; k <= Math.min(estilo.maxPalabras, j); k++) {
    const i = j - k, grupo = ps.slice(i, j);
    const letras = grupo.reduce((a, p) => a + p.text.length + 1, -1);
    let c = costo[i]! + 1 + (k === 1 ? 100 : k === 4 ? 0.8 : 0) + Math.max(0, letras - estilo.maxLetras) * 0.8 + (j < n && ENLACE.test(ps[j - 1]!.text) ? 0.9 : 0);
    for (let m = i; m < j - 1; m++)
      c += /[.!?…]$/.test(ps[m]!.text) ? 6 : /[,;:]$/.test(ps[m]!.text) ? 2 : ps[m + 1]!.start - ps[m]!.end > 0.35 ? 3 : 0;
    if (c < costo[j]!) { costo[j] = c; previo[j] = i; }
  }
  const grupos: Palabra[][] = [];
  for (let j = n; j > 0; j = previo[j]!) grupos.unshift(ps.slice(previo[j]!, j));
  return grupos.map((palabras, i) => {
    const fin = palabras.at(-1)!.end, siguiente = grupos[i + 1]?.[0]!.start ?? duracion;
    // En las pausas cortas el texto se queda; en las largas se va.
    return { palabras, desde: palabras[0]!.start, hasta: siguiente - fin < 0.5 ? siguiente : fin + 0.25 };
  });
}

/** La palabra que más dice: primero las cifras, después la más larga. */
export function elegirClave(textos: string[]): number {
  const valor = (t: string) => (/\d/.test(t) ? 100 : ENLACE.test(t) ? 0 : 1) + t.replace(/[^\p{L}\p{N}]/gu, "").length;
  return textos.reduce((mejor, t, i) => (valor(t) > valor(textos[mejor]!) ? i : mejor), 0);
}

/** Lo que va antes de la palabra clave, la clave y lo que va después: una fila cada cosa. */
function colocarConClave(ts: string[], k: number, estilo: Estilo["subtitulos"], { ancho, alto }: Lienzo): BloqueColocado {
  const clave = estilo.clave!, util = ancho * estilo.ancho;
  const anchoDe = (t: string, esClave: boolean) => medirTexto(t, 1, esClave ? clave.peso : estilo.peso);
  const grande = Math.min(ancho * clave.tam, util / anchoDe(ts[k]!, true));
  const filas = [[0, k], [k, k + 1], [k + 1, ts.length]].filter(([a, b]) => a! < b!).map(([desde, hasta]) => {
    const esClave = desde === k, anchos = ts.slice(desde, hasta).map((t) => anchoDe(t, esClave));
    const total = anchos.reduce((s, x) => s + x, 0) + ESPACIO * (anchos.length - 1);
    return { desde: desde!, esClave, anchos, total, tam: esClave ? grande : Math.min(ancho * estilo.tam, util / total, grande * 0.8) };
  });
  const franja = (estilo.franja.hasta - estilo.franja.desde) * alto;
  const usado = filas.reduce((s, f) => s + f.tam, 0) * estilo.interlinea;
  // Se deja aire arriba y abajo para los adornos.
  const escala = Math.min(1, (franja * 0.82) / usado);
  let y = ((estilo.franja.desde + estilo.franja.hasta) / 2) * alto - (usado * escala) / 2;
  const palabras = filas.flatMap((f, fila) => {
    const tam = f.tam * escala, base = y + (tam * estilo.interlinea) / 2 + tam * 0.35;
    y += tam * estilo.interlinea;
    let x = estilo.alinear ? (ancho - util) / 2 : (ancho - f.total * tam) / 2;
    return f.anchos.map((a, i): PalabraColocada => {
      const p = { texto: ts[f.desde + i]!, x, y: base, ancho: a * tam, tam, fila, clave: f.esClave };
      x += p.ancho + ESPACIO * tam;
      return p;
    });
  });
  return { palabras, tam: grande * escala };
}

/** Coloca el bloque en una o dos líneas y reduce la letra si alguna no cabe. */
export function colocar(textos: string[], estilo: Estilo["subtitulos"], { ancho, alto }: Lienzo): BloqueColocado {
  const ts = estilo.mayusculas ? textos.map((t) => t.toLocaleUpperCase("es"))
    // Las cifras y las siglas de moneda se quedan como están.
    : estilo.minusculas ? textos.map((t) => (/[\d/$]/.test(t) ? t : t.toLocaleLowerCase("es"))) : textos;
  if (estilo.clave) return colocarConClave(ts, elegirClave(textos), estilo, { ancho, alto });
  const a = ts.map((t) => medirTexto(t, 1, estilo.peso));
  const linea = (i: number, j: number) => a.slice(i, j).reduce((s, x) => s + x, 0) + ESPACIO * (j - i - 1);
  // El contorno también ocupa sitio.
  const maximo = ancho * estilo.ancho - ancho * estilo.tam * 0.17;
  let cortes = [0, ts.length], mayor = linea(0, ts.length);
  if (mayor * ancho * estilo.tam > maximo) for (let c = 1; c < ts.length; c++) {
    const m = Math.max(linea(0, c), linea(c, ts.length));
    if (m < mayor) { mayor = m; cortes = [0, c, ts.length]; }
  }
  const lineas = cortes.length - 1;
  const franja = (estilo.franja.hasta - estilo.franja.desde) * alto;
  const tam = Math.min(ancho * estilo.tam, maximo / mayor, franja / (lineas * estilo.interlinea + 0.3));
  const paso = tam * estilo.interlinea, centro = ((estilo.franja.desde + estilo.franja.hasta) / 2) * alto;
  const palabras = cortes.slice(1).flatMap((hasta, l) => {
    const desde = cortes[l]!;
    let x = (ancho - linea(desde, hasta) * tam) / 2;
    const y = centro + (l - (lineas - 1) / 2) * paso + tam * 0.35;
    return ts.slice(desde, hasta).map((texto, k) => {
      const p = { texto, x, y, ancho: a[desde + k]! * tam };
      x += p.ancho + ESPACIO * tam;
      return p;
    });
  });
  return { palabras, tam };
}

/**
 * Dibuja los subtítulos de una escena como una secuencia de PNG, uno por cuadro. Los cuadros iguales
 * son enlaces al mismo archivo: solo se dibuja una imagen por palabra, más las de su entrada. Devuelve null si no hay texto.
 */
export async function dibujarSubtitulos(o: {
  dir: string; bloques: Bloque[]; cuadros: number; fps: number; lienzo: Lienzo; estilo: Estilo["subtitulos"]; signal?: AbortSignal;
  /** Lugar de la escena en el video, de 0 a 1. */
  escena?: number;
}): Promise<{ patron: string; y: number } | null> {
  if (!o.bloques.length) return null;
  const { ancho, alto } = o.lienzo, par = (n: number) => 2 * Math.round(n / 2);
  const y = par(alto * o.estilo.franja.desde), altoFranja = par(alto * o.estilo.franja.hasta) - y;
  const vista = `0 ${y} ${ancho} ${altoFranja}`;
  const guardar = (nombre: string, cuerpo: string) => guardarPng(join(o.dir, nombre), ancho, altoFranja, vista, cuerpo);
  await guardar("vacio.png", "");
  const porCuadro = Array<string>(o.cuadros).fill("vacio.png");
  for (const [b, bloque] of o.bloques.entries()) {
    const puesto = colocar(bloque.palabras.map((p) => p.text), o.estilo, o.lienzo);
    for (const [i, p] of bloque.palabras.entries()) {
      o.signal?.throwIfAborted();
      const desde = Math.round((i ? p.start : bloque.desde) * o.fps);
      const hasta = Math.min(o.cuadros, Math.round((bloque.palabras[i + 1]?.start ?? bloque.hasta) * o.fps));
      if (hasta <= desde) continue;
      const entrada = Math.min(o.estilo.entrada ?? 0, hasta - desde - 1);
      for (let k = 0; k <= entrada; k++) {
        o.signal?.throwIfAborted();
        const nombre = `s${b}-${i}-${k}.png`, avance = k === entrada ? 1 : (k + 1) / (o.estilo.entrada! + 1);
        await guardar(nombre, o.estilo.dibujar(puesto, i, { avance, escena: o.escena ?? 0, lienzo: o.lienzo }));
        porCuadro.fill(nombre, desde + k, hasta);
      }
    }
  }
  await Promise.all(porCuadro.map((n, i) => symlink(n, join(o.dir, `c${String(i).padStart(5, "0")}.png`))));
  return { patron: join(o.dir, "c%05d.png"), y };
}
