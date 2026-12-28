import { CALIDAD_NORMAL, type Calidad } from "../../shared/schemas.ts";
import type { Ctx } from "../contracts.ts";
import type { Lienzo } from "./ffmpeg.ts";

/** Medidas del video terminado. En 480p se agranda, porque es lo que piden las redes. `VIDEO_SALIDA=180x320` lo achica para pruebas. */
export function lienzoDe(ctx: Pick<Ctx, "config">, calidad: Calidad = CALIDAD_NORMAL): Lienzo {
  const m = /^(\d+)x(\d+)$/.exec(ctx.config.env.VIDEO_SALIDA ?? "");
  if (m) return { ancho: Number(m[1]), alto: Number(m[2]) };
  return calidad === "2k" ? { ancho: 1440, alto: 2560 } : { ancho: 1080, alto: 1920 };
}
/** El borrador animado va a la mitad: se mira en la página y no se publica. */
export function lienzoBoceto(ctx: Pick<Ctx, "config">): Lienzo {
  const { ancho, alto } = lienzoDe(ctx);
  return ctx.config.env.VIDEO_SALIDA ? { ancho, alto } : { ancho: ancho / 2, alto: alto / 2 };
}
