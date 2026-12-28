import { z } from "zod";
import { comoInvitado } from "../../access/sesion.ts";
import type { Modulo } from "../../contracts.ts";
import "./mock.ts";
import { crearAvatares, ESQUEMA, TIPO_REFERENCIAS, TIPO_RONDA } from "./servicio.ts";
import { PedidoElegir, PedidoOtras } from "./tipos.ts";
import { crearTrabajos } from "./trabajos.ts";

/** `?opcion=2`: la que usa un proyecto. */
const Cual = z.object({ opcion: z.coerce.number().int().positive().optional() });

export default {
  name: "avatares",
  order: 10,
  schema: ESQUEMA,
  setup(ctx) {
    const { ronda, referencias } = crearTrabajos(ctx);
    ctx.queue.register(TIPO_RONDA, ronda);
    ctx.queue.register(TIPO_REFERENCIAS, referencias);
    const s = (ctx.services.avatares = crearAvatares(ctx));

    ctx.app.post("/api/avatares", async (c) => c.json({ id: (await s.crear(comoInvitado(await c.req.json()))).id }, 202));
    ctx.app.get("/api/avatares", (c) => c.json({ avatares: s.listar() }));
    ctx.app.get("/api/avatares/:id", (c) => c.json(s.obtener(c.req.param("id"), Cual.parse(c.req.query()).opcion)));
    ctx.app.post("/api/avatares/:id/otras", async (c) => {
      const id = c.req.param("id");
      s.otras(id, PedidoOtras.parse(await c.req.json()).nota);
      return c.json(s.obtener(id), 202);
    });
    ctx.app.post("/api/avatares/:id/reintentar", (c) => {
      const id = c.req.param("id"), { opcion } = Cual.parse(c.req.query());
      s.reintentar(id, opcion);
      return c.json(s.obtener(id, opcion), 202);
    });
    ctx.app.post("/api/avatares/:id/elegir", async (c) => {
      const id = c.req.param("id");
      s.elegir(id, PedidoElegir.parse(await c.req.json()).opcion);
      return c.json(s.obtener(id), 202);
    });
  },
} satisfies Modulo;
