import type { Modulo } from "../contracts.ts";
import { crearMontaje, type Montaje } from "./montar.ts";

declare module "../contracts.ts" {
  interface Servicios { montaje: Montaje }
}

export default {
  name: "montage",
  order: 10,
  setup(ctx) { ctx.services.montaje = crearMontaje(() => ctx.storage); },
} satisfies Modulo;
