// Quita de un texto lo que no se pronuncia: acotaciones, nombres de quien habla y emojis.
export const EMOJI = /[\u{1F1E6}-\u{1F1FF}]|(?![©®™])\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}\u{FE0F}\u{200D}\u{20E3}]/gu;

/** Solo entre signos y con estas palabras se da por seguro que es una indicación y no parte del texto. */
const INDICACION = /^(?:(?:con |en |de )?(?:suspir|r[ií]e|risa|r[ií]sas|pausa|silencio|susurr|m[uú]sica|sonido|efecto|grit|llor|sonr[ií]|voz|tono|mira|se[ñn]ala|aplaus|emocionad|sorprendid|feliz|triste|seri[oa]\b|enojad|asombrad|canta|coro\b|narrador|off\b|fuera de c[aá]mara|a c[aá]mara|corte\b|plano\b|zoom|\d+(?:[.,]\d+)?\s*(?:s|seg|segundos)\b))/iu;
const ENTRE_SIGNOS = /\[([^\][]*)\]|\(([^()]*)\)|\*([^*]+)\*/g;
const ROLES = "narradora?|narrador|voz(?: en off)?|off|locutora?|entrevistadora?|clienta?|cliente|presentadora?|personaje|cantante|coro";
const escapar = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const etiquetaDe = (nombres: string[]) => {
  const n = nombres.map((x) => x.trim()).filter(Boolean).map(escapar);
  return `(?:${[ROLES, ...n].join("|")}|(?:escena|toma|plano|clip)\\s*\\d+)(?:\\s*\\([^)]*\\))?\\s*:`;
};

/** Limpia lo seguro; lo dudoso se queda y lo señala `restosDe`. */
export function limpiarVoz(voz: string, hablantes: string[] = []): string {
  const etiqueta = new RegExp(`^(?:[-–—]\\s*)?${etiquetaDe(hablantes)}\\s*`, "iu");
  let t = voz.replace(EMOJI, "").replace(ENTRE_SIGNOS, (todo, a, b, c) => (INDICACION.test((a ?? b ?? c).trim()) ? " " : c ?? todo));
  t = t.replace(/\s+/g, " ").trim().replace(/^[-–—]\s+/, "");
  while (etiqueta.test(t)) t = t.replace(etiqueta, "");
  t = t.replace(/\s+([,.;:!?…])/g, "$1").trim();
  if (!/[\p{L}\p{N}]/u.test(t)) return "";
  return t === voz.trim() ? t : t.replace(/^[¿¡"«]*\p{Ll}/u, (x) => x.toUpperCase());
}

/** Lo que queda en una voz y no debería pronunciarse. */
export function restosDe(voz: string, hablantes: string[] = []): string[] {
  const sobra = [...voz.matchAll(/\[[^\]]*\]?|\([^)]*\)?|[{}<>*]/g)].map((m) => m[0]);
  const nombre = new RegExp(`(?<![\\p{L}\\p{N}])${etiquetaDe(hablantes)}`, "iu").exec(voz)?.[0];
  return [...sobra, ...(nombre ? [nombre] : []), ...(voz.match(EMOJI) ?? [])];
}
