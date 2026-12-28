import type { Modulo } from "../contracts.ts";
import { crearRevisorClip } from "./clip.ts";
import { crearRevisor, maxCorrecciones } from "./imagen.ts";
import "./mock.ts";

export default {
  name: "review",
  order: 10,
  setup(ctx) {
    const maximo = maxCorrecciones(ctx.config.env.REVISION_MAX_INTENTOS);
    if (!maximo) return;
    ctx.services.maxCorreccionesImagen = maximo;
    ctx.services.revisorImagen = crearRevisor(ctx);
    if (ctx.config.env.REVISAR_CLIPS?.trim() !== "0") ctx.services.revisorClip = crearRevisorClip(ctx);
  },
} satisfies Modulo;
