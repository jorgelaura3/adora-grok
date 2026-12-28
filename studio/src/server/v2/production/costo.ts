// De la cuenta de cada formato a pedidos con precio.
import type { Entrada } from "../../../shared/engine.ts";
import { conCalidad, type Calidad, type Guion } from "../../../shared/schemas.ts";
import { revisiones, TEXTO, vozDe } from "../../costs/prever.ts";
import type { Previsto } from "../../costs/tipos.ts";
import { segundosDeClip } from "../../scenes/pedidos.ts";
import { palabras } from "../../script/reparto.ts";
import { PALABRAS_POR_SEGUNDO } from "../../script/revision.ts";
import type { Estimacion } from "./tipos.ts";

/** Una persona que habla deja un respiro al final de su clip. */
const RESPIRO = 0.5;

type Clip = NonNullable<Estimacion["detalleClips"]>[number];
/** Los clips más cortos y los más largos posibles, si el formato no dice cómo es cada uno. */
function clipsDe({ clips, detalleClips }: Estimacion, { escenas }: Guion, conPersona: boolean): { minimo: Clip[]; maximo: Clip[] } {
  if (detalleClips) return { minimo: detalleClips, maximo: detalleClips };
  const s = escenas.map(({ inicio = 0, fin = 0, voz }) => Math.max(fin - inicio, palabras(voz).length / PALABRAS_POR_SEGUNDO)).sort((a, b) => a - b);
  // Más clips que escenas: las largas se partieron.
  const iguales = clips > s.length ? Array<number>(clips).fill(s.reduce((a, b) => a + b, 0) / clips) : undefined;
  const clip = (segundos: number): Clip => ({ aspect: "9:16", seconds: segundosDeClip(segundos), audio: conPersona });
  return { minimo: (iguales ?? s.slice(0, clips)).map(clip), maximo: (iguales ?? s.slice(s.length - clips)).map((x) => clip(x + RESPIRO)) };
}

export function previstosDe(e: Estimacion, guion: Guion, { maxCorrecciones, motor, calidad, fotos, conPersona, revisaClips }: {
  maxCorrecciones: number; motor?: string; calidad?: Calidad;
  /** Del producto, si salen en las imágenes. */
  fotos: string[];
  /** Alguien habla en los clips. */
  conPersona: boolean;
  /** Cada clip se mira al terminar. */
  revisaClips: boolean;
}): Previsto[] {
  const { minimo, maximo } = clipsDe(e, guion, conPersona);
  const inputs: Entrada[] = [...fotos.map((key) => ({ role: "product" as const, key })), ...(conPersona ? [{ role: "person" as const, key: "persona.png" }] : [])];
  const clip = (c: Clip, veces: Pick<Previsto, "minimo" | "maximo">): Previsto => ({
    motor, ...veces, pedido: { kind: "video", prompt: "-", ...c, ...conCalidad(calidad), inputs: [{ role: "first_frame", key: "imagen.png" }, ...inputs] },
  });
  const deClips = revisaClips ? e.clips : 0, textos = e.minimo - e.imagenes - e.clips - e.voces - e.revisiones - deClips;
  // `maximo` suma una imagen y una revisión por corrección, y las partes de una narración que no se pudo cortar.
  const correcciones = e.revisiones * maxCorrecciones, sueltas = e.maximo - e.minimo - 2 * correcciones;
  const voz = (pedidos: number) => vozDe((e.locucion ?? "").slice(0, Math.ceil((e.locucion?.length ?? 0) / Math.max(1, pedidos))));
  return [
    { motor, pedido: { kind: "image", prompt: "-", aspect: e.detalleClips?.[0]?.aspect ?? "9:16", inputs }, minimo: e.imagenes, maximo: e.imagenes + correcciones },
    { motor, pedido: TEXTO, minimo: textos, maximo: textos },
    ...revisiones(motor, e.revisiones + deClips, e.revisiones + deClips + correcciones),
    { motor, pedido: voz(e.voces), minimo: e.voces, maximo: e.voces }, { motor, pedido: voz(sueltas), minimo: 0, maximo: sueltas },
    ...minimo.map((c) => clip(c, { minimo: 1, maximo: 0 })), ...maximo.map((c) => clip(c, { minimo: 0, maximo: 1 })),
  ];
}
