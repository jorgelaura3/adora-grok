// Formato `trend`: un video con la estructura, el ritmo y los planos de otro, con producto, texto y persona propios.
import type { Modulo } from "../../contracts.ts";
import { crearProductorPersonas } from "../production/personas.ts";
import { escenaImitada, estiloDeReferencia, faltaReferencia, FORMATO, verReferencia } from "./referencia.ts";

export default {
  name: "tendencia",
  order: 22,
  setup(ctx) {
    const { produccion, proyectos } = ctx.services;
    produccion.registrar(crearProductorPersonas(ctx, {
      formato: FORMATO,
      como({ datos }, { escenas }) {
        const originales = verReferencia(ctx, datos).analisis?.escenas ?? [];
        const limpio = (t: string) => t.replace(/[.\s]+$/, "");
        const planos = Object.fromEntries(originales.length ? escenas.map(({ numero }, i) => {
          const { encuadre, movimiento } = originales[escenaImitada(i, escenas.length, originales.length)]!;
          return [numero, { encuadre: limpio(encuadre), movimiento: limpio(movimiento) }];
        }) : []);
        // Si en el original solo narra una voz, aquí tampoco se habla a cámara. Lo decide el guion, que la persona pudo cambiar.
        const hablan = escenas.some((e) => e.tipo === "dialogo");
        return { formato: !hablan ? "voz-en-off" : datos.brief.fotosProducto.length ? "ugc-con-producto" : "ugc-sin-producto", planos };
      },
      estiloVisual: ({ datos }) => estiloDeReferencia(ctx, datos, verReferencia(ctx, datos).analisis),
      detalle: ({ datos }) => (datos.brief.fotosProducto.length ? "" : "No hay fotos del producto: no inventes su envase ni una pantalla con su nombre."),
      faltan: ({ datos }) => faltaReferencia(ctx, datos),
    }));

    ctx.app.get("/api/proyectos/:id/tendencia", (c) => {
      const { datos } = proyectos.proyecto(c.req.param("id"));
      return c.json(verReferencia(ctx, datos));
    });
  },
} satisfies Modulo;
