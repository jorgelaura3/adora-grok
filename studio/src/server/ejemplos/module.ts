import type { Modulo } from "../contracts.ts";
import { EJEMPLOS, type Ejemplo } from "./lista.ts";

export default {
  name: "ejemplos",
  order: 40,
  setup(ctx) {
    /** Los archivos no cambian: lo encontrado no se vuelve a buscar. */
    const vistos = new Set<string>();
    const esta = async (key: string) => vistos.has(key) || (!!(await ctx.storage.head(key)) && !!vistos.add(key));
    /** Solo los que tienen su archivo en este almacén. */
    ctx.app.get("/api/ejemplos", async (c) => {
      const hay = await Promise.all(EJEMPLOS.map((e) => esta(e.key)));
      return c.json(EJEMPLOS.filter((_, i) => hay[i]) satisfies Ejemplo[]);
    });
  },
} satisfies Modulo;
