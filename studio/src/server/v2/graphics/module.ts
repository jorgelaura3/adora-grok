import type { Ctx, Modulo } from "../../contracts.ts";
import type { ProductorFormato } from "../production/tipos.ts";
import { productorApp, registrarApp } from "./app.ts";
import { registrarArchivos } from "./archivos.ts";
import { registrarComunes } from "./comun.ts";
import { productorDibujados, registrarDibujados } from "./dibujados.ts";
import { productorAnimados, productorProducto } from "./filmados.ts";

const productores = (ctx: Ctx): ProductorFormato[] =>
  [productorDibujados(ctx), productorAnimados(ctx), productorProducto(ctx), productorApp(ctx)];

export default {
  name: "graficos",
  order: 22,
  setup(ctx) {
    registrarArchivos(ctx);
    registrarComunes(ctx);
    registrarDibujados(ctx);
    registrarApp(ctx);
    for (const p of productores(ctx)) ctx.services.produccion.registrar(p);
  },
} satisfies Modulo;
