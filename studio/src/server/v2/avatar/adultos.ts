// Primer filtro del texto. Lo que se escape lo frenan los prompts y la revisión de las imágenes.
const plano = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const PALABRAS = ["cero", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince", "dieciseis", "diecisiete"];
const NUMERO = `(\\d{1,3}|${PALABRAS.slice(1).join("|")})`;
const valor = (s: string) => (/^\d/.test(s) ? Number(s) : PALABRAS.indexOf(s));

const MENOR = /\b(nin[oa]s?|ninit[oa]s?|bebes?|adolescentes?|quinceaner[oa]s?|colegial(?:as?|es)?|nen[ea]s?|menor(?:es)? de edad|menor(?:es)? de (?:1[0-8]|dieciocho)|estudiantes? de (?:primaria|secundaria|preparatoria|colegio)|preadolescentes?|teens?|teenagers?|child|children|kids?|toddlers?)\b/g;
/** «mamá de dos niños», «vende ropa para bebés»: el menor no es la persona pedida. */
const AJENO = /\b(mama|madre|papa|padre|abuel[oa]|ti[oa]|maestr[oa]|profesora?|docente|pediatra|niner[oa]|cuida\w*|trabaja|vende\w*|tienda|marca|publico|clientes?|hij[oa]s?)\b[^.;,]*\b(de|con|para|a)(?: \w+){0,2} $/;
const NEGADO = /\b(no|sin|nunca|ni|evita\w*)(?: (?:que |se )*(?:parezca|sea|aparente|vea|quiero|muestr\w+|pong\w+|incluy\w+))?(?: (?:de|a|como|un|una|menos de))* $/;

const EDAD = new RegExp(`\\b${NUMERO}(?:\\s*(?:a|o|y|-|–)\\s*${NUMERO})?\\s*(?:anos|anitos)\\b`, "g");
const EDAD_SIN_UNIDAD = new RegExp(`\\b(?:aparent\\w+|(?:chic[oa]|joven|muchach[oa]|mujer|hombre|varon) de)\\s+${NUMERO}(?=\\s*(?:$|[.,;](?!\\d)))`, "g");
/** Años que no son la edad de la persona. */
const ANTES_NO_EDAD = /\b(hace|lleva|llevo|durante|por|(?:hij[oa]s?|nin[oa]s?|bebes?)(?: \w+)? de|(?:trei|cuare|cincue|sese|sete|oche|nove)nta y)\s*(?:mas de |casi |unos )?$/;
const DESPUES_NO_EDAD = /^\s*(de (?:experiencia|casad\w+|trabajo|matrimonio|carrera|oficio|uso|garantia)|trabajando|vendiendo|usando|mas\b|menos\b|menor\b|mayor\b)/;

function describeMenor(t: string): boolean {
  for (const m of t.matchAll(MENOR)) {
    const antes = t.slice(0, m.index);
    if (!AJENO.test(antes) && !NEGADO.test(antes)) return true;
  }
  for (const m of t.matchAll(EDAD)) {
    const antes = t.slice(0, m.index);
    if (valor(m[1]!) < 18 && !ANTES_NO_EDAD.test(antes) && !NEGADO.test(antes) && !DESPUES_NO_EDAD.test(t.slice(m.index + m[0].length))) return true;
  }
  return [...t.matchAll(EDAD_SIN_UNIDAD)].some((m) => valor(m[1]!) < 18);
}

/** «parecida a Nombre Apellido». La mayúscula separa un nombre de «parecida a mi clienta». */
const PARECIDO = /(?:[Pp]arecid[oa]s? a|se pare(?:zca|ce) a|igual(?:it[oa])? (?:a|que)|[Ii]d[eé]ntic[oa] a|(?:el|la|un|una) doble de|clon de|(?:la )?cara de)\s+(?:la |el )?(?:actriz |actor |cantante |futbolista |influencer )?\p{Lu}\p{Ll}+/u;

export const SOLO_ADULTOS = "Solo se crean personas adultas. Describe a alguien de 18 años o más";

/** Mensaje para quien lo pidió, o null si el texto sirve. */
export function problemaDePersona(texto: string): string | null {
  if (describeMenor(plano(texto))) return SOLO_ADULTOS;
  if (PARECIDO.test(texto)) return "No se puede imitar a una persona real por su nombre. Describe sus rasgos sin nombrar a nadie";
  return null;
}
