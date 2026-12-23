// Reconoce una marca o un nombre propio como lo escribiría cualquiera: sin tilde, junto, con guion, en un enlace o con #.
import { ENLACES, forma, tokens, type Token } from "./palabras.ts";
import { plano } from "../script/revision.ts";

/** Donde se vende o se escribe; nombrarlas no es copiar la marca de nadie. */
const PLATAFORMAS = new Set("whatsapp whatsappbusiness instagram facebook messenger tiktok youtube google telegram mercadolibre amazon shopify meta yape plin visa mastercard nequi oxxo".split(" "));
/** Palabras corrientes que también son marcas: cuentan solo si parecen un nombre. */
const CORRIENTES = new Set((
  "sol luna vida vital hogar agua luz claro tierra mar cielo aire fuego flor rosa amor paz oro plata perla corona reina rey rayo trebol dia noche natural natura nature fresco fresca puro pura limpio limpia suave ideal gloria victoria alegria estrella mundo casa "
  + "familia movistar siempre libre libres oferta plaza real dulce sabor salud bella bello belleza activo activa max plus pro nova gol eco bio kids smart home fresh clean life happy nido campo norte sur tigre leon aguila toro lobo puma jaguar"
).split(" "));
const DOMINIO = /\.(?:com|net|org|shop|store|online|pe|mx|co|ec|bo|cl|ar|es|io|app)(?:\.[a-z]{2})?(?:\/.*)?$/i;

const junta = (ts: Token[]) => ts.map((t) => forma(t.crudo)).join("");
const mayuscula = /\p{Lu}/u;

export interface Hallazgo { desde: number; hasta: number }
/** `alInicio`: una palabra corriente al empezar una frase lleva mayúscula igual; false = ahí no se toma por nombre. */
export function buscarNombre(texto: string, nombre: string, { alInicio = true, propio = false } = {}): Hallazgo[] {
  const partes = tokens(nombre.trim().replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").replace(DOMINIO, ""));
  const clave = junta(partes);
  if (clave.length < 2 || PLATAFORMAS.has(clave)) return [];
  const p = plano(partes[0]!.crudo);
  const ambiguo = partes.length === 1 && (propio || clave.length <= 3 || CORRIENTES.has(p) || ENLACES.has(forma(p)));
  const t = tokens(texto);
  const salida: Hallazgo[] = [];
  for (let i = 0; i < t.length; i++) {
    let junto = "";
    for (let k = i; k < t.length && junto.length < clave.length + 1; k++) {
      // Entre las partes de un nombre solo caben un espacio o un signo de unión.
      if (k > i && !/^(?:\s+|\s?[-_.&'’·]\s?)$/u.test(texto.slice(t[k - 1]!.hasta, t[k]!.desde))) break;
      junto += forma(t[k]!.crudo);
      const { desde } = t[i]!, { hasta } = t[k]!;
      const signo = texto[desde - 1] ?? "";
      const enlace = /[#@]/.test(signo) || /^\.(?:com|net|org|shop|store|online|pe|mx|co|ec|bo|cl|ar|es|io|app)(?![\p{L}\p{N}])/iu.test(texto.slice(hasta));
      const igual = junto === clave || (clave.length >= 5 && (junto === `${clave}s` || (enlace && junto.startsWith(clave))));
      if (!igual) continue;
      const escrito = texto.slice(desde, hasta);
      if (ambiguo && !enlace) {
        if (!mayuscula.test(escrito)) continue;
        const empieza = /(?:^|[.!?…:\n«"“¿¡])\s*$/u.test(texto.slice(0, desde));
        const sigla = escrito.length > 1 && escrito === escrito.toUpperCase();
        if (empieza && !alInicio && !sigla) continue;
      }
      // Un enlace o una etiqueta se toma entero.
      const cola = enlace ? DOMINIO_AL_INICIO.exec(texto.slice(hasta))?.[0].length ?? 0 : 0;
      salida.push({ desde: /[#@]/.test(signo) ? desde - 1 : desde, hasta: hasta + cola });
      i = k;
      break;
    }
  }
  return salida;
}
const DOMINIO_AL_INICIO = /^\.(?:com|net|org|shop|store|online|pe|mx|co|ec|bo|cl|ar|es|io|app)(?:\.[a-z]{2}(?![a-z]))?(?:\/\S*)?/i;
