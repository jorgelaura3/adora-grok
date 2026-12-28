import { quien } from "../access/sesion.ts";
import type { Modulo } from "../contracts.ts";
import { disfrazar } from "../storage/disfraz.ts";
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
      const vistos: Ejemplo[] = EJEMPLOS.filter((_, i) => hay[i]);
      // Las muestras sueltas comparan modelos, y casi todos los detalles también los nombran: un invitado ve los videos completos, sin eso.
      return c.json(quien().id ? vistos.flatMap(({ titulo, clase, espera, costo, key, portada }): Ejemplo[] => (
        clase === "completo" ? [{ id: disfrazar(key), titulo, clase, detalle: "", espera, costo, key, portada }] : [])) : vistos);
    });
  },
} satisfies Modulo;
