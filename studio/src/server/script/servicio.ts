import { z } from "zod";
import type { Entrada } from "../../shared/engine.ts";
import { Tematica } from "../../shared/catalog.ts";
import { Guion, MAX_ESCENAS, OBJETIVOS, type Angulo, type Brief, type Escena } from "../../shared/schemas.ts";
import { ErrorDefinitivo, type Ctx, type OpcionesMotor } from "../contracts.ts";
import { avisosDeDuracion } from "./duracion.ts";
import { avisosDeEntrevista, ENTREVISTA, momentosDeEntrevista, reglasDeEntrevista } from "./entrevista.ts";
import { limpiarVoz } from "./limpieza.ts";
import { pedirJson } from "./pedir.ts";
import { promptAjuste, promptAngulos, promptGuion, promptPropio, type Contexto } from "./prompts.ts";
import { dividirTexto, normalizar, parrafosHablados, repartirMomentos } from "./reparto.ts";
import { avisosDeGuion, conTiempos, plano, revisarTexto, SEGUNDOS_POR_ESCENA } from "./revision.ts";

/** Lo que otro proceso agrega al pedido y a la revisión sin cambiar este servicio. */
interface Ampliacion<T> {
  /** Secciones para el pedido, con sus datos en bloques. */
  extra?: string;
  /** Defectos propios: también se piden corregir una vez y, si siguen, un ángulo se descarta y un guion sale con el aviso. */
  revisar?(valor: T): string[];
}
/** `tematica`: un id del catálogo o una armada por quien llama. */
export interface PedidoAngulos extends Ampliacion<Angulo> { brief: Brief; tematica: string | Tematica; evitar?: string[]; cantidad?: number }
export interface PedidoGuion extends Ampliacion<Guion> {
  brief: Brief; tematica: string | Tematica; clips: number; angulo?: Angulo; indicaciones?: string;
  /** Análisis de un anuncio ajeno, para `clonar`. */
  referencia?: unknown;
  segundosPorEscena?: number;
  /** Lo que debe durar el video, si lo escribió la persona: un guion corto también se corrige. */
  duracion?: number;
  /** Lo que el guion copia de la referencia. Se pide corregir todo; si queda algo de `graves`, el guion no se entrega. */
  comparar?(g: Guion): { graves: string[]; dudas: string[] };
}
export interface PedidoAjuste extends Ampliacion<Guion> {
  brief: Brief; guion: Guion; nota: string; segundosPorEscena?: number;
  /** Otros textos que escribió la persona, como notas anteriores; autorizan cifras. */
  fuentes?: string[];
}
export interface PedidoGuionPropio { brief: Brief; tematica: string; texto: string; clips: number; referencia?: unknown }
export interface GuionConAvisos { guion: Guion; avisos: string[] }

/** Cada método equivale a un solo pedido: basta guardar un `externalId` por trabajo para retomarlo. */
export interface ServicioGuion {
  /** Entre 3 y `cantidad` ángulos que respetan la ficha; falla si salen menos. */
  proponerAngulos(p: PedidoAngulos, opts?: OpcionesMotor): Promise<Angulo[]>;
  escribirGuion(p: PedidoGuion, opts?: OpcionesMotor): Promise<GuionConAvisos>;
  ajustarGuion(p: PedidoAjuste, opts?: OpcionesMotor): Promise<GuionConAvisos>;
  /** Conserva las palabras de `texto`; el cierre queda sin voz. */
  guionPropio(p: PedidoGuionPropio, opts?: OpcionesMotor): Promise<GuionConAvisos>;
}

const Texto = z.string().trim();
const Lleno = Texto.min(1);
const VisualIA = z.object({ objetivo: z.enum(OBJETIVOS), hablante: Texto, queSeVe: Lleno, personajes: z.array(Texto).optional() });
const TarjetaIA = z.object({ titular: Lleno, oferta: Texto, detalle: Texto, llamado: Lleno });
const BaseIA = z.object({
  titulo: Lleno, angulo: Texto, personajes: z.array(z.object({ nombre: Lleno, descripcion: Lleno })).optional(),
  copy: z.object({ titulo: Lleno, textoPrincipal: Lleno, mensajePrecargado: Texto }),
});
/** Un ángulo incompleto se descarta sin invalidar a los demás. */
const AnguloIA = z.object({ nombre: Texto, motivacion: Texto, gancho: Texto, situacion: Texto });
/** Con muchas escenas la IA pierde la cuenta por una o dos, y el guion sirve igual. */
const deTantas = <T extends z.ZodType>(e: T, n: number) =>
  (n > 15 ? z.array(e).min(n - 2).max(n + 2).meta({ minItems: n, maxItems: n }) : z.array(e).length(n));
const GuionIA = (n: number) => BaseIA.extend({ escenas: deTantas(VisualIA.extend({ voz: Lleno }), n), cierre: TarjetaIA.extend({ voz: Lleno }) });
const PropioIA = (n: number) => BaseIA.extend({ escenas: z.array(VisualIA).length(n), cierre: TarjetaIA });
const AjusteIA = BaseIA.extend({ escenas: z.array(VisualIA.extend({ voz: Texto })).min(1).max(MAX_ESCENAS), cierre: TarjetaIA.extend({ voz: Texto }) });

const clave = (t: string) => plano(t).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const fotos = (b: Brief): Entrada[] => b.fotosProducto.map((key) => ({ role: "product", key }));

/** Lo que decide el código y no la IA: numeración, tipo, llamado y voz sin acotaciones. */
function armar(ia: z.output<typeof AjusteIA>, tipo: Escena["tipo"], llamado: string, limpiar = true): Guion {
  const quien = (h: string) => ({ narrador: "Narrador", mudo: "Narrador", cancion: "Cantante", dialogo: h || "Personaje" })[tipo];
  const hablantes = ia.escenas.map((e) => e.hablante);
  const decir = (voz: string) => (limpiar ? limpiarVoz(voz, hablantes) : voz);
  return conTiempos(Guion.parse({
    ...ia,
    escenas: ia.escenas.map((e, i) => {
      const voz = decir(e.voz);
      return { ...e, voz, numero: i + 1, tipo: voz ? tipo : "mudo", hablante: quien(e.hablante) };
    }),
    cierre: { ...ia.cierre, llamado, voz: decir(ia.cierre.voz) },
  }));
}
/** Si la voz ya dice casi todas sus palabras, aunque sea con los números en letras, no se repite. */
function conBoton(voz: string, boton: string): string {
  const dichas = new Set(clave(voz).split(" ")), suyas = clave(boton).split(" ").filter((p) => p.length > 2);
  if (suyas.filter((p) => dichas.has(p)).length > suyas.length / 2) return voz;
  return `${voz.replace(/[\s,;:]+$/, "").replace(/(?<![.!?…])$/, ".")} ${boton}${/[.!?…]$/.test(boton) ? "" : "."}`;
}
/** Nombres que no casan: se le piden otra vez a la IA, pero no son un aviso para la persona. */
function elencoSuelto({ personajes, escenas }: Guion): string[] {
  if (!personajes?.length) return [];
  const nombres = new Set(personajes.map((p) => p.nombre));
  return [...new Set([
    ...escenas.flatMap((e) => e.personajes ?? []),
    ...escenas.filter((e) => e.tipo === "dialogo").map((e) => e.hablante),
  ])].filter((n) => !nombres.has(n)).map((n) => `Personajes: «${n}» no está en \`personajes\` con ese mismo nombre.`);
}
/** Al escribir desde cero todas las escenas hablan. */
const sinVoz = (g: Guion) => g.escenas.filter((e) => !e.voz).map((e) => `Escena ${e.numero}: no tiene nada que decir.`);

const ESCENA = "(?:escenas?|tomas?|clips?|planos?)";
const CANTIDAD = "(?:\\d+|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince)";
const PIDE_CANTIDAD = [
  `(?:agreg|anad|quit|elimin|borr|sac|sum|junt|une|unir|fusion|divid|separ|parte|partir|duplic|cre|insert|reduc)\\p{L}*\\s+(?:(?:a|la|las|el|los|otr[ao]s?|es[ao]s?|est[ao]s?|ultim[ao]s?|primer[ao]s?|segund[ao]|tercer[ao]?|nuev[ao]s?|mas|menos|solo|${CANTIDAD})\\s+){0,4}${ESCENA}`,
  `(?:pon|mete|inclu)\\p{L}*\\s+(?:otra|una|${CANTIDAD})\\s+(?:nuevas?\\s+)?${ESCENA}`,
  `(?<!(?:las|los|estas|esas|ultimas|primeras)\\s+)(?<!\\p{N})(?:${CANTIDAD.replace("una|", "")}|mas|menos)\\s+${ESCENA}`,
  `sin\\s+(?:la\\s+|las\\s+)?(?:ultimas?\\s+|primeras?\\s+)?escena`,
  `escena[^.;]*(?:quitala|eliminala|borrala|sacala|sobra|duplicala|dividela|una escena mas|escena extra)`,
  `(?:una|otra)\\s+escena\\s+(?:mas(?=\\s*(?:$|[.,;]|al|despues|antes|con|de|donde|para|que))|extra|adicional|nueva)`,
].map((r) => new RegExp(`(?<!\\p{L})(?:${r})`, "u"));
export const pideOtraCantidad = (nota: string) => PIDE_CANTIDAD.some((r) => r.test(plano(nota)));

const MIN_ANGULOS = 3;

/** Con un anuncio de referencia, el hilo, quién habla y el estilo salen de su análisis. */
const DeReferencia = Tematica.pick({ estructura: true, tipoEscena: true, estiloVisual: true }).partial();
const segunReferencia = (t: Tematica, referencia: unknown): Tematica => ({ ...t, ...DeReferencia.safeParse(referencia).data });

/** Un texto largo se reparte en escenas algo más largas. */
export const segundosDePropio = (clips: number) => (clips > 15 ? 5 : SEGUNDOS_POR_ESCENA);

export function crearServicioGuion(ctx: Ctx): ServicioGuion {
  const contexto = (brief: Brief): Contexto => {
    const { catalogo } = ctx.services;
    return { brief, pais: catalogo.pais(brief.pais), llamado: catalogo.llamado(brief) };
  };

  const tematicaDe = (t: string | Tematica) => (typeof t === "string" ? ctx.services.catalogo.tematica(t) : t);

  return {
    async proponerAngulos({ brief, tematica, evitar = [], cantidad = 5, extra, revisar }, opts) {
      const t = tematicaDe(tematica);
      const vistos = evitar.map(clave).filter(Boolean);
      const esNuevo = (a: Angulo, i: number, todos: Angulo[]) => {
        const nombre = clave(a.nombre), gancho = clave(a.gancho);
        return !vistos.some((v) => v === nombre || ` ${v} `.includes(` ${gancho} `))
          && todos.findIndex((b) => clave(b.nombre) === nombre || clave(b.gancho) === gancho) === i;
      };
      const defectos = (a: Angulo, i: number, todos: Angulo[]) => [
        ...(a.nombre && a.gancho && a.motivacion && a.situacion ? [] : [`Ángulo ${i + 1}: está incompleto.`]),
        ...(esNuevo(a, i, todos) ? [] : [`Ángulo ${i + 1}: «${a.nombre}» repite otro o ya se mostró.`]),
        ...revisarTexto(`Ángulo ${i + 1}`, Object.values(a).join("\n"), brief),
        ...(revisar?.(a) ?? []).map((d) => `Ángulo ${i + 1}: ${d}`),
      ];
      const { angulos } = await pedirJson(ctx, {
        ...opts,
        // Se le piden `cantidad`, pero una lista más corta no invalida lo que sí sirve.
        schema: z.object({ angulos: z.array(AnguloIA).min(1).meta({ minItems: cantidad }) }),
        prompt: promptAngulos(contexto(brief), t, cantidad, evitar.slice(-40), extra),
        // Un defecto por ángulo que falta, para que gane el intento con más ángulos útiles.
        revisar: ({ angulos }) => {
          const malos = angulos.map(defectos).filter((d) => d.length).map((d) => d.join(" "));
          const faltan = cantidad - (angulos.length - malos.length);
          return faltan <= 0 ? [] : [...malos, ...Array<string>(Math.max(0, cantidad - angulos.length)).fill(`Falta un ángulo: deben ser ${cantidad}.`)];
        },
      });
      const buenos = angulos.filter((a, i, todos) => !defectos(a, i, todos).length).slice(0, cantidad);
      const minimo = Math.min(MIN_ANGULOS, cantidad);
      if (buenos.length < minimo)
        throw new ErrorDefinitivo(`Solo ${buenos.length} de ${cantidad} ángulos respetan tu ficha y son nuevos; hacen falta ${minimo}. Agrega datos a la ficha, intenta otra vez o escribe el tuyo.`);
      return buenos;
    },

    async escribirGuion({ brief, tematica, clips, angulo, indicaciones, referencia, segundosPorEscena = SEGUNDOS_POR_ESCENA, duracion, extra, revisar: propios, comparar }, opts) {
      const t = segunReferencia(tematicaDe(tematica), referencia);
      const revision = { segundosPorEscena, fuentes: [indicaciones ?? ""] };
      const entrevista = t.id === ENTREVISTA && !referencia;
      const { llamado } = contexto(brief);
      const montar = (ia: z.output<typeof AjusteIA>) => {
        const g = armar(ia, t.tipoEscena, llamado);
        // Un botón a medida se dice igual que se escribe. En una canción, la letra manda.
        return brief.cierre?.boton && t.tipoEscena !== "cancion" && g.cierre.voz ? conTiempos({ ...g, cierre: { ...g.cierre, voz: conBoton(g.cierre.voz, llamado) } }) : g;
      };
      const revisar = (g: Guion) => [...sinVoz(g), ...(comparar?.(g).dudas ?? []), ...avisosDeGuion(g, brief, revision), ...(duracion ? avisosDeDuracion(g, duracion) : []), ...(entrevista ? avisosDeEntrevista(g) : []), ...(propios?.(g) ?? [])];
      const ia = await pedirJson(ctx, {
        ...opts,
        schema: GuionIA(clips),
        prompt: promptGuion(contexto(brief), {
          tematica: t, momentos: (entrevista ? momentosDeEntrevista : repartirMomentos)(t.estructura, clips), segundos: segundosPorEscena, duracion, angulo, indicaciones, referencia,
          extra: [entrevista && reglasDeEntrevista(clips), extra].filter(Boolean).join("\n\n"),
        }),
        inputs: fotos(brief),
        revisar: (ia) => { const g = montar(ia); return [...revisar(g), ...elencoSuelto(g)]; },
        impedir: comparar && ((g) => comparar(armar(g, t.tipoEscena, llamado)).graves),
      });
      const guion = montar({ ...ia, angulo: ia.angulo || angulo?.nombre || "" });
      return { guion, avisos: revisar(guion) };
    },

    async ajustarGuion({ brief, guion, nota, segundosPorEscena = SEGUNDOS_POR_ESCENA, fuentes = [], extra, revisar: propios }, opts) {
      const tipo = guion.escenas.find((e) => e.tipo !== "mudo")?.tipo ?? "narrador";
      const revision = { segundosPorEscena, fuentes: [nota, ...fuentes] };
      const avisosDe = (g: Guion) => [...avisosDeGuion(g, brief, revision), ...(propios?.(g) ?? [])];
      // Lo que la persona ya tenía no se corrige sin que lo pida.
      const previos = new Set(avisosDe(guion));
      const { llamado } = contexto(brief);
      const antes = guion.escenas.length;
      const revisar = (g: Guion) => [
        ...(g.escenas.length === antes || pideOtraCantidad(nota) ? [] : [`Orden: el guion pasó de ${antes} a ${g.escenas.length} escenas sin que la nota lo pida.`]),
        ...avisosDe(g),
      ];
      const ia = await pedirJson(ctx, {
        ...opts,
        schema: AjusteIA,
        prompt: promptAjuste(contexto(brief), guion, nota, tipo, segundosPorEscena, extra),
        inputs: fotos(brief),
        revisar: (g) => revisar(armar(g, tipo, llamado)).filter((a) => !previos.has(a)),
      });
      const nuevo = armar(ia, tipo, llamado);
      return { guion: nuevo, avisos: revisar(nuevo) };
    },

    async guionPropio({ brief, tematica, texto, clips, referencia }, opts) {
      const t = segunReferencia(ctx.services.catalogo.tematica(tematica), referencia);
      const voces = dividirTexto(texto, clips);
      if (!voces.length) throw new ErrorDefinitivo("El guion propio está vacío.");
      if (normalizar(voces.join(" ")) !== normalizar(parrafosHablados(texto).join(" "))) throw new ErrorDefinitivo("No se pudo dividir el guion sin cambiar sus palabras.");
      // La voz no se toma de la IA, así no puede cambiarla.
      const conVoz = (ia: z.output<ReturnType<typeof PropioIA>>) => armar({
        ...ia, escenas: ia.escenas.map((e, i) => ({ ...e, voz: voces[i]! })), cierre: { ...ia.cierre, voz: "" },
      }, t.tipoEscena, contexto(brief).llamado, false);
      const revision = { fuentes: [texto], orden: false, segundosPorEscena: segundosDePropio(clips) };
      const ia = await pedirJson(ctx, {
        ...opts,
        schema: PropioIA(voces.length),
        prompt: promptPropio(contexto(brief), t, voces, repartirMomentos(t.estructura, voces.length)),
        inputs: fotos(brief),
        // Los avisos de las escenas son sobre el texto del vendedor; la IA no puede corregirlos.
        revisar: (ia) => { const g = conVoz(ia); return [...avisosDeGuion(g, brief, revision).filter((a) => !a.startsWith("Escena ")), ...elencoSuelto(g)]; },
      });
      const guion = conVoz(ia);
      const avisos = avisosDeGuion(guion, brief, revision);
      if (voces.length !== clips)
        avisos.unshift(`Pediste ${clips} escenas y tu texto se dividió en ${voces.length}${voces.length > clips ? " por sus líneas en blanco o títulos" : ": es muy corto para más"}.`);
      return { guion, avisos };
    },
  };
}
