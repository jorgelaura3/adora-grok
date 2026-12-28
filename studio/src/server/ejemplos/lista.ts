// Videos y muestras ya hechos. Los archivos están en el almacén con estas claves; en el repo solo va la lista.
export interface Ejemplo {
  id: string; titulo: string; clase: "completo" | "clip" | "imagen" | "voz";
  /** Con qué se hizo. */
  con: string; detalle: string;
  /** Lo medido al hacerlo, en segundos y dólares. Sin dato, no se muestra. */
  espera?: number; costo?: number;
  key: string; portada?: string;
}
const con = (id: string, ext: string, portada = false) => ({ id, key: `ejemplo-${id}.${ext}`, ...(portada && { portada: `ejemplo-${id}-portada.jpg` }) });

export const EJEMPLOS: Ejemplo[] = [
  { ...con("sumaq-runware", "mp4", true), titulo: "SUMAQ: mecanismo 3D realista", clase: "completo", con: "Runware", detalle: "Voz y clips de Runware. El guion y casi todas las imágenes venían de una prueba anterior." },
  { ...con("sumaq-grokbot", "mp4", true), titulo: "SUMAQ: mecanismo 3D realista", clase: "completo", con: "Grok Bot", detalle: "El mismo producto, hecho entero con Grok Bot. Usó 26 ejecuciones de la cuota.", espera: 1080 },
  { ...con("crochet", "mp4", true), titulo: "Mundo tejido", clase: "completo", con: "Runware", detalle: "Video rápido de 5 escenas con narrador.", espera: 158, costo: 0.96 },
  { ...con("persona-a-camara", "mp4", true), titulo: "Persona con tu producto", clase: "completo", con: "Runware", detalle: "Paso a paso, 8 escenas. La persona habla a cámara, y eso es lo que más cuesta.", espera: 220, costo: 4.1 },
  { ...con("seedance-1-pro-fast", "mp4", true), titulo: "Seedance 1 Pro Fast", clase: "clip", con: "Runware", detalle: "Sin sonido.", espera: 40, costo: 0.083 },
  { ...con("h3-lite", "mp4", true), titulo: "MiniMax H3 Lite", clase: "clip", con: "Runware", detalle: "Con sonido. El más rápido.", espera: 28, costo: 0.08 },
  { ...con("pixverse-v7", "mp4", true), titulo: "PixVerse V7", clase: "clip", con: "Runware", detalle: "Habla con sonido propio.", espera: 68, costo: 0.28 },
  { ...con("happywan", "mp4", true), titulo: "HappyWan", clase: "clip", con: "Runware", detalle: "Habla con sonido propio. El más lento y el más caro.", espera: 177, costo: 0.404 },
  { ...con("nano-banana-2", "jpg"), titulo: "Nano Banana 2", clase: "imagen", con: "Runware", detalle: "Copió bien la marca y el lugar.", espera: 20, costo: 0.07 },
  { ...con("seedream-4-5", "jpg"), titulo: "Seedream 4.5", clase: "imagen", con: "Runware", detalle: "Buena marca, pero cambió un poco la tapa.", espera: 38, costo: 0.04 },
  { ...con("gemini-3-8-flash-tts", "mp3"), titulo: "Gemini 3.8 Flash TTS", clase: "voz", con: "Runware", detalle: "Una frase.", espera: 10, costo: 0.0022 },
  { ...con("minimax-speech-2-8", "mp3"), titulo: "MiniMax Speech 2.8", clase: "voz", con: "Runware", detalle: "Una frase.", espera: 10, costo: 0.0044 },
  { ...con("voz-grokbot", "mp3"), titulo: "Piper, voz mexicana", clase: "voz", con: "Grok Bot", detalle: "La narración entera de SUMAQ, en una ejecución.", espera: 103 },
];
