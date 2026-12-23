import type { Modulo } from "../../contracts.ts";
import { crearMotorGrokBot } from "./motor.ts";

export default {
  name: "motor-grokbot",
  order: 3,
  setup(ctx) {
    ctx.engines.register(crearMotorGrokBot({ env: ctx.config.env, almacen: () => ctx.storage, limites: () => ctx.services.limites }));
  },
} satisfies Modulo;
