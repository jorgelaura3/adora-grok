// Avisos sobre un guion: lo que no cabe, cifras que nadie dio y palabras prohibidas.
import type { Brief, Escena, Guion } from "../../shared/schemas.ts";
import { restosDe } from "./limpieza.ts";
import { palabras } from "./reparto.ts";

export const PALABRAS_POR_SEGUNDO = 2.4;
/** Cantando se dicen menos palabras: las vocales se alargan. */
export const PALABRAS_CANTADAS_POR_SEGUNDO = 1.8;
export const ritmoDe = (tipo?: Escena["tipo"]) => (tipo === "cancion" ? PALABRAS_CANTADAS_POR_SEGUNDO : PALABRAS_POR_SEGUNDO);
export const SEGUNDOS_POR_ESCENA = 4;
export const SEGUNDOS_CIERRE = 5;
const MINIMO_ESCENA = 3;

/** Palabras que se piden a la IA; se avisa solo al pasar de `tope`. */
export const presupuesto = (segundos: number, tipo?: Escena["tipo"]) => Math.floor(segundos * ritmoDe(tipo));
const tope = (segundos: number, tipo?: Escena["tipo"]) => Math.ceil(segundos * ritmoDe(tipo));
const tipoDe = (g: Guion) => g.escenas.find((e) => e.tipo !== "mudo")?.tipo;

/** Tiempos previstos según lo que tarda en decirse cada texto. */
export function conTiempos(g: Guion): Guion {
  let t = 0;
  const ritmo = ritmoDe(tipoDe(g));
  const tramo = (voz: string, minimo: number) => {
    const inicio = t;
    t = Math.round((t + Math.max(minimo, palabras(voz).length / ritmo)) * 10) / 10;
    return { inicio, fin: t };
  };
  const escenas = g.escenas.map((e) => ({ ...e, ...tramo(e.voz, MINIMO_ESCENA) }));
  return { ...g, escenas, cierre: { ...g.cierre, ...tramo(g.cierre.voz, SEGUNDOS_CIERRE) } };
}

/** Sin tildes ni mayúsculas. */
export const plano = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const NUMEROS = new Map<string, number>([
  ..."cero un dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiun veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve"
    .split(" ").map((p, i) => [p, i] as const),
  ..."treinta cuarenta cincuenta sesenta setenta ochenta noventa".split(" ").map((p, i) => [p, (i + 3) * 10] as const),
  ..."ciento doscientos trescientos cuatrocientos quinientos seiscientos setecientos ochocientos novecientos".split(" ").map((p, i) => [p, (i + 1) * 100] as const),
  ["uno", 1], ["una", 1], ["veintiuno", 21], ["veintiuna", 21], ["cien", 100],
]);
const UNIDAD = /^(por ciento|segundos?|minutos?|horas?|dias?|semanas?|mes(es)?|anos?|veces|clientes|personas|familias|soles|pesos|dolares|euros|bolivianos|kilos?|gramos|litros?|mililitros|metros?|centimetros|cuotas|unidades|estrellas)\b/;
/** "Día 7" o "paso 2" ordenan el relato; no afirman una cantidad. */
const ETIQUETA = /(?:^|[^\p{L}])(?:dia|paso)\s+$/u;

const ESCALA = /^(mil|millon|millones)$/;

interface Cifra { texto: string; valores: number[] }

const DIGITOS = /\d+(?:[.,]\d+)*/g;
/** "1.500" puede ser mil quinientos o uno y medio; con más separadores o con otra cantidad de decimales no hay duda. */
function lecturas(t: string): number[] {
  const junto = Number(t.replace(/[.,]/g, ""));
  const grupos = t.split(/[.,]/);
  const ultimo = grupos.pop()!;
  if (!grupos.length || (grupos.length > 1 && ultimo.length === 3)) return [junto];
  const decimal = Number(`${grupos.join("")}.${ultimo}`);
  return ultimo.length === 3 ? [junto, decimal] : [decimal];
}

/** Cifras en dígitos y en letras. Las cantidades pequeñas en letras solo cuentan si llevan unidad ("tres minutos"). */
export function cifras(original: string): Cifra[] {
  const texto = plano(original);
  const salida: Cifra[] = [];
  for (const { 0: t, index } of texto.matchAll(DIGITOS)) {
    if (ETIQUETA.test(texto.slice(0, index))) continue;
    const escala = /^\s*(mil(?=\W|$))?\s*(millon(?:es)?\b)?/.exec(texto.slice(index + t.length))!;
    const por = (escala[1] ? 1000 : 1) * (escala[2] ? 1e6 : 1);
    salida.push({ texto: `${t}${escala[0].trimEnd()}`, valores: lecturas(t).map((v) => Math.round(v * por * 100) / 100) });
  }
  const p = [...texto.matchAll(/\p{L}+|[^\p{L}\s]/gu)];
  const en = (i: number) => p[i]?.[0] ?? "";
  for (let i = 0; i < p.length; ) {
    // "2 millones" ya se leyó junto con sus dígitos, y "por ciento" no es una cantidad.
    if ((en(i) === "ciento" && en(i - 1) === "por") || !(NUMEROS.has(en(i)) || (ESCALA.test(en(i)) && !/\d/.test(en(i - 1)) && !(en(i - 1) === "mil" && /\d/.test(en(i - 2)))))) { i++; continue; }
    const inicio = i;
    let millones = 0, miles = 0, grupo = 0;
    for (; i < p.length; i++) {
      const x = en(i), n = NUMEROS.get(x);
      if (x === "mil") { miles += (grupo || 1) * 1000; grupo = 0; }
      else if (/^millon(es)?$/.test(x)) { millones += (miles + grupo || (en(inicio - 1) === "medio" ? 0.5 : 1)) * 1e6; miles = grupo = 0; }
      else if (n !== undefined && (i === inicio || en(i - 1) === "y" || ESCALA.test(en(i - 1)) || (grupo >= 100 && n < 100))) grupo += n;
      else if (!(x === "y" && grupo % 100 >= 30 && (NUMEROS.get(en(i + 1)) ?? 10) < 10)) break;
    }
    const valor = millones + miles + grupo;
    const suelta = i - inicio === 1 && /^(mil|cien)$/.test(en(inicio));
    if (valor > 1 && !ETIQUETA.test(texto.slice(0, p[inicio]!.index)) && ((valor >= 10 && !suelta) || UNIDAD.test(`${en(i)} ${en(i + 1)}`)))
      salida.push({ texto: p.slice(inicio, i).map((m) => m[0]).join(" "), valores: [valor] });
  }
  return salida;
}

/** Valores de una fuente; "59.90" también autoriza decir "cincuenta y nueve con noventa". */
const valoresDe = (fuente: string) => new Set([
  ...cifras(fuente).flatMap((c) => c.valores),
  // Aquí cuentan también los días y pasos numerados, y las dos partes de un precio con céntimos.
  ...[...fuente.matchAll(DIGITOS)].flatMap(([t]) => {
    const centimos = /^(.*)[.,](\d{1,2})$/.exec(t);
    return centimos ? [...lecturas(centimos[1]!), Number(centimos[2])] : lecturas(t);
  }),
]);

const hechosDe = (b: Brief) => [
  b.marca, b.queVende, b.publico, b.dolor, b.oferta, b.comoFunciona, ...b.beneficios, b.indicaciones, b.mostrarPrecio ? b.precio : "",
  b.cierre?.boton ?? "",
].join("\n");

const ORDEN = /^(por favor )?(no|nunca|evitar|evita|prohibido|sin)\s+((se\s+)?(puede\s+|debe\s+)?(decir|digas|usar|uses|mencionar|menciones|nombrar|nombres|hablar|hables|prometer|prometas|mostrar|muestres|poner|pongas|incluir|incluyas)(\s+(de|sobre|que))?\s+)?((la|las)\s+palabras?\s+)?/;
const ARTICULO = /^(el|la|los|las|un|una|unos|unas|palabras?)\s+/;

/** Palabras o frases cortas que se pueden buscar tal cual; las reglas largas quedan solo para la IA. */
export function terminosProhibidos(prohibido: string): string[] {
  return [...new Set(plano(prohibido).split(/[,;.\n"«»“”:()]|\s(?:ni|o)\s/)
    .map((t) => t.trim().replace(ORDEN, "").replace(ARTICULO, "").trim())
    .filter((t) => t.length >= 3 && t.split(/\s+/).length <= 4 && !/^(evitar|decir|usar|mencionar|nunca)$/.test(t)))];
}

const contiene = (texto: string, termino: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${termino.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")}(e?s)?(?![\\p{L}\\p{N}])`, "u").test(plano(texto));

const ENFERMEDAD = "(?:enfermedad(?:es)?|gastritis|ulceras?|reflujo|diabetes|cancer|artritis|artrosis|hipertension|presion alta|colesterol|migranas?|ansiedad|depresion|insomnio|acne|psoriasis|dermatitis|infeccion(?:es)?|asma|anemia|varices|hongos|obesidad|gripe|dolor(?:es)? (?!de cabeza de))";
const PROMESA_SALUD = [
  /(?<!\p{L})(?:curan?|curara|curar(?:te|se|a)?|curate|sanan|sanar(?:te|a)?|sana (?:el|la|los|las|tus?))(?!\p{L})/u,
  new RegExp(`(?<!\\p{L})(?:elimin|combat|previen|prevenir|trata(?:r|n)?\\s|reviert|revertir|alivi|quita|acab|adios al? |sin mas )\\p{L}*\\s*(?:(?:con|la|el|los|las|tus?|de|del|al)\\s+){0,3}${ENFERMEDAD}`, "u"),
  /(?<!\p{L})(?:adelgaz\p{L}+|quema\p{L}* grasa|(?:baja|pierde|perder)\p{L}* (?:de peso|(?:\S+ ){0,3}kilos?))(?!\p{L})/u,
  /(?<!\p{L})resultados? (?:\p{L}+ )?garantizad[oa]s?(?!\p{L})/u,
];
function promesaDeSalud(texto: string): string | undefined {
  const t = plano(texto);
  for (const re of PROMESA_SALUD) {
    const m = re.exec(t);
    if (m && !/(?<!\p{L})(?:no|ni|nunca)\s+(?:\p{L}+\s+)?$/u.test(t.slice(0, m.index))) return m[0].trim();
  }
}

const ESPANOL = new Set("el la los las de que y en un una tu tus se con por para es lo te mi su al del como mas ya si este esta esto hoy sin muy pero cuando ni".split(" "));
const OTRO_IDIOMA = new Set(("the you your yours are is this that it with and of for to now get buy free shipping today what how why not dont we our my from try never every just when tired order here "
  + "voce nao uma seu sua isso mais muito agora frete em ao meu minha hoje pra les est vous votre avec pour des et pas une il della sono perche questo").split(" "));
/** Solo lo evidente: varias palabras comunes de otro idioma, u otro alfabeto. */
export function noEsEspanol(texto: string, marca = ""): boolean {
  const limpio = plano(marca ? texto.replaceAll(marca, " ") : texto).replace(/['’]/g, "");
  const p = limpio.match(/\p{L}+/gu) ?? [];
  const latinas = p.filter((x) => /^\p{Script=Latin}+$/u.test(x)).length;
  if (p.length && latinas < p.length / 2) return true;
  const es = p.filter((x) => ESPANOL.has(x)).length, otras = p.filter((x) => OTRO_IDIOMA.has(x)).length;
  return (otras >= 2 && otras > es * 2) || (p.length >= 14 && es === 0);
}

const TEXTO_LARGO = 40;
/** Un texto largo en español sin una sola tilde ni eñe es un descuido, no una casualidad. */
export const sinTildes = (texto: string) => (texto.match(/\p{L}+/gu)?.length ?? 0) >= TEXTO_LARGO && !/[áéíóúüñ]/i.test(texto.normalize("NFC"));

/** Cifras sin respaldo, palabras prohibidas, promesas de salud y otros idiomas en un texto que verá el público. */
export function revisarTexto(lugar: string, texto: string, brief: Brief, fuentes: string[] = [], { salud = true }: { /** false = son palabras del comprador, no una promesa. */ salud?: boolean } = {}): string[] {
  const conocidas = valoresDe([hechosDe(brief), ...fuentes].join("\n"));
  const precio = brief.mostrarPrecio ? new Set<number>() : valoresDe(brief.precio);
  return [
    ...cifras(texto).filter((c) => !c.valores.some((v) => conocidas.has(v))).map((c) => (c.valores.some((v) => precio.has(v))
      ? `${lugar}: dice el precio («${c.texto}») y pediste no mostrarlo.`
      : `${lugar}: la cifra «${c.texto}» no está en la ficha.`)),
    ...terminosProhibidos(brief.prohibido).filter((t) => contiene(texto, t)).map((t) => `${lugar}: usa «${t}», que está en lo prohibido.`),
    ...[salud && promesaDeSalud(texto)].filter(Boolean).map((p) => `${lugar}: promete un efecto en la salud («${p}»).`),
    ...(noEsEspanol(texto, brief.marca) ? [`${lugar}: no está en español.`] : []),
  ];
}

export interface OpcionesRevision {
  segundosPorEscena?: number;
  /** Textos escritos por la persona que también autorizan cifras: indicaciones, nota, guion propio. Nunca algo que propuso la IA. */
  fuentes?: string[];
  /** false = el texto es del vendedor y puede empezar o terminar como quiera. */
  orden?: boolean;
}

export function avisosDeGuion(g: Guion, brief: Brief, { segundosPorEscena = SEGUNDOS_POR_ESCENA, fuentes, orden = true }: OpcionesRevision = {}): string[] {
  const tipo = tipoDe(g);
  const cabe = (lugar: string, voz: string, segundos: number) => {
    const n = palabras(voz).length;
    return n > tope(segundos, tipo) ? [`${lugar}: tiene ${n} palabras y en ${segundos} s caben unas ${presupuesto(segundos, tipo)}; durará más.`] : [];
  };
  const { cierre: c, copy, escenas } = g;
  const hablantes = [...new Set(escenas.map((e) => e.hablante))];
  const limpia = (lugar: string, voz: string) => restosDe(voz, hablantes).slice(0, 1).map((r) => `${lugar}: la voz incluye «${r}», que no se debe pronunciar.`);
  return [...new Set([
    ...(orden && escenas.length > 1 && escenas[0]!.objetivo !== "gancho" ? ["Orden: la primera escena no es un gancho."] : []),
    ...(orden && escenas.length > 1 && escenas.at(-1)!.objetivo !== "oferta" ? ["Orden: la última escena no presenta la oferta."] : []),
    // El llamado lo pone el estudio, y la marca o la oferta llegan escritas de la ficha.
    ...(orden && sinTildes([...escenas.map((e) => e.voz), c.titular, c.voz].join("\n").replaceAll(brief.marca, "")) ? ["Ortografía: el guion está escrito sin tildes."] : []),
    ...g.escenas.flatMap((e) => [
      ...cabe(`Escena ${e.numero}`, e.voz, segundosPorEscena),
      ...limpia(`Escena ${e.numero}`, e.voz),
      ...revisarTexto(`Escena ${e.numero}`, e.voz, brief, fuentes),
      ...(noEsEspanol(e.queSeVe, brief.marca) ? [`Imagen ${e.numero}: la descripción no está en español.`] : []),
    ]),
    ...cabe("Cierre", c.voz, SEGUNDOS_CIERRE),
    ...limpia("Cierre", c.voz),
    ...revisarTexto("Cierre", [c.titular, c.oferta, c.detalle, c.llamado, c.voz].join("\n"), brief, fuentes),
    ...revisarTexto("Texto del anuncio", [copy.titulo, copy.textoPrincipal, copy.mensajePrecargado].join("\n"), brief, fuentes),
  ])];
}
