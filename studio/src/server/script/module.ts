import { z } from "zod";
import { Brief, Guion } from "../../shared/schemas.ts";
import type { Modulo } from "../contracts.ts";
import { registrarConsulta, rutaConsultas } from "./consultas.ts";
import "./mock.ts";
import { crearServicioGuion, type ServicioGuion } from "./servicio.ts";

declare module "../contracts.ts" { interface Servicios { guion: ServicioGuion } }

const motor = z.string().optional();
const CuerpoAngulos = z.object({
  brief: Brief, tematica: z.string().min(1), evitar: z.array(z.string().max(1000)).max(200).default([]),
  cantidad: z.number().int().min(1).max(10).default(5), motor,
});
const CuerpoAjuste = z.object({ brief: Brief, guion: Guion, nota: z.string().trim().min(1).max(1500), motor });

export default {
  name: "guion",
  order: 10,
  setup(ctx) {
    const servicio = (ctx.services.guion = crearServicioGuion(ctx));
    registrarConsulta(ctx, "/api/angulos", "angulos", CuerpoAngulos, {
      comprobar: (p) => { ctx.services.catalogo.tematica(p.tematica); },
      hacer: async ({ motor, ...p }, opts) => {
        const angulos = await servicio.proponerAngulos(p, { ...opts, motor });
        const avisos = angulos.length < p.cantidad ? [`Salieron ${angulos.length} de ${p.cantidad} ángulos: los demás se repetían o no respetaban tu ficha.`] : [];
        return { angulos, avisos };
      },
    });
    registrarConsulta(ctx, "/api/guion/ajustar", "ajuste", CuerpoAjuste, {
      hacer: ({ motor, ...p }, opts) => servicio.ajustarGuion(p, { ...opts, motor }),
    });
    rutaConsultas(ctx);
  },
} satisfies Modulo;
