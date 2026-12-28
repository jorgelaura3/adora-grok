// De la duración de un proyecto a sus escenas. Lo usan también las pantallas.
import type { Formato } from "../../../shared/catalog.ts";
import { habladoEn } from "../../script/duracion.ts";
import { SEGUNDOS_CIERRE } from "../../script/revision.ts";

/** Hablan las personas que se ven, y no un narrador. */
export const hablan = (f: Pick<Formato, "id" | "personas">) => f.personas > 0 && f.id !== "voz-en-off";

/** La duración sugerida del formato no es un límite: fuera de ella manda la que escribió la persona. */
export const fueraDeLoSugerido = ({ duracion: [corta, larga] }: Pick<Formato, "duracion">, duracion: number) => duracion < corta || duracion > larga;

/** Cuántas escenas y de cuántos segundos para llegar a la duración pedida. */
export function medidas(f: Pick<Formato, "id" | "personas" | "duracion" | "segundosPorEscena">, duracion: number) {
  const habladas = duracion - SEGUNDOS_CIERRE, [min, max] = f.segundosPorEscena;
  if (fueraDeLoSugerido(f, duracion)) {
    // Un video muy corto lleva menos escenas o más breves; uno muy largo, todas las que hagan falta.
    const clips = Math.max(2, Math.min(15, Math.round(habladas / ((min + max) / 2))), Math.ceil(habladas / max));
    return { clips, segundosPorEscena: habladoEn(habladas / clips, hablan(f) ? "dialogo" : "narrador") };
  }
  const clips = Math.min(15, Math.max(3, Math.round(habladas / ((min + max) / 2))));
  return { clips, segundosPorEscena: Math.min(max, Math.max(min, Math.round((habladas / clips) * 10) / 10)) };
}
