// Lo que se le pide al motor: una sola canción con toda la letra.
import type { PedidoMusica } from "../../shared/engine.ts";
import type { Tematica } from "../../shared/catalog.ts";
import { ErrorDefinitivo, type Ctx } from "../contracts.ts";
import { letras, palabrasDe } from "../audio/texto.ts";
import { PALABRAS_CANTADAS_POR_SEGUNDO } from "../script/revision.ts";

/** Un tramo de la canción: una escena o el cierre. Con `texto` vacío suena solo la música. */
export interface Seccion { id: string; texto: string; coro?: boolean }
export interface PedidoCancion {
  /** En orden. La última es siempre la tarjeta final. */
  secciones: Seccion[];
  tematica: string;
  /** Id de la voz del catálogo: da el tono de quien canta. */
  voz: string; pais: string;
  /** Preferencias del vendedor; de aquí solo se toma el género musical. */
  indicaciones?: string;
  motor?: string;
}

export const ENTRADA = 2;
/** Música después del último verso. Si la tarjeta no se canta, debe dar tiempo a leerla. */
const salidaDe = (secciones: Seccion[]) => (secciones.at(-1)!.texto ? 2 : 4);

const GENERO = /(?<![\p{L}])(cumbia|salsa|bachata|merengue|vallenato|reguet[oó]n|pop|rock|balada|bolero|ranchera|corrido|huayno|folclore|folk|rap|trap|electr[oó]nica|ac[uú]stic[ao]|jazz|marinera|tango)(?![\p{L}])/giu;
/** El género que pide el vendedor; nada más de su texto llega aquí, p. ej. el nombre de un artista. */
export function generoDe(indicaciones = ""): string | undefined {
  for (const m of indicaciones.matchAll(GENERO))
    if (!/(?<!\p{L})(?:no|sin|nada de|evita\p{L}*|ni|nunca)\s+(?:\p{L}+\s+){0,2}$/iu.test(indicaciones.slice(0, m.index))) return m[1]!.toLowerCase();
}

/** Una línea por verso, según los signos. No cambia ninguna palabra. */
export function versos(texto: string): string {
  const salida: string[] = [];
  for (const p of texto.trim().split(/(?<=[.,;:!?…]["”»)]*)\s+/)) {
    const previo = salida.at(-1);
    if (previo && (palabrasDe(p).length < 2 || palabrasDe(previo).length < 2)) salida[salida.length - 1] = `${previo} ${p}`;
    else salida.push(p);
  }
  return salida.join("\n");
}

export function segundosDe(secciones: Seccion[]): number {
  const canto = secciones.reduce((s, x, i) => s + (x.texto || i < secciones.length - 1 ? Math.max(3, palabrasDe(x.texto).length / PALABRAS_CANTADAS_POR_SEGUNDO) : 0), 0);
  return Math.ceil(ENTRADA + canto + salidaDe(secciones));
}

export function pedidoMusica(ctx: Ctx, { secciones, tematica, voz, pais, indicaciones }: PedidoCancion): PedidoMusica {
  const { catalogo } = ctx.services;
  const cantadas = secciones.filter((s) => letras(s.texto));
  if (!cantadas.length) throw new ErrorDefinitivo("La canción no tiene letra.");
  const v = catalogo.todo.voces.find((x) => x.id === voz);
  if (!v) throw new ErrorDefinitivo(`No existe la voz «${voz}».`);
  const t: Tematica = catalogo.tematica(tematica), p = catalogo.pais(pais);
  const coros = cantadas.flatMap((s, i) => (s.coro ? [i + 1] : []));
  const genero = generoDe(indicaciones);
  const salida = salidaDe(secciones);
  return {
    kind: "music", language: p.idioma, seconds: segundosDe(secciones),
    lyrics: cantadas.map((s) => versos(s.texto)).join("\n\n"),
    prompt: [
      `Canción original para un anuncio corto. ${t.resumen}`,
      `Género: ${genero ?? "pop alegre y fácil de recordar"}. Un solo cantante de principio a fin. ${v.prompt} Español ${p.habla}, con dicción muy clara y la voz por delante de los instrumentos.`,
      `La letra tiene ${cantadas.length} bloques separados por una línea en blanco. Cántalos en ese orden, con una pausa breve entre uno y otro.${coros.length ? ` ${coros.length > 1 ? `Los bloques ${coros.join(" y ")} son el coro y comparten melodía` : `El bloque ${coros[0]} es el coro`}: más enérgico y pegadizo.` : ""}`,
      "Canta la letra tal cual: no agregues, quites, cambies ni repitas palabras.",
      `Empieza con ${ENTRADA} segundos de música sin voz y termina con ${salida} segundos de música sin voz y un final limpio.`,
      "Composición nueva: inventa la melodía. No imites la voz ni el estilo de ningún artista, ni una canción que ya exista.",
    ].join("\n"),
  };
}
