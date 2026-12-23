// Qué puede decir un rótulo: cifras enteras, y solo lo que ya dicen la voz de su escena o la ficha.
import type { Brief } from "../../../shared/schemas.ts";
import { CIFRA } from "../../audio/fidelidad.ts";
import { limpiar } from "../../montage/dibujo.ts";
import { plano } from "../../script/revision.ts";

/** Un punto, una coma o un guion entre dígitos son parte de la cifra; el punto de una abreviatura tampoco termina la frase. */
const SEPARADOR = /(?:[;!?¿¡…()«»"\n]|(?<!\d)[:—–]|[:—–](?!\d)|,(?!\d)|(?<!\d),|(?<!(?<!\p{L})(?:s\/|bs|us|aprox|sr|sra|dr|dra|av|ud|uds))\.(?!\d))+/iu;
export const trozos = (t: string) => t.split("\n").flatMap((l) => limpiar(l).split(SEPARADOR)).map((x) => x.trim()).filter(Boolean);

const MONEDA = /^(?:s\/\.?|\p{L}{0,2}\$|bs\.?|€|usd)$/iu;
const limpia = (p: string) => plano(p).replace(/^[^\p{L}\p{N}$€]+|[^\p{L}\p{N}$€/%]+$/gu, "");
export const esCifra = (p: string) => MONEDA.test(p) || (CIFRA.test(limpia(p)) && !/^(?:un[oa]?s?|sol|punto|coma)$/.test(limpia(p)));

/** No aportan ninguna afirmación. */
const VACIAS = new Set("a al ante aqui asi aun con como cual cuando de del desde donde e el ella ellos en entre es esa ese eso esta este esto estas estos fue ha hacia hasta hay la las le les lo los me mi mis muy nos o para pero por porque pues que quien se segun ser si sobre son su sus tan te ti tu tus u un una unas unos uno y ya yo".split(" "));
const NIEGA = /^(?:no|ni|nunca|jamas|tampoco|sin|nada|nadie|ningun[ao]?)$/;
const TERMINACION = /^(\p{L}{3,}?)(?:[ai]d[oa]s?|[ei]?[aeo]?[ns]do|ar|er|ir|[aeio]n|[aei]?mos|aba[ns]?|ia[ns]?|aste|iste|aron|ieron|[aeo]s|[aeo]|s)$/u;
/** Junta "mezclas" con "mezclar" y "rápido" con "rápidas", pero no "compra" con "comprobado". */
const raiz = (p: string) => TERMINACION.exec(p)?.[1] ?? p;
const palabrasDe = (t: string) => t.split(/\s+/).map(limpia).filter(Boolean);

function loDice(texto: string, fuente: string, marca: Set<string>): boolean {
  const p = palabrasDe(texto), partes = trozos(fuente).map(palabrasDe);
  // Una cifra vale con lo que la sigue: de "30 soles" no sale "30 días", ni de "99 con 90" sale "99".
  if (!p.every((x, i) => !esCifra(x) || partes.some((q) => q.some((y, j) => x === y && p[i + 1] === q[j + 1])))) return false;
  const contenido = p.filter((x) => !VACIAS.has(x) && !NIEGA.test(x) && !esCifra(x) && !marca.has(x)).map(raiz);
  const suyas = partes.filter((q) => q.some((x) => contenido.includes(raiz(x))));
  if (!contenido.every((c) => suyas.some((q) => q.some((x) => raiz(x) === c)))) return false;
  return p.some((x) => NIEGA.test(x)) === suyas.some((q) => q.some((x) => NIEGA.test(x)));
}

/** true si una sola fuente dice todo el texto: con palabras sueltas de varias se podría armar una promesa nueva. */
export function respaldado(texto: string, voz: string, brief: Brief, fuentes: string[]): boolean {
  const marca = new Set(palabrasDe(brief.marca));
  return [voz, brief.queVende, brief.publico, brief.dolor, brief.oferta, brief.mostrarPrecio ? brief.precio : "", ...brief.beneficios, ...brief.comoFunciona.split("\n"), ...fuentes]
    .some((f) => loDice(texto, f, marca));
}
