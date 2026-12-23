// Qué quiso decir el motor con «unsupported:».
export type Motivo = "no-canta" | "requisito" | "dudoso";

/** Pide algo concreto que no pudo cumplir; otra canción sí podría salir. */
const REQUISITO = /\bexact|\btoo (?:long|short|many|fast)|\b(?:longer|shorter|more|less) than|\bat (?:most|least)\b|\bmaximum|\bmax\b|\bup to\b|\blimit|\bspanish|\blanguage|\baccent|exact[ao]|demasiad|m[aá]xim|m[ií]nim|l[ií]mite|español|idioma|acento/i;
const SIN_HERRAMIENTA = /\b(?:no|without|lack\w*|missing)(?: [\w-]+){0,3} (?:music|singing|song|vocal|audio)[\w -]{0,30}(?:tools?|capabilit\w+|generat\w+|models?|support)\b|\bno (?:suitable |such )?tools?(?: (?:is |are )?available)?\W*$|\b(?:no|sin) [\p{L} ]{0,20}herramientas? (?:de|para) (?:m[uú]sica|cant\p{L}+|cancion\p{L}*|crear (?:m[uú]sica|canciones))/iu;
const MEDIDA = /\bseconds?\b|\bminutes?\b|\blength\b|\bduration\b|\b(?:this|that) long\b|\btempo\b|\bbpm\b|\bgenre\b|\btimings?\b|\bformat\b|\bmp3\b|segundo|minuto|duraci|g[eé]nero|formato/i;
const NO_PUEDE = /\b(?:cannot|can't|can not|unable to|not able to|do(?:es)? not|don't|doesn't) (?:sing\b|support (?:music|singing|songs?)|(?:make|create|generate|produce) (?:any |a |new )?(?:songs?|music|vocals?|singing)\b)|\b(?:music|singing|songs?|vocals?)[\w ]{0,25}(?:not|isn't|aren't|un)[ -]?(?:\w+ )?(?:available|supported|possible|enabled)\b|\bno (?:puede|puedo|s[eé]|sabe) (?:cantar|(?:crear|hacer|generar) (?:canciones|m[uú]sica))/i;

export function clasificar(motivo: string): Motivo {
  // «music: …»: el tipo de pedido no es parte del motivo.
  const m = motivo.replace(/^\s*(?:music|m[uú]sica)\s*(?::\s*|$)/i, "").trim();
  if (!m || /^(?:singing|songs?|vocals?|music|canto|canciones)\W*$/i.test(m)) return "no-canta";
  if (REQUISITO.test(m)) return "requisito";
  if (SIN_HERRAMIENTA.test(m)) return "no-canta";
  if (MEDIDA.test(m)) return "requisito";
  return NO_PUEDE.test(m) ? "no-canta" : "dudoso";
}
