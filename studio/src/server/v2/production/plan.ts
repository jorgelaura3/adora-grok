// Decide qué se filma para un guion. No crea nada: el mismo guion da siempre el mismo plan, y de él sale también la estimación.
import type { Aspecto } from "../../../shared/engine.ts";
import type { Escena, Guion } from "../../../shared/schemas.ts";
import type { EscenaVisual } from "../../scenes/tipos.ts";
import { palabras } from "../../script/reparto.ts";
import { PALABRAS_POR_SEGUNDO } from "../../script/revision.ts";
import { ACCION, ACCION_MODA, CAMARA, CAMARA_MODA, DEMOSTRACION, ESTUDIO, HUMOR, LUGARES, RINCONES } from "./planos.ts";

export const FORMATOS_PERSONAS = ["ugc-con-producto", "ugc-sin-producto", "pantalla-dividida", "moda", "voz-en-off", "podcast", "dualcast", "sketch"] as const;
export type FormatoPersonas = (typeof FORMATOS_PERSONAS)[number];
export type Quien = "A" | "B";
export const CIERRE = "cierre";

/** Un clip en el que alguien habla. Su sonido puede seguir en la escena siguiente y en la tarjeta final. */
export interface Habla { numero: number; quien: Quien; tramos: { id: string; texto: string }[] }
export interface Toma {
  /** Escena del guion. */
  numero: number; segundos: number;
  /** Visuales que se ven, de arriba abajo. Dos = pantalla dividida. */
  cuadros: number[];
}
export interface PlanVideo {
  /** El guion que se filma: el mismo, con las frases largas partidas en dos escenas. */
  guion: Guion;
  aspecto: Aspecto;
  /** Los que pasan del número de escenas son tomas de apoyo. */
  visuales: (EscenaVisual & { quien?: Quien; nombre?: string })[];
  hablas: Habla[]; tomas: Toma[];
  /** Una por persona: así toda su voz sale de un solo pedido. */
  narraciones: { quien: Quien; partes: { id: string; texto: string }[] }[];
  /** true si el sonido es solo narración y no sale de los clips. */
  narrado: boolean;
}

/** Un clip más largo puede llegar recortado, y con él la frase. */
export const MAX_HABLA = 8;
const SEGUNDOS_MUDA = 3;
const SEGUNDOS_REACCION = 5;

export interface PlanoPropio { encuadre: string; movimiento: string }
/** Encuadres en los que no se ven los labios de quien habla. */
const SIN_CARA = /detalle|macro|cenital|desde arriba|de espaldas|por encima del hombro|\bmanos\b/i;

export const seDice = (t: string) => palabras(t).length > 0;
const duracion = (t: string) => palabras(t).length / PALABRAS_POR_SEGUNDO + 0.5;
const frase = (t: string) => { const x = t.trim().replace(/[\s.]+$/, ""); return x && `${x}.`; };
const texto = (...partes: (string | false | undefined)[]) => partes.filter(Boolean).join(" ");
const turno = <T>(lista: T[], i: number) => lista[i % lista.length]!;

export const hablantes = (g: Guion) => [...new Set(g.escenas.filter((e) => seDice(e.voz)).map((e) => e.hablante.trim()))];

export type Letras = Record<string, Quien>;
/**
 * Una letra por nombre para todos los guiones: la misma persona no cambia de cara ni de voz entre videos.
 * `previas` manda mientras no ponga a dos que conversan con la misma letra. `choque` son dos nombres que no se pueden separar.
 */
export function asignarLetras(guiones: Guion[], previas: Letras = {}): { letras: Letras; choque?: [string, string] } {
  const intento = (base: Letras) => {
    const letras = { ...base };
    let choque: [string, string] | undefined;
    for (const g of guiones) {
      const [a, b] = hablantes(g);
      if (a === undefined) continue;
      if (b === undefined) { letras[a] ??= "A"; continue; }
      letras[a] ??= letras[b] === "A" ? "B" : "A";
      letras[b] ??= letras[a] === "A" ? "B" : "A";
      if (letras[a] === letras[b]) choque ??= [a, b];
    }
    return { letras, ...(choque && { choque }) };
  };
  const r = intento(previas);
  return r.choque ? intento({}) : r;
}

/** Parte las frases que no caben en un clip, mejor al final de una oración o en una coma. Lo que se agrega se numera después de la última escena. */
export function partirLargas(guion: Guion, max: number) {
  let siguiente = Math.max(...guion.escenas.map((e) => e.numero));
  const nombres = new Map<number, string>();
  const partir = (t: string): string[] => {
    if (duracion(t) <= max) return [t];
    const w = t.trim().split(/\s+/);
    const costo = (i: number) => Math.abs(i - w.length / 2) + w.length * (/[.!?…]["”»)]*$/.test(w[i - 1]!) ? 0 : /[,;:]$/.test(w[i - 1]!) ? 0.15 : 0.4);
    const [corte] = w.map((_, i) => i).filter((i) => i && seDice(w.slice(0, i).join(" ")) && seDice(w.slice(i).join(" "))).sort((a, b) => costo(a) - costo(b));
    return corte ? [...partir(w.slice(0, corte).join(" ")), ...partir(w.slice(corte).join(" "))] : [t];
  };
  const escenas = guion.escenas.flatMap((e) => partir(e.voz).map((voz, i) => {
    if (!i) return { ...e, voz };
    nombres.set(++siguiente, `Escena ${e.numero}, parte ${i + 1}`);
    return { ...e, voz, numero: siguiente };
  }));
  return { guion: { ...guion, escenas }, nombres };
}

interface Datos {
  formato: FormatoPersonas; guion: Guion; conFotos: boolean; grabacion?: string; vozFija: boolean;
  /** Las del proyecto; sin ellas, por orden de aparición. */
  letras?: Letras;
  /** Planos que reemplazan a los de siempre, por número de escena. */
  planos?: Record<number, PlanoPropio>;
  /** Segundos del clip hablado más largo. */
  maxHabla?: number;
}

export function planear(datos: Datos): PlanVideo {
  const { guion, nombres: partidas } = partirLargas(datos.guion, datos.maxHabla ?? MAX_HABLA);
  const d = { ...datos, guion };
  const { formato, vozFija } = d;
  const { escenas, cierre } = guion;
  const dos = formato === "podcast" || formato === "dualcast" || formato === "sketch";
  const narrado = formato === "voz-en-off";
  const nombres = hablantes(d.guion);
  const letras = d.letras ?? asignarLetras([guion]).letras;
  const letraDe = (nombre: string): Quien => (dos ? letras[nombre] ?? "A" : "A");
  const quienDe = (e: Escena) => letraDe(e.hablante.trim());
  const hablas = narrado ? [] : repartirHabla(d, quienDe);
  const visuales: PlanVideo["visuales"] = [];
  const tomas: Toma[] = [];
  let siguiente = Math.max(...escenas.map((e) => e.numero));

  /** Visuales con la misma `clave` parten de la misma imagen. */
  const claves = new Map<string, number>();
  const agregar = (v: PlanVideo["visuales"][number], clave?: string) => {
    const imagenDe = clave === undefined ? undefined : claves.get(clave);
    if (clave !== undefined && imagenDe === undefined) claves.set(clave, v.numero);
    const nombre = v.nombre ?? partidas.get(v.numero);
    visuales.push({ ...v, ...(nombre && { nombre }), ...(imagenDe !== undefined && { imagenDe }) });
    return v.numero;
  };
  const conHabla = (h: Habla) => ({ quien: h.quien, segundos: duracion(h.tramos.map((t) => t.texto).join(" ")) });
  const mudo = (e: Escena) => (seDice(e.voz) ? duracion(e.voz) : Math.max(SEGUNDOS_MUDA, Math.round(((e.fin ?? 0) - (e.inicio ?? 0)) * 10) / 10));
  /** El guion llama a las personas por su nombre y las imágenes, por su letra. */
  const lee = (e: Escena) => texto(frase(e.queSeVe), nombres.slice(0, dos ? 2 : 1).filter((n) => n && e.queSeVe.includes(n))
    .map((n) => `«${n}» es la persona ${letraDe(n)}.`).join(" "));

  // Lugares y encuadres salen del orden de la escena: cambiar una frase no mueve los de las demás.
  const lugar = (i: number) => (!d.grabacion || d.grabacion === "automatico" || d.grabacion === "dinamico" ? `Si no se dijo dónde ocurre, es en ${turno(LUGARES, i)}.`
    : d.grabacion === "un-lugar" ? `Si no se dijo dónde ocurre, es en ${LUGARES[0]}, igual que las demás escenas.` : "");
  const moda = formato === "moda";
  const encuadre = (e: Escena, i: number, planos: string[], habla = false) => {
    const propio = d.planos?.[e.numero];
    if (!propio?.encuadre && !propio?.movimiento) return `Encuadre: ${turno(planos, i)}.`;
    // Los de siempre traen su propio movimiento, que contradiría al del plano propio.
    return `Encuadre: ${habla && SIN_CARA.test(propio.encuadre) ? "plano medio corto, con la cara bien visible" : propio.encuadre || "plano medio"}.`;
  };
  const camara = (e: Escena, habla = false) => {
    const m = d.planos?.[e.numero]?.movimiento;
    return m && !(habla && SIN_CARA.test(m)) ? { camara: m } : {};
  };
  const accion = (e: Escena, i: number, planos: string[]) => agregar({
    numero: e.numero, objetivo: e.objetivo, segundos: mudo(e), personas: ["A"], ...camara(e),
    queSeVe: texto(lee(e), "La persona A actúa sin hablar ni mirar a cámara.", moda && "Viste las prendas de las fotos.", encuadre(e, i, planos), lugar(i)),
  });

  /** Producto en la mano de quien habla: necesita su propia imagen. Las demás comparten la del decorado. */
  const muestra = escenas.find((e) => d.conFotos && e.objetivo === "producto" && seDice(e.voz));
  const compartido = (e: Escena, clave: string, decorado: string, personas: Quien[], h?: Habla) => {
    const ensena = e === muestra;
    return agregar({
      numero: e.numero, objetivo: e.objetivo, personas, segundos: h ? conHabla(h).segundos : mudo(e), quien: h?.quien,
      fotograma: texto(decorado, ensena && `La persona ${quienDe(e)} muestra el producto con la mano.`),
      queSeVe: texto("Sin cambiar de lugar ni de encuadre.", lee(e)),
    }, ensena ? undefined : clave);
  };

  /** Quien escucha en la mitad de la pantalla dividida. Un solo clip por persona sirve para todas. */
  const oyentes = new Map<Quien, number>();
  const oyente = (q: Quien) => {
    if (!oyentes.has(q)) oyentes.set(q, agregar({
      numero: ++siguiente, nombre: `Persona ${q} escuchando`, objetivo: "reaccion", personas: [q], segundos: SEGUNDOS_REACCION, quien: q,
      fotograma: rincon(q, false), queSeVe: `La persona ${q} mira a cámara, escucha con atención, asiente y sonríe un poco. No habla.`,
    }, `${q}:medio`));
    return oyentes.get(q)!;
  };

  const turnosDe = { A: 0, B: 0 };
  escenas.forEach((e, i) => {
    const propia = hablas.find((h) => h.numero === e.numero);
    const h = hablas.find((x) => x.tramos.some((t) => t.id === String(e.numero)));
    const q = quienDe(e);
    let cuadros = [e.numero];
    if (formato === "pantalla-dividida") {
      accion(e, i, DEMOSTRACION);
      // Quien habla abajo no cambia de plano mientras dura su frase: un clip cubre dos escenas.
      const primera = h?.tramos[0]?.id === String(e.numero);
      if (h && primera) { h.numero = ++siguiente; }
      if (!h || primera) agregar({
        numero: h?.numero ?? ++siguiente, nombre: h ? `Persona hablando, desde la escena ${e.numero}` : `Persona en la escena ${e.numero}`, objetivo: e.objetivo, personas: ["A"], quien: "A",
        ...(h ? conHabla(h) : { segundos: mudo(e) }),
        queSeVe: texto(`La persona A, centrada y con los hombros a la vista, ${h ? "habla a cámara" : "mira a cámara y asiente en silencio"}.`, `Encuadre: ${turno(CAMARA, i >> 1)}.`, `Está en ${turno(LUGARES, d.grabacion === "un-lugar" ? 0 : i >> 1)}.`),
      });
      cuadros = [e.numero, h?.numero ?? siguiente];
    } else if (formato === "podcast") {
      const juntas = i % 4 === 0 || !propia;
      compartido(e, juntas ? "AB" : q, texto(ESTUDIO, d.conFotos && "El producto está sobre la mesa.", juntas ? "Plano general: las dos conversan mirándose." : `Plano medio corto de la persona ${q} junto a su micrófono, mirando hacia la otra.`), juntas ? ["A", "B"] : [q], propia);
    } else if (formato === "dualcast") {
      const dividida = i % 3 === 0;
      const cerca = !dividida && turnosDe[q]++ % 2 === 0;
      compartido(e, `${q}:${cerca ? "cerca" : "medio"}`, rincon(q, cerca), [q], propia);
      if (dividida) cuadros = q === "A" ? [e.numero, oyente("B")] : [oyente("A"), e.numero];
    } else if (formato === "sketch") {
      agregar({
        numero: e.numero, objetivo: e.objetivo, personas: ["A", "B"], ...(propia ? conHabla(propia) : { segundos: mudo(e) }),
        queSeVe: texto(i > 0 && `Todo el sketch pasa en un mismo lugar, el de esta escena: «${frase(escenas[0]!.queSeVe)}»`, lee(e), "Actuación de comedia, con gestos claros; las personas se miran entre ellas y no a cámara.", `Encuadre: ${turno(HUMOR, i)}.`),
      });
    } else if (propia) {
      const ensena = e.objetivo === "producto" || e.objetivo === "resultado" || e.objetivo === "oferta";
      agregar({
        numero: e.numero, objetivo: e.objetivo, personas: ["A"], ...conHabla(propia), ...camara(e, true),
        queSeVe: texto(lee(e), "La persona A está en cuadro y habla a cámara.", formato === "ugc-con-producto" && ensena && "Tiene el producto en la mano.", moda && "Viste las prendas de las fotos.", encuadre(e, i, moda ? CAMARA_MODA : CAMARA, true), lugar(i)),
      });
    } else accion(e, i, moda ? ACCION_MODA : ACCION);
    tomas.push({ numero: e.numero, segundos: mudo(e), cuadros });
  });

  // El cierre lo dice quien habló último; si su frase no cabe en el clip, se graba aparte con la voz del catálogo.
  const dichas = escenas.filter((e) => seDice(e.voz));
  const cierreAparte = seDice(cierre.voz) && !hablas.some((h) => h.tramos.some((t) => t.id === CIERRE));
  const partes = (["A", "B"] as const).map((quien) => ({
    quien, partes: [
      ...(vozFija || narrado ? dichas.filter((e) => quienDe(e) === quien).map((e) => ({ id: String(e.numero), texto: e.voz })) : []),
      ...(seDice(cierre.voz) && (vozFija || narrado || cierreAparte) && quien === (dichas.length ? quienDe(dichas.at(-1)!) : "A") ? [{ id: CIERRE, texto: cierre.voz }] : []),
    ],
  }));
  return { guion, aspecto: formato === "pantalla-dividida" ? "1:1" : "9:16", visuales, hablas, tomas, narraciones: partes.filter((n) => n.partes.length), narrado };
}

const rincon = (q: Quien, cerca: boolean) =>
  `${RINCONES[q]}. La persona ${q} mira a cámara, con la cara en la mitad de arriba de la imagen. ${cerca ? "Primer plano de la cara y los hombros" : "Plano medio de la cabeza a la cintura"}.`;

/** Escenas que pueden mostrar otra cosa mientras sigue la voz de la anterior. */
const CORTES: Partial<Record<FormatoPersonas, Escena["objetivo"][]>> = {
  "ugc-con-producto": ["producto", "resultado"], "ugc-sin-producto": ["problema", "resultado"], moda: ["producto", "resultado"],
};

function repartirHabla({ formato, guion: { escenas, cierre }, maxHabla = MAX_HABLA }: Datos, quienDe: (e: Escena) => Quien): Habla[] {
  const hablas: Habla[] = [];
  const cabe = (h: Habla, t: string) => duracion([...h.tramos.map((x) => x.texto), t].join(" ")) <= maxHabla;
  escenas.forEach((e, i) => {
    if (!seDice(e.voz)) return;
    const h = hablas.at(-1);
    const seguida = h?.tramos.length === 1 && h.quien === quienDe(e) && h.tramos[0]!.id === String(escenas[i - 1]?.numero) && cabe(h, e.voz);
    const corta = formato === "pantalla-dividida" || (i < escenas.length - 1 && CORTES[formato]?.includes(e.objetivo));
    const tramo = { id: String(e.numero), texto: e.voz };
    if (seguida && corta) h.tramos.push(tramo);
    else hablas.push({ numero: e.numero, quien: quienDe(e), tramos: [tramo] });
  });
  const ultima = hablas.at(-1);
  if (ultima && ultima.tramos.at(-1)!.id === String(escenas.at(-1)!.numero) && seDice(cierre.voz) && cabe(ultima, cierre.voz))
    ultima.tramos.push({ id: CIERRE, texto: cierre.voz });
  return hablas;
}
