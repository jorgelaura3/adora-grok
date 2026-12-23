import type { Modulo } from "../contracts.ts";
import { crearEscenas, TIPO_CLIP, TIPO_IMAGEN } from "./servicio.ts";
import { crearTrabajos } from "./trabajos.ts";

export default {
  name: "scenes",
  order: 10,
  setup(ctx) {
    const { imagen, clip } = crearTrabajos(ctx);
    // Seis a la vez: lo que trae un video normal.
    ctx.queue.register(TIPO_IMAGEN, imagen, { concurrency: 6 });
    ctx.queue.register(TIPO_CLIP, clip, { concurrency: 6 });
    ctx.services.escenas = crearEscenas(ctx);
  },
} satisfies Modulo;
