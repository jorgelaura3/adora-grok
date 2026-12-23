// Primer filtro del texto. Un patrón no entiende todo: si hay duda se pide la edad, y la revisión de la imagen decide siempre.
const plano = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const MENORES = ["un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece", "catorce", "quince", "dieciseis", "diecisiete"];
const DECENAS = "treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa";
const NUMERO = `(?:\\d{1,2}|dieciocho|diecinueve|veint\\w+|(?:${DECENAS})(?: y \\w+)?|${MENORES.join("|")})`;
const RANGO = `(?<![\\d.])(${NUMERO})(?:\\s*(?:a|o|y|-|–)\\s*${NUMERO})?`;
const UNIDAD = "\\s*(?:anos|anitos|years? old|y\\.?o\\b)";
const FIN = "(?=\\s*(?:$|[.,;)](?!\\d)|(?:con|y|que|pero|como|en)\\b))";
const EDAD = new RegExp(`${RANGO}${UNIDAD}`, "g");
/** «mujer de 17», «que parezca de 15», «edad: 16»: sin decir «años» pero sin duda. */
const EDAD_DIRECTA = new RegExp(`\\b(?:edad\\W+(?:de )?|(?:aparent\\w+|parec\\w+|parezca)\\s+(?:de |unos )*|rejuvenec\\w+ (?:hasta |a )*(?:los )?|(?:chic[oa]|joven|muchach[oa]|mujer|hombre|varon|persona|senora?) (?:de |unos )+)${RANGO}${FIN}`, "g");
/** «tiktoker de 16»: puede ser otra cosa. */
const EDAD_SUELTA = new RegExp(`\\b(?:de|of|unos) (?:unos )?${RANGO}${FIN}`, "g");
const valor = (s: string) => (/^\d/.test(s) ? Number(s) : MENORES.indexOf(s) + 1 || 18);

const CENTRO = "(?:primaria|secundaria|preparatoria|prepa|colegio)";
const MENOR = new RegExp(`\\b(?:nin[oa]s?|ninit[oa]s?|bebes?|infantes?|puber(?:es)?|(?:pre)?adolescentes?|quinceaner[oa]s?|colegial(?:as?|es)?|nen[ea]s?|escuincles?|chamac[oa]s?|chibol[oa]s?|pib[ea]s?|chiquill[oa]s?|muchachit[oa]s?|jovencit[oa]s?|menor(?:es)? de edad|(?:alumn[oa]|estudiante)s?(?: \\w+){0,3} ${CENTRO}|(?:chic[oa]|joven|muchach[oa]) de ${CENTRO}|teens?|teenagers?|teenage|child|children|kids?|toddlers?|(?:un|una) (?:menor|escolar)(?! de)|^(?:menor|escolar))\\b`, "g");
const BAJO_18 = /\b(?:menor(?:es)?|menos) de (?:1[0-8]|dieciocho)\b/g;

const FAMILIAR = "(?:hij[oa]s?|nin[oa]s?|bebes?|niet[oa]s?|sobrin[oa]s?|herman[oa]s?|alumn[oa]s?|pacientes?)";
/** «con su hijo», «madre de dos hijas»: el familiar acompaña a la persona pedida. En «mi hija», es ella. */
const ACOMPANANTE = `\\b(?:con|su|sus|de|para|a|tiene|cria|cuida|dos|tres|cuatro) (?:\\w+ ){0,2}${FAMILIAR}`;
const EDAD_AJENA = new RegExp(`${ACOMPANANTE}(?: \\w+)?(?: de| tienen?| con)* $`);
const MENOR_AJENO = new RegExp([
  `${ACOMPANANTE} $`,
  "\\bcon (?:(?:su|sus|un|una|dos|tres) )?$",
  "\\b(?:atiende[nr]?|cuida\\w*|ensena a|educa|entrena a?|venden?|cria) (?:\\w+ ){0,2}$",
  "\\b(?:mama|madre|papa|padre|abuel[oa]|ti[oa]|maestr[oa]|profesora?|docente|pediatra|doctora?|medic[oa]|enfermer[oa]|psicolog[oa]|entrenadora?|niner[oa]|vendedora?|vende\\w*|trabaja|tienda|marca|publico|clientes?)\\b[^.;,]*\\b(?:de|con|para|a) (?:\\w+ ){0,2}$",
].join("|"));
/** «cara de niña», «parecida a su hija»: ahí el menor sí describe a la persona. */
const APARIENCIA = /\b(?:parec\w*|parezca|aparent\w*|(?:cara|rostro|aspecto|apariencia|aire|look|pinta|cuerpo|uniforme) de)\b[^.;,]*$/;
const NEGADO = /\b(?:no|sin|nunca|ni|nada|evita\w*)(?: (?:que |se )*(?:parezca|sea|aparente|vea|quiero|muestr\w+|pong\w+|incluy\w+))?(?: (?:de|a|como|un|una))* $/;
/** Años que no son la edad de nadie. */
const ANTES_NO_EDAD = /\b(?:hace|lleva|llevo|durante|por|desde (?:los|sus)|(?:empresa|negocio|marca|tienda|relacion)(?: de| tiene| con)+)\s*(?:mas de |casi |unos )?$/;
const DESPUES_NO_EDAD = /^\s*(?:de (?:experiencia|trayectoria|carrera|trabajo|oficio|servicio|antiguedad|profesion|docencia|practica|matrimonio|casad\w+|uso|garantia)|casad[oa]|mas\b|menos\b|menor\b|mayor\b|atras\b)/;
/** «con 12 años en la cocina»: antigüedad o edad. */
const QUIZA_ANTIGUEDAD = /^\s*(?:de|en|\w+ndo)\b/;

interface Edad { texto: string; menor: boolean; firme: boolean }

function edades(t: string): Edad[] {
  const lista: Edad[] = [];
  const buscar = (patron: RegExp, firme: boolean) => {
    for (const m of t.matchAll(patron)) {
      const inicio = m.index + m[0].indexOf(m[1]!);
      const antes = t.slice(0, inicio), despues = t.slice(m.index + m[0].length);
      if (NEGADO.test(antes) || ANTES_NO_EDAD.test(antes) || DESPUES_NO_EDAD.test(despues)) continue;
      if (EDAD_AJENA.test(antes) && !APARIENCIA.test(antes)) continue;
      if (/\b(?:menor(?:es)?|menos) de $/.test(antes)) continue;
      const quiza = patron === EDAD && /\bcon $/.test(antes) && QUIZA_ANTIGUEDAD.test(despues);
      const texto = m[0].slice(m[0].indexOf(m[1]!)).replace(new RegExp(`${UNIDAD}$`), "").trim();
      lista.push({ texto, menor: valor(m[1]!) < 18, firme: firme && !quiza });
    }
  };
  buscar(EDAD, true);
  buscar(EDAD_DIRECTA, true);
  buscar(EDAD_SUELTA, false);
  return lista;
}

/** Edad adulta que dice el texto, p. ej. «30 a 40 años». */
export function edadAdulta(texto: string): string | null {
  const e = edades(plano(texto)).find((x) => !x.menor);
  return e ? `${e.texto} años` : null;
}
/** Manda la nota más nueva que diga una edad; después, la descripción. */
export const edadPedida = (descripcion: string, notas: string[]) =>
  [...notas].reverse().concat(descripcion).map(edadAdulta).find((e) => e !== null) ?? "25 años o más";

/** «parecida a Nombre». La mayúscula separa un nombre de «parecida a mi clienta». */
const PARECIDO = /(?:(?:[Pp]arecid[oa]s? a|se pare(?:zca|ce) a|[Ii]gual(?:it[oa])? (?:a|que)|[Ii]d[eé]ntic[oa] a|[Dd]oble de|[Cc]lon de)\s+(?:la |el )?(?:actriz |actor |cantante |futbolista |influencer )?(?!Opci[oó]n|Sra?\b|Señora?\b)\p{Lu}\p{Ll}+|[Cc]ara de\s+\p{Lu}\p{Ll}+\s+\p{Lu}\p{Ll}+)/u;

export const SOLO_ADULTOS = "Solo se crean personas adultas. Describe a alguien de 18 años o más";
export const PIDE_EDAD = "Solo se crean personas adultas y el texto deja dudas. Indica la edad de la persona, por ejemplo «mujer de 30 años»";

/** Mensaje para quien lo pidió, o null si el texto sirve. */
export function problemaDePersona(texto: string): string | null {
  const t = plano(texto);
  const lista = edades(t);
  if (lista.some((e) => e.menor && e.firme) || [...t.matchAll(BAJO_18)].some((m) => !NEGADO.test(t.slice(0, m.index)))) return SOLO_ADULTOS;
  const dudaEnPalabras = [...t.matchAll(MENOR)].some((m) => {
    const antes = t.slice(0, m.index);
    return !NEGADO.test(antes) && (APARIENCIA.test(antes) || !MENOR_AJENO.test(antes));
  });
  // Una edad adulta dicha con claridad resuelve la duda.
  if ((dudaEnPalabras || lista.some((e) => e.menor)) && !lista.some((e) => !e.menor)) return PIDE_EDAD;
  if (PARECIDO.test(texto)) return "No se puede imitar a una persona real por su nombre. Describe sus rasgos sin nombrar a nadie";
  return null;
}
