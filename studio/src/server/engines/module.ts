import type { Modulo } from "../contracts.ts";
import type { Motor } from "../../shared/engine.ts";
import { crearMotores, motorPorDefecto } from "./registry.ts";

export default {
  name: "engines",
  order: 2,
  setup(ctx) {
    ctx.engines = crearMotores(ctx.config);
    /** Quién hace el guion y lo demás que ese motor no hace. */
    const quienCompleta = (id: string) => {
      try { return { nombre: ctx.engines.resolve("text", id).nombre, falta: null }; } catch (e) { return { nombre: null, falta: (e as Error).message }; }
    };
    /** Los proveedores que usa hoy un motor que reparte su trabajo. */
    const quienesHacen = (m: Motor) => [...new Set(m.kinds.flatMap((k) => m.para!(k).nombres ?? []))];
    ctx.app.get("/api/engines", (c) => c.json(ctx.engines.list().map((m) => {
      const falta = m.falta();
      return {
        id: m.id, nombre: m.nombre, kinds: m.kinds, disponible: falta === null, falta, porDefecto: m.id === motorPorDefecto(ctx.config.env),
        ...(m.para && { reparte: quienesHacen(m) }),
        ...(!m.kinds.includes("text") && { completa: quienCompleta(m.id) }),
      };
    })));
  },
} satisfies Modulo;
