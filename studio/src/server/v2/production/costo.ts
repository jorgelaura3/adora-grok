// De la cuenta de cada formato a pedidos con precio.
import type { Guion } from "../../../shared/schemas.ts";
import { TEXTO, VOZ } from "../../costs/prever.ts";
import type { Previsto } from "../../costs/tipos.ts";
import { segundosDeClip } from "../../scenes/pedidos.ts";
import { palabras } from "../../script/reparto.ts";
import { PALABRAS_POR_SEGUNDO } from "../../script/revision.ts";
import type { Estimacion } from "./tipos.ts";

/** Una persona que habla deja un respiro al final de su clip. */
const RESPIRO = 0.5;

/** Los clips más cortos y los más largos posibles, si el formato no dice cuánto dura cada uno. */
function duraciones({ clips, segundosClips }: Estimacion, { escenas }: Guion): { minimo: number[]; maximo: number[] } {
  if (segundosClips) return { minimo: segundosClips, maximo: segundosClips };
  const s = escenas.map(({ inicio = 0, fin = 0, voz }) => Math.max(fin - inicio, palabras(voz).length / PALABRAS_POR_SEGUNDO)).sort((a, b) => a - b);
  // Más clips que escenas: las largas se partieron.
  const iguales = clips > s.length ? Array<number>(clips).fill(s.reduce((a, b) => a + b, 0) / clips) : undefined;
  return { minimo: iguales ?? s.slice(0, clips), maximo: (iguales ?? s.slice(s.length - clips)).map((x) => x + RESPIRO) };
}

export function previstosDe(e: Estimacion, guion: Guion, maxCorrecciones: number, motor?: string): Previsto[] {
  const { minimo, maximo } = duraciones(e, guion);
  const clip = (segundos: number, veces: Pick<Previsto, "minimo" | "maximo">): Previsto => ({
    motor, ...veces, pedido: { kind: "video", prompt: "-", aspect: "9:16", seconds: segundosDeClip(segundos), audio: false, inputs: [{ role: "first_frame", key: "imagen.png" }] },
  });
  const textos = e.minimo - e.imagenes - e.clips - e.voces - e.revisiones;
  // `maximo` suma una imagen y una revisión por corrección, y las partes de una narración que no se pudo cortar.
  const correcciones = e.revisiones * maxCorrecciones;
  return [
    { motor, pedido: { kind: "image", prompt: "-", aspect: "9:16" }, minimo: e.imagenes, maximo: e.imagenes + correcciones },
    { motor, pedido: TEXTO, minimo: textos + e.revisiones, maximo: textos + e.revisiones + correcciones },
    { motor, pedido: VOZ, minimo: e.voces, maximo: e.voces + e.maximo - e.minimo - 2 * correcciones },
    ...minimo.map((s) => clip(s, { minimo: 1, maximo: 0 })), ...maximo.map((s) => clip(s, { minimo: 0, maximo: 1 })),
  ];
}
