import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { Detencion, ErrorDefinitivo, sigueEnMarcha, type Almacen } from "../src/server/contracts.ts";
import { ejemploDeEsquema } from "../src/server/engines/mock/esquema.ts";
import { crearMotorMock } from "../src/server/engines/mock/motor.ts";
import { registrarRespuestaMock } from "../src/server/engines/mock/respuestas.ts";
import { crearMotores } from "../src/server/engines/registry.ts";
import { Angulo, Guion } from "../src/shared/schemas.ts";
import type { EstadoMotor, Motor, PedidoMotor } from "../src/shared/engine.ts";
import { PEDIDOS, probarMotor, sondear } from "./engine-contract.ts";
import { appDePrueba } from "./helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "engines-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function almacenDePrueba(): Almacen {
  const tipos = new Map<string, string>();
  const ruta = (k: string) => join(dir, k);
  const noUsado = async (): Promise<never> => { throw new Error("no usado"); };
  const head = async (key: string) => existsSync(ruta(key)) ? { key, size: statSync(ruta(key)).size, contentType: tipos.get(key)! } : null;
  return {
    remoto: false, head, presignGet: noUsado, presignPut: noUsado,
    async put(key, data, contentType) {
      if ("path" in data) copyFileSync(data.path, ruta(key)); else writeFileSync(ruta(key), data);
      tipos.set(key, contentType);
      return (await head(key))!;
    },
    get: async (k) => readFileSync(ruta(k)),
    local: async (k) => ruta(k),
    delete: async (k) => rmSync(ruta(k), { force: true }),
    nuevaClave: (ext) => `${randomUUID()}.${ext}`,
  };
}

function conMock(env: Record<string, string> = {}) {
  const almacen = almacenDePrueba();
  const motor = crearMotorMock(() => almacen);
  const motores = crearMotores({ env: { ENGINE_POLL_MS: "5", ...env } });
  motores.register(motor);
  return { almacen, motor, motores };
}

/** Motor cuyo estado decide la prueba. */
function motorGuiado(id: string, extra: Partial<Pick<Motor, "falta" | "start" | "costo" | "kinds">> = {}) {
  return {
    id, nombre: id.toUpperCase(), kinds: ["image"], falta: () => null,
    start: vi.fn(async (_p: PedidoMotor) => ({ externalId: `${id}-1` })),
    poll: vi.fn(async (_id: string): Promise<EstadoMotor> => ({ status: "running" })),
    cancel: vi.fn(async (_id: string) => {}),
    ...extra,
  } satisfies Motor;
}
const sinMotor = (env: Record<string, string>, ...ms: Motor[]) => {
  const motores = crearMotores({ env: { ENGINE_POLL_MS: "2", ...env } });
  ms.forEach((m) => motores.register(m));
  return motores;
};

probarMotor("simulado", () => {
  const { motor, almacen } = conMock();
  return { motor, almacen, fallar: (p) => ({ ...p, prompt: `${p.prompt} [[fallo]]` }) };
});

describe("elección de motor", () => {
  it("usa MOTOR y no cambia a otro si le falta algo", () => {
    const listo = motorGuiado("listo");
    const pago = motorGuiado("pago", { falta: () => "falta PAGO_KEY" });
    const m = sinMotor({ MOTOR: "pago" }, listo, pago);
    expect(() => m.resolve("image")).toThrow(/PAGO.*falta PAGO_KEY/);
    expect(() => m.resolve("image")).toThrow(ErrorDefinitivo);
    expect(m.resolve("image", "listo")).toBe(listo);
  });
  it("explica los motores inexistentes y los tipos no admitidos", () => {
    const m = sinMotor({}, motorGuiado("uno"));
    expect(() => m.resolve("image")).toThrow(/«mock» no existe/);
    expect(() => m.resolve("video", "uno")).toThrow(/no genera video/);
  });
  it("lo que un motor no hace lo hace el de por defecto y, si tampoco puede, Grok Bot", () => {
    const parcial = motorGuiado("parcial"), otro = motorGuiado("otro"), base = motorGuiado("base", { kinds: ["text", "voice"] });
    const grok = motorGuiado("grokbot", { kinds: ["text", "voice", "music"] });
    const m = sinMotor({ MOTOR: "base" }, parcial, base, grok);
    expect([m.resolve("image", "parcial"), m.resolve("text", "parcial"), m.resolve("music", "parcial")]).toEqual([parcial, base, grok]);
    expect(sinMotor({ MOTOR: "parcial" }, parcial, grok).resolve("voice")).toBe(grok);
    expect(() => m.resolve("video", "parcial")).toThrow(/PARCIAL no genera video/);
    const sinClave = motorGuiado("grokbot", { kinds: ["text"], falta: () => "falta CLAVE" });
    expect(() => sinMotor({ MOTOR: "otro" }, otro, sinClave).resolve("text")).toThrow(/OTRO no genera texto y GROKBOT.*falta CLAVE/);
  });
  it("el simulado nunca completa a otro, pero solo o elegido sigue sirviendo", () => {
    const pago = motorGuiado("pago"), mock = motorGuiado("mock", { kinds: ["text", "image"] }), grok = motorGuiado("grokbot", { kinds: ["text"] });
    for (const env of [{}, { MOTOR: "mock" }] as Record<string, string>[]) {
      expect(sinMotor(env, pago, mock, grok).resolve("text", "pago")).toBe(grok);
      expect(() => sinMotor(env, pago, mock).resolve("text", "pago")).toThrow(/PAGO no genera texto/);
      expect(sinMotor(env, pago, mock).resolve("text")).toBe(mock);
    }
    expect(sinMotor({ MOTOR: "pago" }, pago, mock).resolve("text", "mock")).toBe(mock);
  });
  it("no admite dos motores con el mismo id", () => expect(() => sinMotor({}, motorGuiado("a"), motorGuiado("a"))).toThrow(/ya está/));
});

describe("run", () => {
  it.each<[string, PedidoMotor]>([
    ["sin texto", { ...PEDIDOS.image, prompt: " " }],
    ["cero segundos", { ...PEDIDOS.video, seconds: 0 }],
    ["segundos no numéricos", { ...PEDIDOS.music, seconds: NaN }],
    ["texto sin esquema", { kind: "text", prompt: "hola" } as unknown as PedidoMotor],
  ])("rechaza el pedido %s sin iniciar", async (_n, pedido) => {
    const { motor, motores } = conMock();
    const start = vi.spyOn(motor, "start");
    await expect(motores.run(pedido)).rejects.toThrow(ErrorDefinitivo);
    expect(start).not.toHaveBeenCalled();
  });

  it("anula el pedido al abortar", async () => {
    const g = motorGuiado("g");
    const corte = new AbortController();
    const p = sinMotor({ MOTOR: "g" }, g).run(PEDIDOS.image, { signal: corte.signal });
    setTimeout(() => corte.abort(new Error("cancelado por la persona")), 30);
    await expect(p).rejects.toThrow("cancelado por la persona");
    expect(g.cancel).toHaveBeenCalledExactlyOnceWith("g-1");
  });

  it("anula también un pedido que se crea después de abortar", async () => {
    const g = motorGuiado("g", { start: () => new Promise((ok) => setTimeout(() => ok({ externalId: "tarde" }), 40)) });
    await expect(sinMotor({ MOTOR: "g" }, g).run(PEDIDOS.image, { signal: AbortSignal.timeout(5) })).rejects.toThrow();
    await vi.waitFor(() => expect(g.cancel).toHaveBeenCalledWith("tarde"));
  });

  it("se rinde al agotar el tiempo, y deja que se pueda retomar", async () => {
    const g = motorGuiado("g");
    const e = await sinMotor({ MOTOR: "g", ENGINE_TIMEOUT_MS: "40" }, g).run(PEDIDOS.image).catch((x) => x);
    expect(e.message).toMatch(/no respondió/);
    expect(e).not.toBeInstanceOf(ErrorDefinitivo);
    expect(g.cancel).not.toHaveBeenCalled();
  });

  it("tolera cortes breves al consultar", async () => {
    const g = motorGuiado("g");
    g.poll.mockRejectedValueOnce(new Error("red")).mockResolvedValueOnce({ status: "done", result: { key: "a.png" } });
    expect(await sinMotor({ MOTOR: "g" }, g).run(PEDIDOS.image)).toEqual({ key: "a.png", motor: "g" });
  });

  it("una caída larga no pierde el pedido antes del límite, y el error la menciona", async () => {
    const g = motorGuiado("g");
    for (let i = 0; i < 12; i++) g.poll.mockRejectedValueOnce(new Error("red caída"));
    g.poll.mockResolvedValueOnce({ status: "done", result: { key: "a.png" } });
    expect((await sinMotor({ MOTOR: "g" }, g).run(PEDIDOS.image)).key).toBe("a.png");
    g.poll.mockRejectedValue(new Error("red caída"));
    await expect(sinMotor({ MOTOR: "g", ENGINE_TIMEOUT_MS: "60" }, g).run(PEDIDOS.image)).rejects.toThrow(/no respondió.*red caída/);
    g.poll.mockClear().mockRejectedValue(new ErrorDefinitivo("clave no válida"));
    await expect(sinMotor({ MOTOR: "g" }, g).run(PEDIDOS.image)).rejects.toThrow("clave no válida");
    expect(g.poll).toHaveBeenCalledOnce();
  });

  it("el límite cuenta desde que el pedido salió", async () => {
    const g = motorGuiado("g", { start: () => new Promise((ok) => setTimeout(() => ok({ externalId: "g-1" }), 150)) });
    g.poll.mockResolvedValueOnce({ status: "running" }).mockResolvedValue({ status: "done", result: { key: "a.png" } });
    expect((await sinMotor({ MOTOR: "g", ENGINE_TIMEOUT_MS: "100" }, g).run(PEDIDOS.image)).key).toBe("a.png");
  });

  it("si un pedido retomado también agota el tiempo, lo olvida", async () => {
    const g = motorGuiado("g");
    const m = sinMotor({ MOTOR: "g", ENGINE_TIMEOUT_MS: "40" }, g);
    let id = "";
    const intento = () => m.run(PEDIDOS.image, { resumeId: id, onStart: (x) => { id = x; } }).catch((e) => e.message);
    const vistos: string[] = [];
    for (let i = 0; i < 3; i++) { expect(await intento()).toMatch(/no respondió/); vistos.push(id); }
    expect(vistos).toEqual(["g-1", "", "g-1"]);
    expect(g.start).toHaveBeenCalledTimes(2);
  });

  it("de pago: si anular no detiene el pedido retomado, no se paga otro", async () => {
    const g = motorGuiado("g", { costo: () => 0.5 });
    const m = sinMotor({ MOTOR: "g", ENGINE_TIMEOUT_MS: "40" }, g);
    let id = "";
    const intento = () => m.run(PEDIDOS.image, { resumeId: id, onStart: (x) => { id = x; } }).catch((e) => e);
    const primero = await intento();
    expect(primero).not.toBeInstanceOf(ErrorDefinitivo);
    const segundo = await intento();
    expect(segundo).toBeInstanceOf(ErrorDefinitivo);
    expect(segundo.message).toMatch(/sigue en marcha y no se paga otro/);
    expect([primero, segundo].map(sigueEnMarcha)).toEqual([true, true]);
    expect(id).toBe("g-1");
    expect(g.start).toHaveBeenCalledOnce();
    expect(g.cancel).toHaveBeenCalledOnce();
    // Anulado de verdad, el siguiente intento sí puede pedir otro.
    g.cancel.mockImplementation(async () => { g.poll.mockResolvedValue({ status: "failed", error: "anulado", retryable: false }); });
    const tercero = await intento();
    expect([id, sigueEnMarcha(tercero), tercero instanceof ErrorDefinitivo]).toEqual(["", false, false]);
  });

  it.each<[string, number, number | undefined]>([["en su último intento", 1, undefined], ["dos veces y no se pudo anular", 3, 0.5]])(
    "un trabajo que agota el tiempo %s conserva el pedido: reintentarlo a mano lo retoma", async (_n, maxAttempts, costo) => {
      const s = await appDePrueba({ MOTOR: "g", ENGINE_POLL_MS: "2", ENGINE_TIMEOUT_MS: "40", JOBS_BACKOFF_MS: "1" });
      const g = motorGuiado("g", { costo: () => costo ?? null });
      s.ctx.engines.register(g);
      s.ctx.queue.register("prueba", async (_p, { job, signal, save }) => s.ctx.engines.run(PEDIDOS.image, {
        signal, resumeId: (job.state as { id?: string } | null)?.id, onStart: (id) => save({ id }),
      }));
      s.start();
      const { id } = s.ctx.queue.enqueue({ type: "prueba", groupId: "x", payload: {}, maxAttempts });
      expect(await s.ctx.queue.idle("x")).toMatchObject([{ status: "fallido", state: { id: "g-1" } }]);
      g.poll.mockResolvedValue({ status: "done", result: { key: "a.png" } });
      s.ctx.queue.retry(id);
      expect(await s.ctx.queue.idle("x")).toMatchObject([{ status: "listo", result: { key: "a.png" } }]);
      expect(g.start).toHaveBeenCalledOnce();
    });

  it("un servicio que no contesta ni al consultar ni al anular no deja el trabajo esperando", async () => {
    const nunca = () => new Promise<never>(() => {});
    const m = (g: Motor) => sinMotor({ MOTOR: "g", ENGINE_TIMEOUT_MS: "40" }, g);
    const mudo = motorGuiado("g");
    mudo.poll.mockImplementation(nunca);
    const onStart = vi.fn();
    await expect(m(mudo).run(PEDIDOS.image, { resumeId: "viejo", onStart })).rejects.toThrow(/no respondió/);
    // No se sabe si terminó: se conserva para no pagar otro.
    expect(onStart).not.toHaveBeenCalled();

    const sinAnular = motorGuiado("g");
    sinAnular.cancel.mockImplementation(nunca);
    await expect(m(sinAnular).run(PEDIDOS.image, { resumeId: "viejo", onStart })).rejects.toThrow(/no respondió/);
    expect(onStart).toHaveBeenCalledExactlyOnceWith("");
  }, 3000);

  it("al apagar guarda el id de un pedido que se estaba enviando", async () => {
    const g = motorGuiado("g", { start: () => new Promise((ok) => setTimeout(() => ok({ externalId: "tarde" }), 60)) });
    const corte = new AbortController();
    const onStart = vi.fn();
    setTimeout(() => corte.abort(new Detencion("fin")), 10);
    await expect(sinMotor({ MOTOR: "g" }, g).run(PEDIDOS.image, { signal: corte.signal, onStart })).rejects.toThrow(Detencion);
    expect(onStart).toHaveBeenCalledExactlyOnceWith("tarde");
    expect(g.cancel).not.toHaveBeenCalled();
  });

  it("un pedido perdido se repite una vez en el momento, y si se pierde otra vez falla", async () => {
    const perdido = { status: "failed", error: "no respondió", perdido: true } as const;
    const g = motorGuiado("g");
    g.poll.mockResolvedValueOnce(perdido).mockResolvedValueOnce({ status: "done", result: { key: "b.png" } });
    const m = sinMotor({ MOTOR: "g" }, g);
    expect((await m.run(PEDIDOS.image)).key).toBe("b.png");
    expect(g.start).toHaveBeenCalledTimes(2);
    g.poll.mockResolvedValue(perdido);
    await expect(m.run(PEDIDOS.image)).rejects.toThrow("no respondió");
    expect(g.start).toHaveBeenCalledTimes(4);
  });

  it("si el pedido retomado ya había fallado, inicia uno nuevo", async () => {
    const g = motorGuiado("g");
    g.poll.mockImplementation(async (id) => id === "viejo" ? { status: "failed", error: "x" } : { status: "done", result: { key: "b.png" } });
    const onStart = vi.fn();
    expect((await sinMotor({ MOTOR: "g" }, g).run(PEDIDOS.image, { resumeId: "viejo", onStart })).key).toBe("b.png");
    expect(onStart).toHaveBeenCalledExactlyOnceWith("g-1");
  });
});

describe("motor simulado", () => {
  it("crea un clip vertical con la duración pedida y solo con sonido si se pide", async () => {
    const { motores, almacen } = conMock();
    const r = await motores.run({ ...PEDIDOS.video, seconds: 2.5, audio: false } as PedidoMotor);
    const s = await sondear(await almacen.local(r.key!));
    expect(Number(s.format.duration)).toBeCloseTo(2.5, 1);
    expect(s.streams).toHaveLength(1);
    expect(s.streams[0]).toMatchObject({ r_frame_rate: "24/1" });
    expect(s.streams[0]!.width! / s.streams[0]!.height!).toBeCloseTo(9 / 16, 2);
    const con = await motores.run(PEDIDOS.video);
    expect((await sondear(await almacen.local(con.key!))).streams.map((x) => x.codec_type).sort()).toEqual(["audio", "video"]);
  });

  it("da a cada texto su propia imagen", async () => {
    const { motores, almacen } = conMock();
    const bytes = async (prompt: string) => almacen.get((await motores.run({ ...PEDIDOS.image, prompt })).key!);
    const [a, b, a2] = await Promise.all([bytes("rojo"), bytes("azul"), bytes("rojo")]);
    expect(a).not.toEqual(b);
    expect(a).toEqual(a2);
  });

  it("la voz dura lo que el texto y marca cada palabra", async () => {
    const { motores, almacen } = conMock();
    const prompt = "Uno dos tres cuatro cinco seis siete ocho nueve diez once doce.";
    const r = await motores.run({ ...PEDIDOS.voice, prompt });
    expect(r.duration).toBeCloseTo(5, 1);
    expect(Number((await sondear(await almacen.local(r.key!))).format.duration)).toBeCloseTo(5, 0);
    expect(r.words!.map((w) => w.text).join(" ")).toBe(prompt);
    r.words!.forEach((w, i) => {
      expect(w.end).toBeGreaterThan(w.start);
      expect(w.start).toBe(i ? r.words![i - 1]!.end : 0);
    });
  });

  it("falla siempre o una sola vez según la marca", async () => {
    const { motores } = conMock();
    await expect(motores.run({ ...PEDIDOS.image, prompt: "x [[fallo]]" })).rejects.toThrow(ErrorDefinitivo);
    const p = { ...PEDIDOS.image, prompt: "x [[fallo-una-vez:c1]]" };
    const e = await motores.run(p).catch((x) => x);
    expect(e.message).toMatch(/Simulado: fallo simulado/);
    expect(e).not.toBeInstanceOf(ErrorDefinitivo);
    expect((await motores.run(p)).key).toBeTruthy();
    await expect(motores.run({ ...p, prompt: "x [[fallo-una-vez:c2]]" })).rejects.toThrow();
  });

  it("retoma un pedido tras reiniciar el servidor", async () => {
    const antes = conMock();
    const { externalId } = await antes.motor.start(PEDIDOS.image);
    const despues = conMock();
    const start = vi.spyOn(despues.motor, "start");
    expect((await despues.motores.run(PEDIDOS.image, { resumeId: externalId })).key).toBeTruthy();
    expect(start).not.toHaveBeenCalled();
  });
});

describe("texto simulado", () => {
  let quitar: (() => void) | undefined;
  afterEach(() => { quitar?.(); quitar = undefined; });

  it("cumple los esquemas del producto con elementos distintos", async () => {
    const { motores } = conMock();
    const Angulos = z.object({ angulos: z.array(Angulo).min(5).max(5) });
    const correr = async (s: z.ZodType) => (await motores.run({ kind: "text", prompt: "p", jsonSchema: z.toJSONSchema(s) as Record<string, unknown> })).json;
    const { angulos } = Angulos.parse(await correr(Angulos));
    expect(new Set(angulos.map((a) => a.gancho)).size).toBe(5);
    expect(Guion.parse(await correr(Guion)).escenas.map((e) => e.numero)).toEqual([1, 2, 3]);
  });

  type Nodo = { nombre: string; hijos: Nodo[] };
  const Nodo: z.ZodType<Nodo> = z.lazy(() => z.object({ nombre: z.string().min(1), hijos: z.array(Nodo) }));
  it.each<[string, z.ZodType]>([
    ["límites", z.object({ a: z.string().min(80).max(90), b: z.string().max(12), n: z.number().min(0.2).max(0.4), i: z.int().min(7).max(9), g: z.number().gt(0).lt(1), m: z.number().multipleOf(5) })],
    ["uniones", z.array(z.discriminatedUnion("t", [z.object({ t: z.literal("a"), x: z.number() }), z.object({ t: z.literal("b"), y: z.boolean() })])).length(4)],
    ["nulos y opcionales", z.object({ a: z.string().nullable(), b: z.null(), c: z.enum(["x", "y"]).optional() })],
    ["patrones", z.object({ color: z.string().regex(/^#[0-9a-f]{6}$/), pais: z.string().regex(/^[A-Z]{2}$/), slug: z.string().regex(/^[a-z0-9-]+$/), mail: z.email(), url: z.url(), fecha: z.iso.date(), clave: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/) })],
    ["tuplas y registros", z.object({ t: z.tuple([z.string(), z.number()]), r: z.record(z.enum(["uno", "dos"]), z.number()) })],
    ["intersección", z.intersection(z.object({ a: z.string() }), z.object({ b: z.number() }))],
    ["lista larga", z.array(z.string().min(1).max(30)).length(40).refine((l) => new Set(l).size === 40)],
    ["recursivo", Nodo],
  ])("cumple %s", (_n, esquema) => {
    for (const semilla of [0, 1, 12345]) {
      const r = esquema.safeParse(ejemploDeEsquema(z.toJSONSchema(esquema), semilla));
      expect(r.error?.issues).toBeUndefined();
    }
  });

  it("usa la respuesta registrada cuando coincide", async () => {
    const { motores } = conMock();
    quitar = registrarRespuestaMock((p) => p.prompt.includes("licuadora"), (p) => ({ titular: `Eco: ${p.prompt.length}` }));
    expect((await motores.run(PEDIDOS.text)).json).toEqual({ titular: `Eco: ${PEDIDOS.text.prompt.length}` });
    expect((await motores.run({ ...PEDIDOS.text, prompt: "otra cosa" })).json).not.toHaveProperty("titular", expect.stringMatching(/^Eco/));
  });
});

it("GET /api/engines describe cada motor", async () => {
  const s = await appDePrueba();
  const lista = (await (await s.app.request("/api/engines")).json()) as { id: string }[];
  expect(lista.find((m) => m.id === "fal")).toMatchObject({ disponible: false, falta: expect.stringContaining("FAL_KEY"), completa: { nombre: null, falta: expect.stringMatching(/Grok Bot, que lo haría, no está listo/) } });
  expect(lista).toContainEqual({
    id: "mock", nombre: "Simulado", kinds: ["text", "image", "video", "voice", "music"], disponible: true, falta: null, porDefecto: true,
  });
});
