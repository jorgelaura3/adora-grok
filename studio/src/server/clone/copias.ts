// Detecta y quita lo que pertenece al anuncio original: sus frases, su marca y su gente.
import type { Brief, Guion } from "../../shared/schemas.ts";
import { plano } from "../script/revision.ts";
import type { Ajeno, Analisis } from "./esquema.ts";

/** Palabras de enlace y expresiones de cualquier anuncio: no bastan para decir que una frase es de alguien. */
const COMUNES = new Set((
  "a al algo ahi ahora aqui asi aun ya aunque bien cada casi como con cosa cosas cual cuando cuanto de del desde donde dos e el ella ellos en entonces era eres es esa ese eso esta estan estar estas este esto estos fue gran ha hace hacer hacia han hasta hay he "
  + "hoy ir la las le les lo los mas me mejor menos mi mientras mis mismo mucho muy nada ni no nos nosotros nuestra nuestro nunca o otra otro otra vez para pero poco por porque puede puedes pues que quien quieres se sea ser si siempre sin sobre solo son soy su sus "
  + "tal tambien tan tanto te tener tengo ti tiene tienes toda todas todo todos tu tus tuya tuyo un una uno unos usted va vas ver vez vida voy y yo dia dias "
  + "gratis envio envios oferta ofertas descuento descuentos promocion precio pide pidelo pidela pidenos compra compralo comprala comprar consigue llevate lleva aprovecha descubre prueba pruebalo haz clic click link enlace boton toca "
  + "abajo escribenos escribe mensaje mensajes whatsapp tienda online pagina web entrega contra pago casa gracias hola nuevo nueva producto productos pais garantia"
).split(" "));

interface Token { p: string; desde: number; hasta: number }
const tokens = (t: string): Token[] => [...t.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({ p: plano(m[0]), desde: m.index, hasta: m.index + m[0].length }));

/** Palabras seguidas de `a` desde `i` que están igual en `b` desde `j`. */
function iguales(a: Token[], i: number, b: Token[], j: number) {
  let n = 0;
  while (i + n < a.length && j + n < b.length && a[i + n]!.p === b[j + n]!.p) n++;
  return n;
}
/** Marca las palabras que ya venían en los textos de la persona: son suyas aunque el otro anuncio también las diga. */
function propias(texto: Token[], brief: Brief): boolean[] {
  const suyo = tokens(Object.values(brief).flat().filter((v) => typeof v === "string").join("\n"));
  const marca = new Set(tokens(brief.marca).map((t) => t.p));
  const salida = texto.map((t) => marca.has(t.p));
  texto.forEach((_, i) => suyo.forEach((_, j) => {
    const n = iguales(texto, i, suyo, j);
    if (n >= 3) salida.fill(true, i, i + n);
  }));
  return salida;
}

export interface Copia { texto: string; desde: number; hasta: number }
/**
 * Tramos de `texto` que repiten las frases oídas. Cuenta como copia una serie de 5 palabras con 3 que digan algo,
 * de 7 con 2, o una frase entera, aunque sea corta, con 3. Las mayúsculas, tildes y signos no importan.
 */
export function repeticiones(texto: string, frases: string[], brief?: Brief): Copia[] {
  const t = tokens(texto);
  const suyas = brief ? propias(t, brief) : [];
  const oidas: Token[] = [];
  const limites: [number, number][] = [];
  // Una "frase" del análisis puede traer varias oraciones.
  for (const f of frases.flatMap((x) => x.split(/(?<=[.!?…])\s+|\n+/))) {
    const nuevas = tokens(f);
    if (nuevas.length) limites.push([oidas.length, oidas.length + nuevas.length]);
    oidas.push(...nuevas);
  }
  const salida: Copia[] = [];
  for (let i = 0; i < t.length; ) {
    let copia = 0;
    for (let j = 0; j < oidas.length; j++) {
      const n = iguales(t, i, oidas, j);
      if (n <= copia || n < 3) continue;
      const peso = (desde: number, cuantas: number) => t.slice(desde, desde + cuantas).filter((x, k) => !COMUNES.has(x.p) && !suyas[desde + k]).length;
      const completa = limites.some(([a, b]) => a >= j && b <= j + n && peso(i + a - j, b - a) >= 3);
      const total = peso(i, n);
      if ((n >= 5 && total >= 3) || (n >= 7 && total >= 2) || completa) copia = n;
    }
    if (copia) salida.push({ desde: t[i]!.desde, hasta: t[i + copia - 1]!.hasta, texto: texto.slice(t[i]!.desde, t[i + copia - 1]!.hasta) });
    i += copia || 1;
  }
  return salida;
}

/** Donde se vende o se escribe; nombrarlas no es copiar la marca de nadie. */
const PLATAFORMAS = new Set(["whatsapp", "instagram", "facebook", "messenger", "tiktok", "youtube", "google", "telegram", "mercado libre", "amazon", "shopify"]);
const escapar = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mayuscula = /[\p{Lu}@]/u;

/** Una marca puede ser también una palabra común ("Sol"): si se escribió con mayúscula, solo cuenta con mayúscula. */
function buscarNombre(texto: string, nombre: string): RegExpMatchArray[] {
  const n = nombre.trim();
  if (n.replace(/[^\p{L}\p{N}]/gu, "").length < 2 || PLATAFORMAS.has(plano(n))) return [];
  return [...texto.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${escapar(n).replace(/\s+/g, "\\s+")}(?![\\p{L}\\p{N}])`, "giu"))]
    .filter((m) => !mayuscula.test(n) || mayuscula.test(m[0]));
}

function sinNombres(texto: string, nombres: string[], reemplazo: string) {
  return nombres.toSorted((a, b) => b.length - a.length)
    .reduce((t, n) => buscarNombre(t, n).reverse().reduce((x, m) => x.slice(0, m.index) + reemplazo + x.slice(m.index! + m[0].length), t), texto);
}
/** El mismo texto sin nada del original. */
export function limpiarTexto(texto: string, { marcas, personas, frases }: Ajeno): string {
  const sinFrases = repeticiones(texto, frases).reverse().reduce((t, c) => t.slice(0, c.desde) + t.slice(c.hasta), texto);
  // "una mujer" descrita como persona no es un nombre propio.
  const limpio = sinNombres(sinNombres(sinFrases, marcas, "la marca"), personas.filter((p) => mayuscula.test(p)), "la persona");
  return limpio.replace(/[«"“'‘]\s*[¿¡]?\s*[.,!?…]*\s*[»"”'’]/g, "").replace(/\s+([.,;:!?])/g, "$1").replace(/\s+/g, " ").trim();
}
export function limpiarAnalisis(a: Analisis, ajeno: Ajeno): Analisis {
  const t = (x: string) => limpiarTexto(x, ajeno).slice(0, 400);
  return {
    ...a, formato: t(a.formato), gancho: t(a.gancho), ritmo: t(a.ritmo), tono: t(a.tono), estiloVisual: t(a.estiloVisual),
    escenas: a.escenas.map((e) => ({ ...e, encuadre: t(e.encuadre), movimiento: t(e.movimiento), queSeVe: t(e.queSeVe) })),
  };
}

/** Copias del original en un guion nuevo, dichas para que la IA las corrija. */
export function copiasDelGuion(g: Guion, ajeno: Ajeno, brief: Brief): string[] {
  const { cierre: c, copy } = g;
  const voces = g.escenas.map((e) => e.voz);
  const lugares: [string, string][] = [
    ...g.escenas.map((e): [string, string] => [`Escena ${e.numero}`, e.voz]),
    ["Cierre", [c.titular, c.detalle, c.voz].join("\n")], ["Texto del anuncio", [g.titulo, copy.titulo, copy.textoPrincipal, copy.mensajePrecargado].join("\n")],
  ];
  const frases = lugares.flatMap(([lugar, t]) => repeticiones(t, ajeno.frases, brief).map((r) => `${lugar}: repite «${r.texto}», del anuncio de referencia. Dilo de otra forma.`));
  // Una frase ajena repartida entre dos escenas también es una copia.
  if (!frases.length) frases.push(...repeticiones(voces.join("\n"), ajeno.frases, brief).map((r) => `Escenas: juntas repiten «${normal(r.texto)}», del anuncio de referencia. Dilo de otra forma.`));
  const suyo = JSON.stringify(brief);
  // Un nombre de pila suelto puede coincidir con el de un personaje nuevo.
  const nombres = [...ajeno.marcas, ...ajeno.personas.filter((p) => mayuscula.test(p) && /\s|@/.test(p.trim()))].filter((n) => !buscarNombre(suyo, n).length);
  const todo: [string, string][] = [...lugares, ...g.escenas.map((e): [string, string] => [`Imagen ${e.numero}`, `${e.queSeVe}\n${e.hablante}`])];
  return [...new Set([...frases, ...todo.flatMap(([lugar, t]) => nombres.filter((n) => buscarNombre(t, n).length).map((n) => `${lugar}: nombra a «${n}», del anuncio de referencia.`))])];
}
const normal = (t: string) => t.replace(/\s+/g, " ");
