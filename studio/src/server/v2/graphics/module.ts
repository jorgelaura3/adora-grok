import type { Ctx, Modulo } from "../../contracts.ts";
import type { ProductorFormato, ServicioProduccion } from "../production/tipos.ts";
import { productorApp, registrarApp } from "./app.ts";
import { registrarComunes } from "./comun.ts";
import { productorDibujados, registrarDibujados } from "./dibujados.ts";
import { productorAnimados, productorProducto } from "./filmados.ts";

export const productores = (ctx: Ctx): ProductorFormato[] =>
  [productorDibujados(ctx), productorAnimados(ctx), productorProducto(ctx), productorApp(ctx)];

export default {
  name: "graficos",
  order: 22,
  setup(ctx) {
    registrarComunes(ctx);
    registrarDibujados(ctx);
    registrarApp(ctx);
    const produccion = ctx.services.produccion as ServicioProduccion | undefined;
    if (produccion) for (const p of productores(ctx)) produccion.registrar(p);
  },
} satisfies Modulo;
