// Preguntas breves a la IA: la ruta responde 202 y la pantalla consulta /api/consultas/:id.
import { randomUUID } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import type { z } from "zod";
import { comoInvitado } from "../access/sesion.ts";
import type { Ctx, OpcionesMotor } from "../contracts.ts";
import { opcionesDeTrabajo } from "./pedir.ts";

const PREFIJO = "consulta-";

export function registrarConsulta<S extends z.ZodType>(ctx: Ctx, ruta: string, tipo: string, cuerpo: S, {
  hacer, comprobar,
}: {
  hacer(datos: z.output<S>, opts: OpcionesMotor): Promise<unknown>;
  /** Lanza si el pedido no tiene sentido; se responde 400 sin crear el trabajo. */
  comprobar?(datos: z.output<S>): void;
}) {
  ctx.queue.register(PREFIJO + tipo, (datos, trabajo) => hacer(datos, opcionesDeTrabajo(trabajo)));
  ctx.app.post(ruta, async (c) => {
    const datos = comoInvitado(cuerpo.parse(await c.req.json().catch(() => null)) as { motor?: string }) as z.output<S>, groupId = PREFIJO + randomUUID();
    try { comprobar?.(datos); } catch (e) { throw new HTTPException(400, { message: (e as Error).message }); }
    const { id } = ctx.queue.enqueue({ type: PREFIJO + tipo, payload: datos, groupId, maxAttempts: 2 });
    ctx.services.recursos.anotar(groupId, "consulta", "Ideas y ajustes del guion");
    return c.json({ id }, 202);
  });
}

export function rutaConsultas(ctx: Ctx) {
  ctx.app.get("/api/consultas/:id", (c) => {
    const t = ctx.queue.get(c.req.param("id"));
    if (!t?.type.startsWith(PREFIJO)) return c.json({ error: "No existe esa consulta" }, 404);
    // Entre intentos la cola guarda el último error; aquí solo interesa el definitivo.
    return c.json({ estado: t.status, resultado: t.result, error: t.status === "fallido" ? t.error : null });
  });
}
