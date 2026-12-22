import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { afterAll, expect, it } from "vitest";
import { ErrorDefinitivo, type ContextoTrabajo, type NuevoTrabajo } from "../src/server/contracts.ts";
import { appDePrueba } from "./helpers.ts";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const carpeta = () => { const d = mkdtempSync(join(tmpdir(), "cola-")); dirs.push(d); return d; };

async function montar(dataDir?: string, env: Record<string, string> = {}) {
  const s = await appDePrueba({ JOBS_BACKOFF_MS: "5", ...env }, dataDir);
  return { ...s, q: s.ctx.queue };
}
const t = (type: string, extra: Partial<NuevoTrabajo> = {}): NuevoTrabajo => ({ type, payload: {}, groupId: "g", ...extra });
const hastaAbortar = (ctx: ContextoTrabajo) =>
  new Promise<never>((_, no) => ctx.signal.addEventListener("abort", () => no(ctx.signal.reason), { once: true }));
async function hasta(cond: () => boolean) { while (!cond()) await esperar(2); }

it("guarda resultado, etapa y progreso", async () => {
  const { q } = await montar();
  q.register("suma", async (p, ctx) => { ctx.progress(0.5, "sumando"); expect(q.get(ctx.job.id)!.progress).toBe(0.5); return { n: p.a + 1 }; });
  q.start();
  const j = q.enqueue(t("suma", { payload: { a: 1 } }));
  expect(j).toMatchObject({ status: "pendiente", attempts: 0, state: null, result: null });
  expect(await q.idle("g")).toMatchObject([{ id: j.id, status: "listo", result: { n: 2 }, progress: 1, stage: "sumando", attempts: 1 }]);
});

it("reintenta hasta el máximo, con el state guardado para retomar, y luego falla", async () => {
  const { q } = await montar();
  const vistos: unknown[] = [];
  q.register("mal", async (_p, ctx) => { vistos.push([ctx.job.attempts, ctx.job.state]); ctx.save({ id: "ext" }); throw new Error("se cayó"); });
  q.start();
  q.enqueue(t("mal", { maxAttempts: 3 }));
  expect(await q.idle("g")).toMatchObject([{ status: "fallido", attempts: 3, error: "se cayó", state: null }]);
  expect(vistos).toEqual([[1, null], [2, { id: "ext" }], [3, { id: "ext" }]]);
});

it("ErrorDefinitivo no se reintenta", async () => {
  const { q } = await montar();
  q.register("mal", async () => { throw new ErrorDefinitivo("no hay motor"); });
  q.start();
  q.enqueue(t("mal"));
  expect(await q.idle("g")).toMatchObject([{ status: "fallido", attempts: 1, error: "no hay motor" }]);
});

it("un tipo sin manejador falla con un error claro", async () => {
  const { q } = await montar();
  q.start();
  q.enqueue(t("nadie"));
  expect((await q.idle("g"))[0]).toMatchObject({ status: "fallido", error: expect.stringContaining("nadie") });
});

it("la misma clave no crea dos trabajos, tampoco tras reiniciar", async () => {
  const dir = carpeta();
  const a = await montar(dir);
  const uno = a.q.enqueue(t("x", { key: "k" }));
  expect(a.q.enqueue(t("x", { key: "k", payload: { otro: 1 } })).id).toBe(uno.id);
  await a.cerrar();
  const b = await montar(dir);
  expect(b.q.enqueue(t("x", { key: "k" })).id).toBe(uno.id);
  expect(b.q.group("g")).toHaveLength(1);
});

it("respeta dependencias, incluso de trabajos encolados desde un manejador", async () => {
  const { q } = await montar();
  const orden: string[] = [];
  q.register("escena", async (p) => { await esperar(p.ms); orden.push(p.n); });
  q.register("montar", async () => { orden.push("montar"); });
  q.register("guion", async () => {
    const ids = [15, 1].map((ms) => q.enqueue(t("escena", { payload: { n: `e${ms}`, ms } })).id);
    q.enqueue(t("montar", { dependsOn: ids }));
    orden.push("guion");
  });
  q.start();
  q.enqueue(t("guion"));
  expect((await q.idle("g")).every((j) => j.status === "listo")).toBe(true);
  expect(orden).toEqual(["guion", "e1", "e15", "montar"]);
});

it("rechaza una dependencia inexistente sin dejar restos", async () => {
  const { q } = await montar();
  expect(() => q.enqueue(t("x", { dependsOn: ["nada"] }))).toThrow("nada");
  expect(q.group("g")).toEqual([]);
});

it("si una dependencia falla cancela a los dependientes; retry los recupera", async () => {
  const { q } = await montar();
  const rotas = new Set(["a", "b"]);
  q.register("p", async (p) => { if (rotas.has(p)) throw new ErrorDefinitivo(`falla ${p}`); return p; });
  const a = q.enqueue(t("p", { payload: "a" })), b = q.enqueue(t("p", { payload: "b" }));
  const c = q.enqueue(t("p", { payload: "c", dependsOn: [a.id, b.id] }));
  const d = q.enqueue(t("p", { payload: "d", dependsOn: [c.id] }));
  const estados = () => [a, b, c, d].map((j) => q.get(j.id)!.status);
  q.start();
  await q.idle("g");
  expect(estados()).toEqual(["fallido", "fallido", "cancelado", "cancelado"]);
  expect(q.get(c.id)!.error).toContain("falla a");
  expect(q.enqueue(t("p", { groupId: "tarde", dependsOn: [a.id] })).status).toBe("cancelado");

  rotas.clear();
  q.retry(a.id);
  await q.idle("g");
  expect(estados()).toEqual(["listo", "fallido", "cancelado", "cancelado"]);
  q.retry(b.id);
  await q.idle("g");
  expect(estados()).toEqual(["listo", "listo", "listo", "listo"]);
});

it("limita los trabajos simultáneos por tipo", async () => {
  const { q } = await montar();
  const activos = { lento: 0, otro: 0 }, max = { lento: 0, otro: 0 };
  const h = (k: "lento" | "otro") => async () => { max[k] = Math.max(max[k], ++activos[k]); await esperar(5); activos[k]--; };
  q.register("lento", h("lento"), { concurrency: 2 });
  q.register("otro", h("otro"));
  q.start();
  for (let i = 0; i < 9; i++) { q.enqueue(t("lento")); q.enqueue(t("otro")); }
  await q.idle("g");
  expect(max).toEqual({ lento: 2, otro: 4 });
});

it("cancelar aborta lo que corre, detiene lo pendiente y no reintenta", async () => {
  const { q } = await montar();
  let inicios = 0, abortado = false;
  q.register("largo", async (_p, ctx) => { inicios++; try { await hastaAbortar(ctx); } finally { abortado = true; } }, { concurrency: 1 });
  q.register("x", async () => 1);
  q.start();
  const a = q.enqueue(t("largo"));
  q.enqueue(t("largo"));
  const fuera = q.enqueue(t("x", { groupId: "otro", dependsOn: [a.id] }));
  await hasta(() => inicios === 1);
  q.cancelGroup("g");
  expect((await q.idle("g")).map((j) => j.status)).toEqual(["cancelado", "cancelado"]);
  expect(q.get(fuera.id)!.status).toBe("cancelado");
  await esperar(30);
  expect([inicios, abortado]).toEqual([1, true]);
});

it("un manejador cancelado que ignora la señal no encola ni pisa el estado", async () => {
  const { q } = await montar();
  let corriendo = 0, vez = 0, max = 0;
  let soltar!: () => void;
  const puerta = new Promise<void>((r) => { soltar = r; });
  q.register("sordo", async () => {
    max = Math.max(max, ++corriendo);
    try {
      if (++vez > 1) return "segunda";
      await puerta;
      q.enqueue(t("sordo"));
    } finally { corriendo--; }
  });
  q.start();
  const j = q.enqueue(t("sordo"));
  await hasta(() => vez === 1);
  q.cancelGroup("g");
  q.retry(j.id);
  await esperar(10);
  expect(vez).toBe(1);
  soltar();
  expect(await q.idle("g")).toMatchObject([{ id: j.id, status: "listo", result: "segunda" }]);
  expect(max).toBe(1);
});

it("tras un cierre ordenado continúa con su state, sin gastar intento ni duplicar", async () => {
  const dir = carpeta();
  let generaciones = 0;
  const registrar = (q: Awaited<ReturnType<typeof montar>>["q"], terminar: boolean) => {
    q.register("previo", async () => { generaciones++; });
    q.register("video", async (_p, ctx) => {
      if (!ctx.job.state) { generaciones++; ctx.save({ externalId: "ext-1" }); }
      if (!terminar) await hastaAbortar(ctx);
      return ctx.job.state;
    });
  };
  const a = await montar(dir);
  registrar(a.q, false);
  a.q.start();
  const p = a.q.enqueue(t("previo"));
  const v = a.q.enqueue(t("video", { dependsOn: [p.id], maxAttempts: 1 }));
  await hasta(() => a.q.get(v.id)!.state !== null);
  await a.cerrar();

  const b = await montar(dir);
  registrar(b.q, true);
  b.q.start();
  expect(await b.q.idle("g")).toMatchObject([
    { id: p.id, status: "listo" },
    { id: v.id, status: "listo", attempts: 1, result: { externalId: "ext-1" } },
  ]);
  expect(generaciones).toBe(2);
});

it("recupera lo que quedó corriendo tras una caída del proceso", async () => {
  const dir = carpeta();
  const a = await montar(dir);
  const j = a.q.enqueue(t("video"));
  a.db.prepare(`UPDATE trabajos SET status = 'corriendo', attempts = 1, state = '"ext"' WHERE id = ?`).run(j.id);
  await a.cerrar();
  const b = await montar(dir);
  b.q.register("video", async (_p, ctx) => ctx.job.state);
  b.q.start();
  expect(await b.q.idle("g")).toMatchObject([{ status: "listo", attempts: 2, result: "ext" }]);
});

it("un trabajo que tumba el proceso no se repite sin fin", async () => {
  const dir = carpeta();
  const a = await montar(dir);
  const j = a.q.enqueue(t("video", { maxAttempts: 1 }));
  a.db.prepare("UPDATE trabajos SET status = 'corriendo', attempts = 1 WHERE id = ?").run(j.id);
  await a.cerrar();
  const b = await montar(dir);
  let veces = 0;
  b.q.register("video", async () => { veces++; });
  b.q.start();
  expect(await b.q.idle("g")).toMatchObject([{ status: "fallido" }]);
  expect(veces).toBe(0);
});

it("un reintento que vence mientras se reparte no se queda parado", async () => {
  const { q } = await montar();
  let n = 0;
  q.register("a", async () => { if (++n === 1) throw new Error("otra vez"); });
  q.start();
  // Reloj que avanza 1 ms en cada lectura: el vencimiento cae entre dos lecturas seguidas.
  const real = Date.now;
  let paso = 0;
  Date.now = () => real() + paso++;
  try {
    q.enqueue(t("a"));
    expect(await q.idle("g", 5000)).toMatchObject([{ status: "listo", attempts: 2 }]);
  } finally { Date.now = real; }
});

it("idle vence con un error si el grupo no termina", async () => {
  const { q } = await montar();
  q.enqueue(t("x"));
  await expect(q.idle("g", 10)).rejects.toThrow("x pendiente");
  expect(await q.idle("vacío")).toEqual([]);
});

it("el límite por hora espera cupo, se puede abortar y sobrevive a reinicios", async () => {
  const dir = carpeta();
  const a = await montar(dir);
  await a.ctx.services.limites.tomar("bot", 2);
  await a.ctx.services.limites.tomar("bot", 2);
  await a.ctx.services.limites.tomar("otra", 1);
  await a.cerrar();

  const b = await montar(dir);
  const { limites } = b.ctx.services;
  const corte = new AbortController();
  const abortada = limites.tomar("bot", 2, corte.signal);
  corte.abort();
  await expect(abortada).rejects.toThrow();
  // El uso más antiguo caduca dentro de 60 ms.
  b.db.prepare("UPDATE limites_uso SET at = ? WHERE rowid = (SELECT MIN(rowid) FROM limites_uso WHERE clave = 'bot')").run(Date.now() - 3_600_000 + 60);
  const inicio = Date.now();
  await limites.tomar("bot", 2);
  expect(Date.now() - inicio).toBeGreaterThanOrEqual(50);
  const alCerrar = expect(limites.tomar("bot", 2)).rejects.toThrow();
  await b.cerrar();
  await alCerrar;
});
