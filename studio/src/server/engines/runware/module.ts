import type { Modulo } from "../../contracts.ts";
import { crearMotorRunware, ESQUEMA } from "./motor.ts";

export default {
  name: "motor-runware",
  order: 3,
  schema: ESQUEMA,
  setup(ctx) {
    ctx.engines.register(crearMotorRunware({ env: ctx.config.env, db: ctx.db, almacen: () => ctx.storage }));
  },
} satisfies Modulo;
