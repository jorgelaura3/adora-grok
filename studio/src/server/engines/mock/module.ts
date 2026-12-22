import type { Modulo } from "../../contracts.ts";
import { crearMotorMock } from "./motor.ts";

export default {
  name: "motor-mock",
  order: 3,
  setup(ctx) { ctx.engines.register(crearMotorMock(() => ctx.storage)); },
} satisfies Modulo;
