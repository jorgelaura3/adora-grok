import { z } from "zod";
import { comoInvitado } from "../../access/sesion.ts";
import type { Modulo } from "../../contracts.ts";
import { pasoAngulos } from "./angulos.ts";
import { pasoDatos } from "./datos.ts";
import { pasoEstrategia } from "./estrategia.ts";
import { ajustarGuion, Ajuste, pasoGuiones } from "./guiones.ts";
import "./mock.ts";
import { crearProyectos } from "./servicio.ts";
import { crearTabla, ESQUEMA } from "./tabla.ts";
import { EntradaDatos } from "./tipos.ts";

const version = z.number().int().min(0);
const Crear = EntradaDatos.extend({
  motor: z.string().optional(),
  /** Lo crea la pantalla: el mismo id devuelve el mismo proyecto. */
  pedidoId: z.string().min(1).max(100).optional(),
});
const Ejecutar = z.object({ parametros: z.unknown().optional(), desde: version.optional() });
const Editar = z.object({ version, cambio: z.unknown() });
const Aprobar = z.object({ version, aceptarAvisos: z.boolean().optional(), aceptarCambio: z.boolean().optional() });
const Lista = z.object({ antes: z.coerce.number().int().positive().optional(), limite: z.coerce.number().int().min(1).max(100).default(30) });

export default {
  name: "proyectos",
  order: 20,
  schema: ESQUEMA,
  setup(ctx) {
    const { app } = ctx;
    const tabla = crearTabla(ctx.db);
    // Igual que en la V1: lo anterior a guardar el motor no cambia a uno de pago sin avisar.
    for (const id of tabla.sinMotor()) {
      const motor = ctx.services.costos.motorAnterior(id);
      if (motor) tabla.ponerMotor(id, motor);
    }
    const s = (ctx.services.proyectos = crearProyectos(ctx, tabla));
    s.registrarPaso(pasoDatos(ctx));
    s.registrarPaso(pasoEstrategia(ctx));
    s.registrarPaso(pasoAngulos(ctx));
    s.registrarPaso(pasoGuiones(ctx));

    app.post("/api/proyectos", async (c) => {
      const { motor, pedidoId, ...datos } = comoInvitado(Crear.parse(await c.req.json()));
      return c.json(s.crear({ datos, motor, pedidoId }), 201);
    });
    app.get("/api/proyectos", (c) => c.json(s.recientes(Lista.parse(c.req.query()))));
    app.get("/api/proyectos/:id", (c) => c.json(s.ver(c.req.param("id"))));
    app.delete("/api/proyectos/:id", async (c) => { await s.borrar(c.req.param("id")); return c.body(null, 204); });

    const PASO = "/api/proyectos/:id/pasos/:paso";
    app.post(`${PASO}/ejecutar`, async (c) => {
      const cuerpo = await c.req.text();
      return c.json(s.ejecutar(c.req.param("id"), c.req.param("paso"), Ejecutar.parse(cuerpo ? JSON.parse(cuerpo) : {})), 202);
    });
    app.put(PASO, async (c) => c.json(s.editar(c.req.param("id"), c.req.param("paso"), Editar.parse(await c.req.json()) as { version: number; cambio: unknown })));
    app.post(`${PASO}/aprobar`, async (c) => c.json(await s.aprobar(c.req.param("id"), c.req.param("paso"), Aprobar.parse(await c.req.json()))));
    app.post(`${PASO}/volver`, (c) => c.json(s.volver(c.req.param("id"), c.req.param("paso"))));
    app.post("/api/proyectos/:id/guiones/:guion/ajustar", async (c) =>
      c.json(ajustarGuion(ctx, c.req.param("id"), c.req.param("guion"), Ajuste.parse(await c.req.json())), 202));
  },
} satisfies Modulo;
