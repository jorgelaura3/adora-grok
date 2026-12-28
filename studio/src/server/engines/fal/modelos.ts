// Modelos de fal.ai como datos. Campos y precios leídos en la página de cada modelo: ver docs/fal.md.
// Para agregar otro, copia sus campos de https://fal.ai/models/<endpoint>/llms.txt
import type { Aspecto, Entrada, PedidoImagen, PedidoVideo } from "../../../shared/engine.ts";
import { CALIDAD_NORMAL } from "../../../shared/schemas.ts";

/** Foto que ya tiene una dirección que fal.ai puede leer. */
export interface Foto extends Pick<Entrada, "role" | "label"> { url: string }
export interface Envio { endpoint: string; entrada: Record<string, unknown> }

interface Comun {
  id: string;
  nombre: string;
  aspectos: readonly Aspecto[];
  maxReferencias: number;
  /** La que se pide si nadie elige: en video, la calidad de siempre. */
  resolucion: string;
  /** USD por segundo de video o por imagen, según la resolución. */
  precio: Record<string, number>;
  promocion?: { factor: number; hasta: string };
  fuente: string;
  leido: string;
}
export interface ModeloVideo extends Comun {
  kind: "video";
  segundos: { min: number; max: number };
  /** `prompt` ya incluye lo que se dice; `segundos` y `aspect` ya son admitidos, salvo con primer cuadro. */
  preparar(d: { pedido: PedidoVideo; prompt: string; segundos: number; primerCuadro?: Foto; referencias: Foto[] }): Envio;
}
export interface ModeloImagen extends Comun {
  kind: "image";
  preparar(d: { pedido: PedidoImagen; prompt: string; referencias: Foto[] }): Envio;
}
export type Modelo = ModeloVideo | ModeloImagen;

const ROL: Record<Entrada["role"], string> = {
  product: "foto del producto", person: "persona", first_frame: "imagen inicial", style: "referencia de estilo", media: "referencia",
};
/** Le dice al modelo qué es cada foto, con el nombre que ese modelo usa para referirse a ellas. */
const conGuia = (prompt: string, fotos: Foto[], nombre: (n: number) => string) =>
  fotos.length ? `${prompt}\n\nIMÁGENES ADJUNTAS:\n${fotos.map((f, i) => `- ${nombre(i + 1)}: ${ROL[f.role]}${f.label ? ` ${f.label}` : ""}`).join("\n")}` : prompt;
const urls = (fotos: Foto[]) => fotos.map((f) => f.url);

const HAPPYWAN: ModeloVideo = {
  id: "happywan", nombre: "HappyWan", kind: "video",
  aspectos: ["9:16", "1:1", "16:9"], segundos: { min: 2, max: 45 }, maxReferencias: 50,
  resolucion: "720p", precio: { "480p": 0.05, "720p": 0.1, "1080p": 0.2 },
  promocion: { factor: 0.5, hasta: "2027-01-14T00:00:00Z" },
  fuente: "https://fal.ai/models/alibaba/happy-wan/image-to-video", leido: "2026-12-22",
  preparar({ pedido, prompt, segundos, primerCuadro, referencias }) {
    const comun = {
      resolution: resolucionDe(this, pedido), duration: segundos, audio: pedido.audio,
      // «adaptive» sigue la forma del primer cuadro.
      aspect_ratio: this.aspectos.includes(pedido.aspect) ? pedido.aspect : "adaptive",
    };
    if (primerCuadro) return { endpoint: "alibaba/happy-wan/image-to-video", entrada: { prompt, start_image_url: primerCuadro.url, ...comun } };
    if (referencias.length) return {
      endpoint: "alibaba/happy-wan/reference-to-video",
      entrada: { prompt: conGuia(prompt, referencias, (n) => `Image ${n}`), reference_image_urls: urls(referencias), ...comun },
    };
    return { endpoint: "alibaba/happy-wan/text-to-video", entrada: { prompt, ...comun } };
  },
};

const PIXVERSE: ModeloVideo = {
  id: "pixverse-v7", nombre: "PixVerse V7", kind: "video",
  aspectos: ["9:16", "1:1", "16:9"], segundos: { min: 3, max: 60 }, maxReferencias: 30,
  resolucion: "720p", precio: { "480p": 0.03552, "720p": 0.07104, "1080p": 0.14208, "2k": 0.2664 },
  fuente: "https://fal.ai/models/pixverse/v7/image-to-video", leido: "2026-12-22",
  preparar({ pedido, prompt, segundos, primerCuadro, referencias }) {
    const comun = { resolution: resolucionDe(this, pedido), duration: segundos, generate_audio_switch: pedido.audio };
    // Con primer cuadro no recibe formato: usa el de la imagen.
    if (primerCuadro) return { endpoint: "pixverse/v7/image-to-video", entrada: { prompt, image_url: primerCuadro.url, ...comun } };
    if (referencias.length) return {
      endpoint: "pixverse/v7/reference-to-video",
      entrada: {
        prompt: conGuia(prompt, referencias, (n) => `@imagen${n}`),
        image_references: referencias.map((f, i) => ({ ref_name: `imagen${i + 1}`, image_url: f.url })),
        aspect_ratio: pedido.aspect, ...comun,
      },
    };
    return { endpoint: "pixverse/v7/text-to-video", entrada: { prompt, aspect_ratio: pedido.aspect, ...comun } };
  },
};

const NANO_BANANA: ModeloImagen = {
  id: "nano-banana-2", nombre: "Nano Banana 2", kind: "image",
  aspectos: ["9:16", "1:1", "4:5", "16:9"], maxReferencias: 14,
  resolucion: "1K", precio: { "0.5K": 0.06, "1K": 0.08, "2K": 0.12, "4K": 0.16 },
  fuente: "https://fal.ai/models/fal-ai/nano-banana-2/edit", leido: "2026-12-22",
  preparar({ pedido, prompt, referencias }) {
    const comun = { aspect_ratio: pedido.aspect, resolution: this.resolucion, num_images: 1, output_format: "png" };
    return referencias.length
      ? { endpoint: "fal-ai/nano-banana-2/edit", entrada: { prompt: conGuia(prompt, referencias, (n) => `Imagen ${n}`), image_urls: urls(referencias), ...comun } }
      : { endpoint: "fal-ai/nano-banana-2", entrada: { prompt, ...comun } };
  },
};

/** El modelo pide al menos 2560 × 1440 píxeles en total. */
const TAMANO_SEEDREAM: Record<Aspecto, { width: number; height: number }> = {
  "9:16": { width: 1440, height: 2560 }, "16:9": { width: 2560, height: 1440 },
  "1:1": { width: 2048, height: 2048 }, "4:5": { width: 1728, height: 2160 },
};
const SEEDREAM: ModeloImagen = {
  id: "seedream-4.5", nombre: "Seedream 4.5", kind: "image",
  aspectos: ["9:16", "1:1", "4:5", "16:9"], maxReferencias: 10,
  resolucion: "2K", precio: { "2K": 0.04 },
  fuente: "https://fal.ai/models/fal-ai/bytedance/seedream/v4.5/edit", leido: "2026-12-22",
  preparar({ pedido, prompt, referencias }) {
    const comun = { image_size: TAMANO_SEEDREAM[pedido.aspect], num_images: 1, max_images: 1 };
    return referencias.length
      ? { endpoint: "fal-ai/bytedance/seedream/v4.5/edit", entrada: { prompt: conGuia(prompt, referencias, (n) => `Figure ${n}`), image_urls: urls(referencias), ...comun } }
      : { endpoint: "fal-ai/bytedance/seedream/v4.5/text-to-image", entrada: { prompt, ...comun } };
  },
};

/** El primero de cada tipo es el de por defecto. */
export const MODELOS: readonly Modelo[] = [HAPPYWAN, PIXVERSE, NANO_BANANA, SEEDREAM];

/** Segundos admitidos más cercanos sin quedar por debajo de lo pedido, para no cortar la voz; como mucho, el máximo. */
export const ajustarSegundos = ({ min, max }: ModeloVideo["segundos"], s: number) =>
  Math.min(max, Math.max(min, Math.ceil(Number(s.toFixed(3)))));

/** Los modelos de video de fal.ai nombran sus resoluciones igual que el estudio. */
const resolucionDe = (m: Modelo, pedido: PedidoImagen | PedidoVideo) => (pedido.kind === "video" ? pedido.calidad ?? CALIDAD_NORMAL : m.resolucion);

export function costoDe(m: Modelo, pedido: PedidoImagen | PedidoVideo, ahora = Date.now()): number {
  const cantidad = m.kind === "video" && pedido.kind === "video" ? ajustarSegundos(m.segundos, pedido.seconds) : 1;
  const rebaja = m.promocion && ahora < Date.parse(m.promocion.hasta) ? m.promocion.factor : 1;
  return Number((m.precio[resolucionDe(m, pedido)]! * rebaja * cantidad).toFixed(4));
}
