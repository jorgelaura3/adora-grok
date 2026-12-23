// Modelos de Replicate como datos. Esquemas y precios leídos en la página de cada modelo: docs/replicate.md
import type { Aspecto } from "../../../shared/engine.ts";

interface Precio {
  usd: number; por: "segundo" | "imagen";
  /** Día en que se leyó en `fuente`. */
  fecha: string; fuente: string;
  /** Precio de lista cuando `usd` es una oferta que termina. */
  despues?: { desde: string; usd: number };
}
interface Referencias {
  campo: string; max: number;
  /** Cómo llama el modelo a la imagen número n dentro del texto. */
  nombre(n: number): string;
  /** El modelo exige direcciones públicas: no sirve la API de archivos de Replicate. */
  urlPublica?: boolean;
}
interface Base {
  /** owner/name en Replicate. */
  id: string;
  /** Los modelos oficiales no llevan versión: Replicate mantiene estable su API. Los demás la exigen. */
  version?: string;
  aspectos: { campo: string; valores: readonly string[]; /** Se envía aunque haya primer cuadro; los demás modelos lo ignoran. */ conCuadro?: boolean };
  referencias?: Referencias;
  maxPrompt?: number;
  /** Valores que se envían siempre (resolución, formato). */
  fijos: Record<string, unknown>;
  precio: Precio;
}
export interface ModeloImagen extends Base { kind: "image" }
export interface ModeloVideo extends Base {
  kind: "video";
  /** Segundos enteros admitidos. */
  segundos: { campo: string; min: number; max: number };
  /** Campo del primer cuadro. Con él, casi todos toman el aspecto de esa imagen (ver `conCuadro`). */
  cuadro: string;
  /** Campo que enciende el sonido; sin él, el modelo no promete sonido. */
  audio?: string;
}
export type Modelo = ModeloImagen | ModeloVideo;

const FECHA = "2026-12-22";
const fuente = (id: string) => `https://replicate.com/${id}`;
const imagenN = (n: number) => `imagen ${n}`;

/** El primero de cada tipo es el que se usa si no se elige otro. */
export const MODELOS: readonly Modelo[] = [
  {
    id: "pixverse/pixverse-v7", kind: "video",
    aspectos: { campo: "aspect_ratio", valores: ["16:9", "4:3", "3:2", "21:9", "1:1", "9:16", "3:4", "2:3"] },
    segundos: { campo: "duration", min: 1, max: 60 },
    cuadro: "image", audio: "generate_audio_switch",
    referencias: { campo: "reference_images", max: 30, nombre: (n) => `@image${n}` },
    fijos: { quality: "720p" },
    precio: { usd: 0.07112, por: "segundo", fecha: FECHA, fuente: fuente("pixverse/pixverse-v7") },
  },
  {
    id: "minimax/h3-lite", kind: "video",
    aspectos: { campo: "ratio", valores: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"] },
    segundos: { campo: "duration", min: 4, max: 15 },
    cuadro: "first_frame_image",
    referencias: { campo: "reference_image_urls", max: 9, nombre: imagenN, urlPublica: true },
    fijos: { resolution: "768P" },
    precio: { usd: 0.02, por: "segundo", fecha: FECHA, fuente: fuente("minimax/h3-lite"), despues: { desde: "2027-01-01", usd: 0.04 } },
  },
  {
    id: "bytedance/seedance-2.0-mini", kind: "video",
    aspectos: { campo: "aspect_ratio", valores: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9", "9:21"], conCuadro: true },
    segundos: { campo: "duration", min: 4, max: 15 },
    cuadro: "image", audio: "generate_audio",
    referencias: { campo: "reference_images", max: 9, nombre: (n) => `[Image${n}]` },
    maxPrompt: 4000,
    fijos: { resolution: "720p" },
    precio: { usd: 0.09, por: "segundo", fecha: FECHA, fuente: fuente("bytedance/seedance-2.0-mini") },
  },
  {
    id: "bytedance/seedance-1-pro-fast", kind: "video",
    aspectos: { campo: "aspect_ratio", valores: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9", "9:21"] },
    segundos: { campo: "duration", min: 2, max: 12 },
    cuadro: "image",
    fijos: { resolution: "720p" },
    precio: { usd: 0.025, por: "segundo", fecha: FECHA, fuente: fuente("bytedance/seedance-1-pro-fast") },
  },
  {
    id: "google/nano-banana-2", kind: "image",
    aspectos: { campo: "aspect_ratio", valores: ["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"] },
    referencias: { campo: "image_input", max: 14, nombre: imagenN },
    fijos: { resolution: "1K", output_format: "png" },
    precio: { usd: 0.067, por: "imagen", fecha: FECHA, fuente: fuente("google/nano-banana-2") },
  },
  {
    id: "bytedance/seedream-4.5", kind: "image",
    aspectos: { campo: "aspect_ratio", valores: ["1:1", "4:3", "3:4", "4:5", "5:4", "16:9", "9:16", "3:2", "2:3", "21:9", "9:21"] },
    referencias: { campo: "image_input", max: 14, nombre: imagenN },
    maxPrompt: 4000,
    fijos: { size: "2K" },
    precio: { usd: 0.04, por: "imagen", fecha: FECHA, fuente: fuente("bytedance/seedream-4.5") },
  },
];

const razon = (a: string) => { const [w, h] = a.split(":").map(Number); return w! / h!; };

/** El mismo aspecto o, si no existe, el de proporción más parecida (4:5 pasa a 3:4). */
export function aspectoCercano(pedido: Aspecto, valores: readonly string[]): string {
  const distancia = (v: string) => Math.abs(Math.log(razon(v) / razon(pedido)));
  return valores.reduce((a, b) => (distancia(b) < distancia(a) ? b : a));
}

/** El segundo admitido más cercano que no recorta la escena; si pide más que el máximo, el máximo. */
export const segundosCercanos = (s: number, { min, max }: ModeloVideo["segundos"]) =>
  Math.min(max, Math.max(min, Math.ceil(Number(s.toFixed(3)))));

export function precioDe({ precio }: Modelo, dia = new Date().toISOString().slice(0, 10)): number {
  return precio.despues && dia >= precio.despues.desde ? precio.despues.usd : precio.usd;
}
