import type { Modulo } from "../../contracts.ts";
import { crearMotorFal, ESQUEMA } from "./motor.ts";

export default {
  name: "motor-fal",
  order: 3,
  schema: ESQUEMA,
  setup(ctx) {
    ctx.engines.register(crearMotorFal({ env: ctx.config.env, db: ctx.db, almacen: () => ctx.storage }));
  },
} satisfies Modulo;
