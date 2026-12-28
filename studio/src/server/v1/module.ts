import type { Context } from "hono";
import { z } from "zod";
import { Calidad, CierreMedida, PedidoV1 } from "../../shared/schemas.ts";
import { comoInvitado } from "../access/sesion.ts";
import type { Modulo } from "../contracts.ts";
import { crearVideos, FILTROS, type ServicioVideos } from "./servicio.ts";
import { crearTabla, ESQUEMA } from "./tabla.ts";
import { registrarTrabajos } from "./trabajos.ts";

export type { VistaVideo } from "./tipos.ts";
declare module "../contracts.ts" { interface Servicios { videos: ServicioVideos } }

const Pagina = z.object({
  lote: z.string().optional(), estado: z.enum(FILTROS).optional(),
  antes: z.coerce.number().int().positive().optional(), limite: z.coerce.number().int().min(1).max(100).default(20),
});
const Rehacer = z.object({ que: z.enum(["imagen", "clip", "ambos"]) });
const Cambio = z.object({ voz: z.string().trim().min(1).max(900).optional(), queSeVe: z.string().trim().min(1).max(2000).optional() });
const Cierre = z.object({ cierre: CierreMedida.optional(), voz: z.string().trim().max(400).optional() });
const Aprobar = z.object({ calidad: Calidad.optional() });
const Numero = z.coerce.number().int().min(1);

export default {
  name: "v1",
  order: 20,
  schema: ESQUEMA,
  setup(ctx) {
    const tabla = crearTabla(ctx.db);
    // Antes de que la cola arranque: un video sin motor guardado no debe acabar en uno de pago porque cambió el de por defecto.
    for (const id of tabla.sinMotor()) {
      const motor = ctx.services.costos.motorAnterior(id);
      if (motor) tabla.deducirMotor(id, motor);
    }
    const { encolarPiezas } = registrarTrabajos(ctx, tabla);
    const videos = (ctx.services.videos = crearVideos(ctx, tabla, encolarPiezas));
    ctx.app.post("/api/costos/videos", async (c) => c.json(await videos.estimarPedido(comoInvitado(PedidoV1.parse(await c.req.json())))));
    ctx.app.post("/api/videos", async (c) => c.json(await videos.crear(comoInvitado(PedidoV1.parse(await c.req.json()))), 201));
    ctx.app.get("/api/videos", (c) => {
      const { lote, ...pagina } = Pagina.parse(c.req.query());
      return c.json(lote ? { videos: videos.deLote(lote) } : videos.recientes(pagina));
    });
    ctx.app.get("/api/videos/:id", (c) => c.json(videos.ver(c.req.param("id"))));
    ctx.app.post("/api/videos/:id/cancelar", (c) => c.json(videos.cancelar(c.req.param("id"))));
    ctx.app.post("/api/videos/:id/reintentar", async (c) => {
      const id = c.req.param("id");
      return c.json(c.req.query("estimar") ? await videos.estimarReintento(id) : videos.reintentar(id));
    });
    ctx.app.post("/api/videos/:id/aprobar", async (c) => {
      const id = c.req.param("id"), { calidad } = Aprobar.parse(await c.req.json());
      return c.json(c.req.query("estimar") ? videos.estimarAprobacion(id, calidad) : videos.aprobar(id, calidad));
    });
    // Con `?estimar=1` responde qué pondría en marcha, sin hacerlo.
    const hacer = (c: Context, cambio: (v: ServicioVideos) => unknown) =>
      c.json(c.req.query("estimar") ? videos.estimar(c.req.param("id")!, cambio) : cambio(videos));
    ctx.app.post("/api/videos/:id/escenas/:numero/rehacer", async (c) => {
      const numero = Numero.parse(c.req.param("numero")), { que } = Rehacer.parse(await c.req.json());
      return hacer(c, (v) => v.rehacerEscena(c.req.param("id"), numero, que));
    });
    ctx.app.patch("/api/videos/:id/escenas/:numero", async (c) => {
      const numero = Numero.parse(c.req.param("numero")), cambio = Cambio.parse(await c.req.json());
      return hacer(c, (v) => v.cambiarEscena(c.req.param("id"), numero, cambio));
    });
    ctx.app.patch("/api/videos/:id/cierre", async (c) => {
      const cambio = Cierre.parse(await c.req.json());
      await videos.comprobarCierre(cambio);
      return hacer(c, (v) => v.cambiarCierre(c.req.param("id"), cambio));
    });
    ctx.app.delete("/api/videos/:id", async (c) => { await videos.borrar(c.req.param("id")); return c.json({ ok: true }); });
  },
} satisfies Modulo;
