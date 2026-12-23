import { z } from "zod";
import type { Modulo } from "../../contracts.ts";
import { ESTILO_BASE } from "../../montage/styles/index.ts";
import { crearEstilos, ESQUEMA } from "./servicio.ts";

const Reeditar = z.object({ estilo: z.string().min(1), version: z.string().optional() });

export default {
  name: "estilos",
  order: 23,
  schema: ESQUEMA,
  setup(ctx) {
    const { app } = ctx, s = (ctx.services.estilos = crearEstilos(ctx));
    app.get("/api/estilos", (c) => c.json({ estilos: s.listar(), porDefecto: ESTILO_BASE }));
    const VIDEO = "/api/proyectos/:id/produccion/:guion";
    app.get(`${VIDEO}/ediciones`, (c) => c.json({ ediciones: s.ver(c.req.param("id"), c.req.param("guion")) }));
    app.post(`${VIDEO}/reeditar`, async (c) =>
      c.json({ ediciones: s.reeditar(c.req.param("id"), c.req.param("guion"), Reeditar.parse(await c.req.json())) }, 202));
    app.post(`${VIDEO}/ediciones/:edicion/usar`, (c) => c.json({ ediciones: s.usar(c.req.param("id"), c.req.param("guion"), c.req.param("edicion")) }));
    app.post(`${VIDEO}/ediciones/:edicion/cancelar`, (c) => c.json({ ediciones: s.cancelar(c.req.param("id"), c.req.param("guion"), c.req.param("edicion")) }));
  },
} satisfies Modulo;
