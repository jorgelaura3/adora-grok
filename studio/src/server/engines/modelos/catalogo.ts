// Qué modelos se pueden elegir y qué proveedores tiene cada uno. El primer proveedor es el de por defecto.
import type { PedidoMotor, TipoMotor } from "../../../shared/engine.ts";

export type Uso = "text" | "image" | "video" | "video-voz" | "voice" | "music";
/** `modelo` es el que se usa mientras nadie elija otro. */
export const USOS: Record<Uso, { nombre: string; kind: TipoMotor; modelo: string }> = {
  text: { nombre: "Guiones y revisión de imágenes", kind: "text", modelo: "gemini-3.5-flash" },
  image: { nombre: "Imágenes", kind: "image", modelo: "nano-banana-2" },
  video: { nombre: "Clips sin voz", kind: "video", modelo: "seedance-1-pro-fast" },
  "video-voz": { nombre: "Clips con personas que hablan", kind: "video", modelo: "pixverse-v7" },
  voice: { nombre: "Voz del narrador", kind: "voice", modelo: "gemini-3.8-flash-tts" },
  music: { nombre: "Música y canciones", kind: "music", modelo: "ace-step-1.5" },
};
export const usoDe = (p: PedidoMotor): Uso => (p.kind === "video" && (p.audio || p.speech) ? "video-voz" : p.kind);

export interface ModeloElegible {
  id: string; nombre: string; usos: readonly Uso[];
  /** Id del motor → nombre del modelo en ese motor. null = ese motor elige el suyo. */
  proveedores: Record<string, string | null>;
}
const m = (id: string, nombre: string, usos: Uso[], proveedores: ModeloElegible["proveedores"]): ModeloElegible => ({ id, nombre, usos, proveedores });

export const CATALOGO: readonly ModeloElegible[] = [
  m("gemini-3.5-flash", "Gemini 3.5 Flash", ["text"], { runware: "gemini-3.5-flash" }),
  m("gemini-3.1-flash-lite", "Gemini 3.1 Flash Lite", ["text"], { runware: "gemini-3.1-flash-lite" }),
  m("nano-banana-2", "Nano Banana 2", ["image"], { runware: "nano-banana-2", replicate: "google/nano-banana-2", fal: "nano-banana-2" }),
  m("seedream-4.5", "Seedream 4.5", ["image"], { runware: "seedream-4.5", replicate: "bytedance/seedream-4.5", fal: "seedream-4.5" }),
  m("seedance-1-pro-fast", "Seedance 1 Pro Fast", ["video"], { runware: "seedance-1-pro-fast", replicate: "bytedance/seedance-1-pro-fast" }),
  m("pixverse-v7", "PixVerse V7", ["video", "video-voz"], { runware: "pixverse-v7", replicate: "pixverse/pixverse-v7", fal: "pixverse-v7" }),
  m("h3-lite", "MiniMax H3 Lite", ["video"], { runware: "h3-lite", replicate: "minimax/h3-lite" }),
  m("seedance-2.0-mini", "Seedance 2.0 Mini", ["video", "video-voz"], { runware: "seedance-2.0-mini", replicate: "bytedance/seedance-2.0-mini" }),
  m("happywan", "HappyWan", ["video", "video-voz"], { runware: "happywan", fal: "happywan" }),
  m("gemini-3.8-flash-tts", "Gemini 3.8 Flash TTS", ["voice"], { runware: "gemini-3.8-flash-tts" }),
  m("minimax-speech-2.8", "MiniMax Speech 2.8 Turbo", ["voice"], { runware: "minimax-speech-2.8" }),
  m("ace-step-1.5", "ACE-Step 1.5", ["music"], { runware: "ace-step-1.5" }),
  m("grok", "Rutina de Grok Bot", ["text", "image", "video", "video-voz", "voice", "music"], { grokbot: null }),
];
