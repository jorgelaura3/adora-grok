// Convierte un pedido del estudio en la tarea que espera cada modelo de Runware.
import type { Entrada, PedidoMotor, PedidoVideo, PedidoVoz } from "../../../shared/engine.ts";
import { CALIDAD_NORMAL } from "../../../shared/schemas.ts";
import { ErrorDefinitivo } from "../../contracts.ts";
import { MODELOS, type Modelo, type ModeloVideo, type ModeloVoz } from "./modelos.ts";

/** Archivo que Runware puede leer. */
export interface Adjunto extends Pick<Entrada, "role" | "label"> { url: string; familia: "image" | "audio" | "video" }

const noAdmite = (m: Modelo, que: string) => new ErrorDefinitivo(`Runware: unsupported: ${m.id} ${que}.`);
export const conSonido = (p: PedidoMotor): p is PedidoVideo => p.kind === "video" && (p.audio || !!p.speech);

export function modeloPara(pedido: PedidoMotor): Modelo {
  const id = pedido.model?.trim(), delTipo = MODELOS.filter((m) => m.kind === pedido.kind);
  const m = id ? delTipo.find((x) => x.id === id) : delTipo.find((x) => !conSonido(pedido) || (x as ModeloVideo).audio);
  if (!m) throw new ErrorDefinitivo(`Runware no tiene el modelo «${id}» para este tipo de pedido. Usa uno de estos: ${delTipo.map((x) => x.id).join(", ")}.`);
  return m;
}

/** Los segundos admitidos más cercanos sin cortar la escena; como mucho, el máximo. */
export const ajustarSegundos = (s: number, { min, max }: { min: number; max: number }) => Math.min(max, Math.max(min, Math.ceil(Number(s.toFixed(3)))));
/** Los modelos animan un primer cuadro o usan referencias, no las dos cosas: el cuadro ya muestra el producto y las personas. */
export function entradasDe(pedido: PedidoMotor): Entrada[] {
  const cuadro = pedido.kind === "video" && pedido.inputs?.find((e) => e.role === "first_frame");
  return cuadro ? [cuadro] : pedido.inputs ?? [];
}

const QUE_ES: Record<Entrada["role"], string> = {
  product: "el producto", person: "la persona", first_frame: "la imagen inicial", style: "el estilo visual", media: "material de apoyo",
};
const describir = (e: Pick<Entrada, "role" | "label">) => `${QUE_ES[e.role]}${e.label ? ` ${e.label}` : ""}`;

const MUJER = /(?<!\p{L})(mujer|chica|señora|señorita|joven ella|niña|abuela|madre|mamá)(?!\p{L})/iu;
const HOMBRE = /(?<!\p{L})(hombre|chico|señor|niño|abuelo|padre|papá|varón)(?!\p{L})/iu;
/** null si la descripción no lo dice. */
export function generoDe(quien: string): "hombre" | "mujer" | null {
  const mujer = quien.search(MUJER), hombre = quien.search(HOMBRE);
  if (mujer < 0 && hombre < 0) return null;
  // Si nombra a los dos, cuenta el primero: es quien se describe.
  return hombre < 0 || (mujer >= 0 && mujer < hombre) ? "mujer" : "hombre";
}
/** Quien habla se describe en el estilo: la voz debe corresponderle. */
function vozDe(m: ModeloVoz, voz: string, estilo = ""): string {
  const v = m.voces[voz];
  if (!v) throw noAdmite(m, `no tiene una voz para «${voz}»`);
  return v[generoDe(estilo.split("Es la voz de esta persona:")[1] ?? "") ?? v.defecto];
}
export function locutorDe(pedido: PedidoVoz): string {
  const m = modeloPara(pedido) as ModeloVoz;
  return `${m.id}:${vozDe(m, pedido.voice, pedido.style)}`;
}

function calidadDe(m: ModeloVideo, { calidad = CALIDAD_NORMAL }: PedidoVideo) {
  const c = m.calidades[calidad];
  if (!c) throw noAdmite(m, `no hace videos en ${calidad}`);
  return c;
}

/** Lanza ErrorDefinitivo si el modelo no puede con el pedido. No mira los archivos. */
export function comprobar(m: Modelo, pedido: PedidoMotor): void {
  const texto = pedido.prompt.trim().length;
  if (texto > m.maxPrompt) throw noAdmite(m, `acepta textos de hasta ${m.maxPrompt} caracteres y este tiene ${texto}`);
  if (pedido.kind === "video" && m.kind === "video") {
    calidadDe(m, pedido);
    if (conSonido(pedido) && !m.audio) throw noAdmite(m, "no genera sonido; elige un modelo con audio");
    // Un clip de menos de la mitad no sirve para la escena: mejor no pagarlo.
    if (pedido.seconds > m.segundos.max * 2) throw noAdmite(m, `hace clips de hasta ${m.segundos.max} s y se pidieron ${pedido.seconds} s`);
  }
  if (m.kind === "video" || m.kind === "image") {
    const n = entradasDe(pedido).filter((e) => e.role !== "first_frame").length;
    if (n && !m.referencias) throw noAdmite(m, "solo acepta una imagen inicial, no fotos de referencia");
    if (n > (m.referencias?.max ?? 0)) throw noAdmite(m, `acepta hasta ${m.referencias!.max} imágenes y se enviaron ${n}`);
  }
  if (pedido.kind === "music" && m.kind === "music") {
    if (pedido.seconds > m.segundos.max) throw noAdmite(m, `hace audios de hasta ${m.segundos.max} s y se pidieron ${pedido.seconds} s`);
    if ((pedido.lyrics?.length ?? 0) > m.maxLetra) throw noAdmite(m, `acepta letras de hasta ${m.maxLetra} caracteres`);
  }
  if (pedido.kind === "voice" && m.kind === "voice") vozDe(m, pedido.voice, pedido.style);
}

/** La tarea sin su `taskUUID`. */
export function crearTarea(m: Modelo, pedido: PedidoMotor, adjuntos: Adjunto[]): Record<string, unknown> {
  comprobar(m, pedido);
  const comun = { model: m.air, deliveryMethod: "async", includeCost: true };
  const prompt = pedido.prompt.trim();
  const conTope = (texto: string) => {
    if (texto.length > m.maxPrompt) throw noAdmite(m, `acepta textos de hasta ${m.maxPrompt} caracteres y este tiene ${texto.length}`);
    return texto;
  };

  if (pedido.kind === "text") {
    const inputs: Record<string, string[]> = {}, guia: string[] = [];
    const LISTA = { image: ["images", "imagen"], audio: ["audios", "audio"], video: ["videos", "video"] } as const;
    for (const a of adjuntos) {
      const [campo, nombre] = LISTA[a.familia];
      guia.push(`${nombre} ${(inputs[campo] ??= []).push(a.url)} es ${describir(a)}`);
    }
    return {
      taskType: "textInference", ...comun, outputFormat: "JSON", settings: { maxTokens: 32_768, thinkingLevel: "low" },
      ...(adjuntos.length && { inputs }),
      // Obligatorio con salida JSON. Sin `strict: false` Runware exige el modo estricto, que no admite nuestros esquemas y devuelve un JSON roto.
      jsonSchema: { name: "respuesta", strict: false, schema: pedido.jsonSchema },
      // También va en el texto: sin modo estricto el esquema solo orienta, y quien pide revisa la respuesta.
      messages: [{ role: "user", content: conTope([
        prompt, guia.length && `Archivos adjuntos: ${guia.join("; ")}.`,
        `Responde solo con un JSON que cumpla este esquema, sin explicaciones:\n${JSON.stringify(pedido.jsonSchema)}`,
      ].filter(Boolean).join("\n\n")) }],
    };
  }

  const salida = { ...comun, outputType: "URL" };
  if (pedido.kind === "voice" && m.kind === "voice") return {
    taskType: "audioInference", ...salida, outputFormat: "WAV",
    speech: { text: prompt, voice: vozDe(m, pedido.voice, pedido.style) },
    ...((m.ajustes || (m.estilo && pedido.style)) && { settings: { ...m.ajustes, ...(m.estilo && pedido.style && { style: pedido.style }) } }),
  };
  if (pedido.kind === "music" && m.kind === "music") return {
    taskType: "audioInference", ...salida, outputFormat: "MP3", positivePrompt: prompt, duration: ajustarSegundos(pedido.seconds, m.segundos),
    settings: pedido.lyrics ? { lyrics: pedido.lyrics, vocalLanguage: (pedido.language ?? "es").slice(0, 2) } : { lyrics: "[Instrumental]" },
  };

  if ((pedido.kind !== "image" && pedido.kind !== "video") || (m.kind !== "image" && m.kind !== "video")) throw noAdmite(m, "no hace este tipo de pedido");
  const cuadro = adjuntos.find((a) => a.role === "first_frame" && pedido.kind === "video");
  const refs = cuadro ? [] : adjuntos, r = m.referencias;
  const partes = [prompt];
  if (pedido.kind === "video" && pedido.speech) {
    const { text, language, speaker } = pedido.speech;
    partes.push(`${speaker ? `La persona ${speaker}` : "La persona"} dice exactamente, en el idioma «${language}»: "${text.trim().replace(/["“”]/g, "'")}"`);
  }
  if (refs.length && r) partes.push(`Imágenes adjuntas: ${refs.map((a, i) => `${r.nombre(i + 1)} es ${describir(a)}`).join("; ")}.`);
  const calidad = m.kind === "video" ? calidadDe(m, pedido as PedidoVideo) : undefined;
  const [width, height] = (m.kind === "video" ? calidad! : m).medidas[pedido.aspect];
  const inputs = cuadro ? { frameImages: [{ image: cuadro.url, frame: "first" }] }
    : refs.length ? { referenceImages: refs.map((a, i) => (r?.conNombre ? { image: a.url, tag: r.nombre(i + 1) } : a.url)) } : undefined;
  return {
    taskType: pedido.kind === "video" ? "videoInference" : "imageInference", ...salida, outputFormat: pedido.kind === "video" ? "MP4" : "PNG",
    positivePrompt: conTope(partes.join("\n\n")),
    // Con primer cuadro, la forma la da esa imagen.
    ...(cuadro && calidad ? { resolution: calidad.resolucion } : { width, height }),
    ...(inputs && { inputs }),
    ...(pedido.kind === "video" && m.kind === "video" && {
      duration: ajustarSegundos(pedido.seconds, m.segundos),
      ...(m.audio && { settings: { audio: conSonido(pedido) } }),
    }),
  };
}

/** Lo que ocupa un guion típico: el texto que se pide no dice cuánto se responderá. Los reales costaron entre 0,04 y 0,05 USD con Gemini 3.5 Flash, que cobra también lo que piensa. */
const TOKENS_TEXTO = { entrada: 3000, salida: 5000 };
/** Un guion largo escribe más: cada escena ocupa unos 250 tokens, y las primeras ya están contadas. */
const TOKENS_ESCENA = 250, ESCENAS_CONTADAS = 8;
/** Mirar una imagen o un clip y decir si sirve: unos 0,026 USD medidos en videos reales. */
const SALIDA_REVISION = 2500;
/** Una narración típica, para cuando se pregunta el precio sin tener aún el texto. */
const CARACTERES_VOZ = 300;
const salidaDe = (p: PedidoMotor) => (p.kind === "text" && p.corta ? SALIDA_REVISION
  : TOKENS_TEXTO.salida + TOKENS_ESCENA * Math.max(0, ((p.kind === "text" && p.escenas) || 0) - ESCENAS_CONTADAS));
export function costoDe(m: Modelo, pedido: PedidoMotor): number {
  comprobar(m, pedido);
  const usd = m.kind === "text" ? Math.max(TOKENS_TEXTO.entrada, pedido.prompt.length / 3) * m.usdEntrada + salidaDe(pedido) * m.usdSalida
    : m.kind === "image" ? m.usd
    : m.kind === "voice" ? (pedido.prompt.length > 1 ? pedido.prompt.length : CARACTERES_VOZ) * m.usdCaracter
    : ajustarSegundos((pedido as PedidoVideo).seconds, m.segundos) * (m.kind === "video" ? calidadDe(m, pedido as PedidoVideo).usdSegundo : m.usdSegundo);
  return Math.round(usd * 1e6) / 1e6;
}
