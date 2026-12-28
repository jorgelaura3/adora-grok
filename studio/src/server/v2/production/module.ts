import { z } from "zod";
import { comoInvitado } from "../../access/sesion.ts";
import type { Modulo } from "../../contracts.ts";
import { PedidoElegir } from "../avatar/tipos.ts";
import { EntradaDatos } from "../projects/tipos.ts";
import { crearPersonas, elegirOpcion, NuevaPersona, papeles, pasoAvatar } from "./avatar.ts";
import { crearProduccion } from "./paso.ts";
import { crearProductorPersonas } from "./personas.ts";
import { registrarTrabajos } from "./trabajos.ts";

const Rehacer = z.object({ que: z.enum(["imagen", "clip"], "Indica «imagen» o «clip»") });

export default {
  name: "produccion",
  order: 21,
  setup(ctx) {
    const { app } = ctx;
    const { servicio, paso } = crearProduccion(ctx);
    ctx.services.produccion = servicio;
    ctx.services.proyectos.registrarPaso(pasoAvatar(ctx));
    ctx.services.proyectos.registrarPaso(paso);
    registrarTrabajos(ctx);
    servicio.registrar(crearProductorPersonas(ctx));
    const crearPersona = crearPersonas(ctx);

    app.post("/api/costos/proyectos", async (c) => {
      const { motor, ...datos } = comoInvitado(EntradaDatos.extend({ motor: z.string().optional() }).parse(await c.req.json()));
      return c.json(servicio.cotizar(datos, motor || undefined));
    });
    app.get("/api/produccion/formatos", (c) => c.json({ formatos: servicio.formatos() }));
    app.get("/api/proyectos/:id/personas", (c) => c.json({ personas: papeles(ctx, c.req.param("id")) }));
    app.post("/api/proyectos/:id/personas", async (c) => c.json(await crearPersona(c.req.param("id"), NuevaPersona.parse(await c.req.json())), 202));
    app.post("/api/proyectos/:id/personas/:etiqueta/elegir", async (c) =>
      c.json(elegirOpcion(ctx, c.req.param("id"), c.req.param("etiqueta"), PedidoElegir.parse(await c.req.json()).opcion), 202));
    const BASE = "/api/proyectos/:id/produccion";
    app.get(BASE, (c) => c.json(servicio.ver(c.req.param("id"))));
    app.get(`${BASE}/estimacion`, (c) => c.json(servicio.estimar(c.req.param("id"))));
    app.post(`${BASE}/cancelar`, (c) => c.json(servicio.cancelar(c.req.param("id"))));
    app.post(`${BASE}/:guion/escenas/:numero/rehacer`, async (c) =>
      c.json(servicio.rehacer(c.req.param("id"), c.req.param("guion"), { numero: Number(c.req.param("numero")), ...Rehacer.parse(await c.req.json()) }), 202));
  },
} satisfies Modulo;
