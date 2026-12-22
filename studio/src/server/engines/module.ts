import type { Modulo } from "../contracts.ts";
import { crearMotores, motorPorDefecto } from "./registry.ts";

export default {
  name: "engines",
  order: 2,
  setup(ctx) {
    ctx.engines = crearMotores(ctx.config);
    ctx.app.get("/api/engines", (c) => c.json(ctx.engines.list().map((m) => {
      const falta = m.falta();
      return { id: m.id, nombre: m.nombre, kinds: m.kinds, disponible: falta === null, falta, porDefecto: m.id === motorPorDefecto(ctx.config.env) };
    })));
  },
} satisfies Modulo;
