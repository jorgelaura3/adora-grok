// Videos y muestras ya hechos. Los archivos están en el almacén con estas claves; en el repo solo va la lista.
export interface Ejemplo {
  id: string; titulo: string; clase: "completo" | "clip" | "imagen" | "voz";
  /** Con qué se hizo. Un invitado no lo recibe. */
  con?: string; detalle: string;
  /** Qué modelo hizo cada parte. En las muestras el modelo es el título. */
  modelos?: Partial<Record<"Guion" | "Imágenes" | "Clips" | "Voz" | "Música", string>>;
  /** Lo medido al hacerlo, en segundos y dólares. Sin dato, no se muestra. */
  espera?: number; costo?: number;
  key: string; portada?: string;
}
const con = (id: string, ext: string, portada = false) => ({ id, key: `ejemplo-${id}.${ext}`, ...(portada && { portada: `ejemplo-${id}-portada.jpg` }) });

const GUION = "Gemini 3.5 Flash", IMAGENES = "Nano Banana 2", VOZ = "Gemini 3.8 Flash TTS", PISTA = "ACE-Step 1.5 (pista del estudio)";

export const EJEMPLOS: Ejemplo[] = [
  { ...con("sumaq-runware", "mp4", true), titulo: "SUMAQ: mecanismo 3D realista", clase: "completo", con: "Runware", detalle: "El guion y cuatro de las cinco imágenes venían de una prueba con Grok Bot.",
    modelos: { Guion: "Grok Bot", Imágenes: `Grok Bot y ${IMAGENES}`, Clips: "Seedance 1 Pro Fast", Voz: VOZ, Música: PISTA } },
  { ...con("sumaq-grokbot", "mp4", true), titulo: "SUMAQ: mecanismo 3D realista", clase: "completo", con: "Grok Bot", detalle: "El mismo producto, hecho entero con Grok Bot. Usó 26 ejecuciones de la cuota.", espera: 1080,
    modelos: { Guion: "Grok Bot", Imágenes: "Grok Bot (no dice el modelo)", Clips: "Grok Imagine", Voz: "Piper, es_MX-claude-high", Música: PISTA } },
  { ...con("crochet", "mp4", true), titulo: "Mundo tejido", clase: "completo", con: "Runware", detalle: "Video rápido de 5 escenas con narrador.", espera: 158, costo: 0.96,
    modelos: { Guion: GUION, Imágenes: IMAGENES, Clips: "Seedance 1 Pro Fast", Voz: VOZ, Música: PISTA } },
  { ...con("persona-a-camara", "mp4", true), titulo: "Persona con tu producto", clase: "completo", con: "Runware", detalle: "Paso a paso, 8 escenas. La persona habla a cámara, y eso es lo que más cuesta.", espera: 220, costo: 4.1,
    modelos: { Guion: GUION, Imágenes: IMAGENES, Clips: "PixVerse V7 (con voz) y Seedance 1 Pro Fast (sin voz)", Voz: "PixVerse V7, en los propios clips", Música: PISTA } },
  { ...con("tortilin", "mp4", true), titulo: "TORTILÍN: entrevista en la calle", clase: "completo", con: "Runware", detalle: "Tortilladora eléctrica, producto inventado para México. Las personas cambian un poco de una escena a otra.", espera: 235, costo: 2.35,
    modelos: { Guion: GUION, Imágenes: IMAGENES, Clips: "PixVerse V7 (con voz)", Voz: `PixVerse V7 en los clips y ${VOZ} en el cierre`, Música: PISTA } },
  { ...con("motita", "mp4", true), titulo: "MOTITA: mundo de plastilina", clase: "completo", con: "Runware", detalle: "Cepillo de vapor para mascotas, producto inventado para México. Con guion propio.", espera: 125, costo: 1.14,
    modelos: { Guion: `Texto propio; escenas de ${GUION}`, Imágenes: IMAGENES, Clips: "Seedance 1 Pro Fast", Voz: VOZ, Música: PISTA } },
  { ...con("zumbi", "mp4", true), titulo: "ZUMBI: anuncio con coro", clase: "completo", con: "Runware", detalle: "Licuadora portátil, producto inventado para México. Con canción propia, pero no canta los dos primeros versos que salen en pantalla.", espera: 230, costo: 1.41,
    modelos: { Guion: GUION, Imágenes: IMAGENES, Clips: "Seedance 1 Pro Fast", Voz: "ACE-Step 1.5, cantada", Música: "ACE-Step 1.5" } },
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
