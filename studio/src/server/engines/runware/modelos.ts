// Modelos de Runware como datos. Campos y precios leídos en el esquema de cada modelo: ver docs/runware.md.
// Para agregar otro, copia sus campos de https://runware.ai/docs/models/<id>/schema.json
import type { Aspecto } from "../../../shared/engine.ts";
import type { Calidad } from "../../../shared/schemas.ts";

type Medida = readonly [ancho: number, alto: number];
interface Comun {
  id: string;
  /** Nombre del modelo en la API. */
  air: string;
  maxPrompt: number;
  /** Página del modelo en https://runware.ai/docs/models/ */
  pagina: string;
}
interface Visual extends Comun {
  referencias?: {
    max: number;
    /** Cómo se nombra la imagen número n dentro del texto. */
    nombre(n: number): string;
    /** El modelo pide cada imagen junto con su nombre. */
    conNombre?: true;
  };
}
export interface ModeloImagen extends Visual { kind: "image"; usd: number; medidas: Record<Aspecto, Medida> }
interface CalidadVideo {
  /** Como la nombra el modelo. */
  resolucion: string; usdSegundo: number;
  /** 4:5 no existe en los modelos de video: se usa 3:4, el más parecido. */
  medidas: Record<Aspecto, Medida>;
}
export interface ModeloVideo extends Visual {
  kind: "video"; segundos: { min: number; max: number };
  /** Solo las que hace. */
  calidades: Partial<Record<Calidad, CalidadVideo>>;
  /** Puede entregar sonido, también de personas que hablan. */
  audio?: true;
}
export interface ModeloTexto extends Comun { kind: "text"; usdEntrada: number; usdSalida: number }
type Genero = "hombre" | "mujer";
export interface ModeloVoz extends Comun {
  kind: "voice"; usdCaracter: number;
  /** Voz del modelo para cada voz del estudio. `defecto` es el género si no se sabe quién habla. */
  voces: Record<string, Record<Genero, string> & { defecto: Genero }>;
  /** Acepta indicaciones de tono, acento y pausas. */
  estilo?: true;
  ajustes?: Record<string, unknown>;
}
export interface ModeloMusica extends Comun { kind: "music"; segundos: { min: number; max: number }; maxLetra: number; usdSegundo: number }
export type Modelo = ModeloTexto | ModeloImagen | ModeloVideo | ModeloVoz | ModeloMusica;

/** Día en que se leyeron los precios. */
export const LEIDO = "2026-12-28";
const imagenN = (n: number) => `imagen ${n}`;
const calidad = (resolucion: string, usdSegundo: number, alto: Medida, cuadrado: number, cuatroQuintos: Medida): CalidadVideo =>
  ({ resolucion, usdSegundo, medidas: { "9:16": alto, "16:9": [alto[1], alto[0]], "1:1": [cuadrado, cuadrado], "4:5": cuatroQuintos } });

/** El primero de cada tipo que admita el pedido es el que se usa si no se elige otro. */
export const MODELOS: readonly Modelo[] = [
  { kind: "text", id: "gemini-3.5-flash", air: "google:gemini@3.5-flash", pagina: "google-gemini-3-5-flash", maxPrompt: 1_000_000, usdEntrada: 1.5e-6, usdSalida: 9e-6 },
  { kind: "text", id: "gemini-3.1-flash-lite", air: "google:gemini@3.1-flash-lite", pagina: "google-gemini-3-1-flash-lite", maxPrompt: 1_000_000, usdEntrada: 2.5e-7, usdSalida: 1.5e-6 },
  {
    kind: "image", id: "nano-banana-2", air: "google:4@3", pagina: "google-nano-banana-2", maxPrompt: 45_000, usd: 0.06895,
    medidas: { "9:16": [768, 1376], "16:9": [1376, 768], "1:1": [1024, 1024], "4:5": [928, 1152] },
    referencias: { max: 14, nombre: imagenN },
  },
  {
    // Pide al menos 3 686 400 píxeles en total.
    kind: "image", id: "seedream-4.5", air: "bytedance:seedream@4.5", pagina: "bytedance-seedream-4-5", maxPrompt: 3000, usd: 0.04,
    medidas: { "9:16": [1440, 2560], "16:9": [2560, 1440], "1:1": [2048, 2048], "4:5": [1728, 2160] },
    referencias: { max: 14, nombre: imagenN },
  },
  {
    kind: "video", id: "seedance-1-pro-fast", air: "bytedance:2@2", pagina: "bytedance-seedance-1-0-pro-fast", maxPrompt: 3000,
    segundos: { min: 2, max: 12 },
    calidades: {
      "480p": calidad("480p", 0.00972, [480, 864], 640, [544, 736]),
      // Cambia un poco según el formato: se cuenta el mayor de los que se usan.
      "720p": calidad("720p", 0.02184, [704, 1248], 960, [832, 1120]),
      "1080p": calidad("1080p", 0.04896, [1088, 1920], 1440, [1248, 1664]),
    },
  },
  {
    kind: "video", id: "pixverse-v7", air: "pixverse:pixverse@7", pagina: "pixverse-v7", maxPrompt: 20_000,
    segundos: { min: 3, max: 60 }, audio: true,
    calidades: {
      "480p": calidad("480p", 0.035, [480, 854], 640, [540, 720]),
      "720p": calidad("720p", 0.07, [720, 1280], 960, [840, 1120]),
      "1080p": calidad("1080p", 0.14, [1080, 1920], 1440, [1260, 1680]),
      "2k": calidad("2K", 0.26, [1440, 2560], 1920, [1680, 2240]),
    },
    referencias: { max: 30, nombre: (n) => `@imagen${n}`, conNombre: true },
  },
  {
    kind: "video", id: "h3-lite", air: "minimax:h3@lite", pagina: "minimax-h3-lite", maxPrompt: 7000,
    segundos: { min: 4, max: 15 },
    calidades: {
      "480p": calidad("480p", 0.025, [480, 864], 480, [480, 640]),
      "720p": calidad("768p", 0.04, [768, 1344], 768, [768, 1024]),
    },
    // Desde la sexta se cobra cada imagen aparte.
    referencias: { max: 5, nombre: imagenN },
  },
  {
    kind: "video", id: "seedance-2.0-mini", air: "bytedance:seedance@2.0-mini", pagina: "bytedance-seedance-2-0-mini", maxPrompt: 10_000,
    segundos: { min: 4, max: 15 }, audio: true,
    calidades: {
      "480p": calidad("480p", 0.03798, [496, 864], 640, [560, 752]),
      "720p": calidad("720p", 0.08168, [720, 1280], 960, [834, 1112]),
    },
    referencias: { max: 9, nombre: imagenN },
  },
  {
    kind: "video", id: "happywan", air: "alibaba:happywan@0", pagina: "alibaba-happywan", maxPrompt: 25_000,
    segundos: { min: 2, max: 45 }, audio: true,
    calidades: {
      "480p": calidad("480p", 0.05, [480, 854], 640, [560, 752]),
      "720p": calidad("720p", 0.1, [720, 1280], 960, [834, 1112]),
      "1080p": calidad("1080p", 0.2, [1080, 1920], 1440, [1248, 1664]),
    },
    referencias: { max: 50, nombre: imagenN },
  },
  {
    // Cobra por el audio que crea: unos 25 tokens por segundo hablado, a 18 USD el millón.
    kind: "voice", id: "gemini-3.8-flash-tts", air: "google:gemini@3.8-flash-tts", pagina: "google-gemini-3-8-flash-tts", maxPrompt: 4000, usdCaracter: 3.5e-5, estilo: true,
    voces: {
      energico: { hombre: "Puck", mujer: "Zephyr", defecto: "hombre" },
      cercano: { hombre: "Achird", mujer: "Callirrhoe", defecto: "hombre" },
      calida: { hombre: "Umbriel", mujer: "Sulafat", defecto: "mujer" },
      alegre: { hombre: "Sadachbia", mujer: "Laomedeia", defecto: "mujer" },
    },
  },
  {
    kind: "voice", id: "minimax-speech-2.8", air: "minimax:speech@2.8", pagina: "minimax-speech-2-8", maxPrompt: 50_000, usdCaracter: 6e-5, ajustes: { turbo: true, languageBoost: "es" },
    voces: {
      energico: { hombre: "Spanish_DeterminedManager", mujer: "Spanish_ConfidentWoman", defecto: "hombre" },
      cercano: { hombre: "Spanish_ReliableMan", mujer: "Spanish_Kind-heartedGirl", defecto: "hombre" },
      calida: { hombre: "Spanish_ThoughtfulMan", mujer: "Spanish_SereneWoman", defecto: "mujer" },
      alegre: { hombre: "Spanish_Jovialman", mujer: "Spanish_ChattyGirl", defecto: "mujer" },
    },
  },
  // Cobra por tiempo de cómputo: el precio sale de sus ejemplos publicados (60 s por 0,00225 USD), con el doble de margen.
  { kind: "music", id: "ace-step-1.5", air: "runware:ace-step@v1.5-xl-turbo", pagina: "ace-step-v1-5-xl-turbo", maxPrompt: 3000, maxLetra: 3000, segundos: { min: 30, max: 300 }, usdSegundo: 7.5e-5 },
];
