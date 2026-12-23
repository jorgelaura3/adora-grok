import type { Modulo } from "../../contracts.ts";
import { ESQUEMA } from "./envios.ts";
import { crearMotorReplicate } from "./motor.ts";

export default {
  name: "motor-replicate",
  order: 3,
  schema: ESQUEMA,
  setup(ctx) {
    ctx.engines.register(crearMotorReplicate({ env: ctx.config.env, db: ctx.db, almacen: () => ctx.storage }));
  },
} satisfies Modulo;
