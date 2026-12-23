import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import type { Ctx } from "../src/server/contracts.ts";
import type { PedidoMotor } from "../src/shared/engine.ts";
import { appDePrueba } from "./helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "studio-ola2-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const env = { ENGINE_POLL_MS: "10", JOBS_BACKOFF_MS: "5" };
const imagen: PedidoMotor = { kind: "image", prompt: "Un vaso", aspect: "9:16" };

function manejador(ctx: Ctx, motor?: string) {
  ctx.queue.register("prueba", (pedido, { job, save, signal }) =>
    ctx.engines.run(pedido, { motor, signal, resumeId: (job.state as { id: string } | null)?.id, onStart: (id) => save({ id }) }));
}

it("un trabajo genera un archivo y la API lo sirve", async () => {
  const s = await appDePrueba(env);
  manejador(s.ctx);
  s.start();
  s.ctx.queue.enqueue({ type: "prueba", payload: imagen, groupId: "g" });
  const [t] = await s.ctx.queue.idle("g");
  expect(t.error).toBeNull();
  const r = await s.app.request(`/api/files/${(t.result as { key: string }).key}`);
  expect(r.status).toBe(200);
  expect(r.headers.get("content-type")).toBe("image/png");
});

/** Motor cuyo trabajo externo sigue vivo aunque el servidor se apague. */
function motorLento(remoto: { inicios: number; anulados: number; listo: boolean }) {
  return {
    id: "lento", nombre: "Lento", kinds: ["image"] as const, falta: () => null,
    start: async () => ({ externalId: `ext-${++remoto.inicios}` }),
    poll: async (id: string) => (remoto.listo ? { status: "done" as const, result: { key: `${id}.png` } } : { status: "running" as const }),
    cancel: async () => { remoto.anulados++; },
  };
}
it("al apagar no anula la generación externa y la retoma al volver", async () => {
  const remoto = { inicios: 0, anulados: 0, listo: false };
  const a = await appDePrueba(env, dir);
  a.ctx.engines.register(motorLento(remoto));
  manejador(a.ctx, "lento");
  a.start();
  const { id } = a.ctx.queue.enqueue({ type: "prueba", payload: imagen, groupId: "g" });
  await expect.poll(() => a.ctx.queue.get(id)!.state).toEqual({ id: "ext-1" });
  await a.cerrar();

  remoto.listo = true;
  const b = await appDePrueba(env, dir);
  b.ctx.engines.register(motorLento(remoto));
  manejador(b.ctx, "lento");
  b.start();
  const [t] = await b.ctx.queue.idle("g");
  expect(t.result).toMatchObject({ key: "ext-1.png" });
  expect(remoto).toEqual({ inicios: 1, anulados: 0, listo: true });
});
it("al cancelar sí anula la generación externa", async () => {
  const remoto = { inicios: 0, anulados: 0, listo: false };
  const s = await appDePrueba(env);
  s.ctx.engines.register(motorLento(remoto));
  manejador(s.ctx, "lento");
  s.start();
  const { id } = s.ctx.queue.enqueue({ type: "prueba", payload: imagen, groupId: "g" });
  await expect.poll(() => s.ctx.queue.get(id)!.state).not.toBeNull();
  s.ctx.queue.cancelGroup("g");
  expect((await s.ctx.queue.idle("g"))[0].status).toBe("cancelado");
  expect(remoto.anulados).toBe(1);
});
