import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { ErrorDefinitivo, type Almacen } from "../src/server/contracts.ts";
import { MODELOS } from "../src/server/engines/runware/modelos.ts";
import { crearMotorRunware } from "../src/server/engines/runware/motor.ts";
import { crearTarea, type Adjunto } from "../src/server/engines/runware/tarea.ts";
import { crearMotores } from "../src/server/engines/registry.ts";
import type { Aspecto, PedidoImagen, PedidoMotor, PedidoMusica, PedidoVideo, PedidoVoz } from "../src/shared/engine.ts";
import { PEDIDOS, probarMotor } from "./engine-contract.ts";
import esquemas from "./fixtures/runware-esquemas.json" with { type: "json" };
import { appDePrueba } from "./helpers.ts";
import { incumple } from "./json-schema.ts";
import { falsoRunware, fallo } from "./runware-falso.ts";

const CLAVE = "clave-de-prueba-0123456789";
const cierres: (() => void)[] = [];
afterEach(() => { for (const c of cierres.splice(0)) c(); });

type Falso = Awaited<ReturnType<typeof falsoRunware>>;
async function montar(rw: Falso, dir?: string, cambiar = (s: Almacen) => s) {
  const studio = await appDePrueba({}, dir);
  const almacen = cambiar(studio.storage);
  const motor = crearMotorRunware({ env: { RUNWARE_API_KEY: CLAVE }, db: studio.ctx.db, almacen: () => almacen, url: rw.url, esperas: { enviar: 400, consultar: 400, repetir: 5 } });
  const motores = crearMotores({ env: { MOTOR: "runware", ENGINE_POLL_MS: "5", ENGINE_TIMEOUT_MS: "10000" } });
  motores.register(motor);
  return { studio, motor, motores, almacen };
}
async function preparar(respuestas: Parameters<typeof falsoRunware>[0] = {}, cambiar?: (s: Almacen) => Almacen) {
  const rw = await falsoRunware(respuestas);
  cierres.push(rw.cerrar);
  return { rw, ...(await montar(rw, undefined, cambiar)) };
}
const error = async (p: Promise<unknown>) => {
  const e = await p.then(() => { throw new Error("debía fallar"); }, (x: Error) => x);
  expect(`${e.message} ${String(e.cause ?? "")}`).not.toContain(CLAVE);
  return e;
};

probarMotor("Runware", async () => {
  const { rw, motor, almacen } = await preparar();
  return { motor, almacen, fallar: (p) => { rw.respuestas.consultar = { status: 400, json: fallo("failedGeneration", "The model could not finish", { retryable: false }) }; return p; } };
});

it("avisa de lo que se cobró de verdad, también en lo que no sirve", async () => {
  const { rw, motores } = await preparar();
  const cobros: number[] = [];
  motores.alCobrar((_, usd) => cobros.push(usd));
  for (const kind of ["text", "image", "video", "voice"] as const) await motores.run(PEDIDOS[kind]);
  expect(cobros).toEqual([0.0123, 0.0123, 0.0123, 0.0123]);
  rw.respuestas.consultar = { status: 400, json: fallo("invalidProviderContent", "Refused") };
  await error(motores.run({ ...PEDIDOS.text, prompt: "otro" }));
  expect(cobros.at(-1)).toBe(0);
});

describe("cada modelo recibe un pedido válido según su esquema oficial", () => {
  const foto = (n: number, role: Adjunto["role"] = "product"): Adjunto => ({ role, familia: "image", url: `https://ejemplo.test/${n}.png` });
  const ASPECTOS: Aspecto[] = ["9:16", "1:1", "4:5", "16:9"];
  for (const m of MODELOS) it(m.id, () => {
    const casos: [PedidoMotor, Adjunto[]][] = [];
    if (m.kind === "text") casos.push([PEDIDOS.text, []], [PEDIDOS.text, [foto(1), { role: "media", familia: "audio", url: "https://ejemplo.test/a.mp3" }, { role: "media", familia: "video", url: "https://ejemplo.test/a.mp4" }]]);
    if (m.kind === "image" || m.kind === "video") for (const aspect of ASPECTOS) {
      const refs = m.referencias ? [[], [foto(1)], Array.from({ length: m.referencias.max }, (_, i) => foto(i))] : [[]];
      if (m.kind === "image") for (const r of refs) casos.push([{ ...PEDIDOS.image, aspect }, r]);
      else for (const seconds of [1, 5, m.segundos.max]) for (const r of [...refs, [foto(0, "first_frame")]])
        casos.push([{ ...PEDIDOS.video, aspect, seconds, audio: !!m.audio, ...(m.audio && { speech: { text: "Hola", language: "es-MX" } }) }, r]);
    }
    if (m.kind === "voice") for (const voice of Object.keys(m.voces)) for (const quien of ["mujer", "hombre"])
      casos.push([{ ...PEDIDOS.voice, voice, style: `Alegre. Es la voz de esta persona: ${quien} de 30 años` }, []]);
    if (m.kind === "music") casos.push([PEDIDOS.music, []], [{ ...PEDIDOS.music, seconds: 33, lyrics: "Con mi licuadora nueva yo bailo", language: "es-MX" }, []]);
    expect(casos.length).toBeGreaterThan(0);
    for (const [pedido, adjuntos] of casos) {
      const tarea = { taskUUID: "50836053-a0ee-4cf5-b9d6-ae7c5d140ada", ...crearTarea(m, { ...pedido, model: m.id }, adjuntos) };
      expect(incumple((esquemas as Record<string, any>)[m.air], tarea), JSON.stringify(tarea).slice(0, 600)).toEqual([]);
    }
  });
});

describe("lo que se envía", () => {
  it("un clip con primer cuadro no manda las demás fotos y dice el texto exacto", async () => {
    const { rw, motores, almacen, studio } = await preparar();
    const dir = studio.dir;
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=64x112:d=1:r=1", "-frames:v", "1", `${dir}/f.png`]);
    const key = almacen.nuevaClave("png");
    await almacen.put(key, { path: `${dir}/f.png` }, "image/png");
    const pedido: PedidoVideo = { ...PEDIDOS.video, seconds: 1, audio: true, speech: { text: "Pruébala hoy", language: "es-MX", speaker: "A" }, inputs: [{ role: "first_frame", key }, { role: "product", key }] };
    await motores.run(pedido);
    const [t] = rw.tareas;
    expect(t).toMatchObject({ model: "pixverse:pixverse@7", resolution: "720p", settings: { audio: true }, deliveryMethod: "async" });
    expect(t.inputs).toEqual({ frameImages: [{ image: expect.stringMatching(/^data:image\/png;base64,/), frame: "first" }] });
    expect(t.positivePrompt).toContain('La persona A dice exactamente, en el idioma «es-MX»: "Pruébala hoy"');
    expect([...rw.claves]).toEqual([`Bearer ${CLAVE}`]);
  });

  it("con R2 manda direcciones, no los archivos", async () => {
    const { rw, motores } = await preparar({}, (s) => Object.assign(Object.create(s) as Almacen, {
      remoto: true, head: async (k: string) => (k === "foto.png" ? { size: 9, contentType: "image/png" } : s.head(k)), presignGet: async () => "https://r2.test/foto.png",
    }));
    await motores.run({ ...PEDIDOS.image, inputs: [{ role: "product", key: "foto.png" }] });
    expect(rw.tareas[0].inputs).toEqual({ referenceImages: ["https://r2.test/foto.png"] });
  });

  it("los clips mudos van al modelo barato y los que hablan a uno con sonido", async () => {
    const { rw, motores } = await preparar();
    await motores.run({ ...PEDIDOS.video, audio: false });
    await motores.run(PEDIDOS.video);
    expect(rw.tareas.map((t) => t.model)).toEqual(["bytedance:2@2", "pixverse:pixverse@7"]);
  });

  it("la voz corresponde a la persona descrita", () => {
    const m = MODELOS.find((x) => x.id === "gemini-3.8-flash-tts")!;
    const voz = (style?: string) => (crearTarea(m, { ...PEDIDOS.voice, voice: "cercano", style } as PedidoVoz, []) as any).speech.voice;
    expect(voz("Es la voz de esta persona: mujer de 40 años con su hombre")).toBe("Callirrhoe");
    expect(voz("Es la voz de esta persona: hombre joven")).toBe("Achird");
    expect(voz("Tono amable para una mujer")).toBe("Achird");
  });

  it("no paga lo que el modelo no puede hacer", async () => {
    const { rw, motores } = await preparar();
    const casos: [PedidoMotor, RegExp][] = [
      [{ ...PEDIDOS.video, model: "h3-lite", audio: true }, /no genera sonido/],
      [{ ...PEDIDOS.video, model: "seedance-1-pro-fast", audio: false, seconds: 25 }, /hasta 12 s/],
      [{ ...PEDIDOS.image, model: "seedream-4.5", prompt: "x".repeat(3001) }, /3000 caracteres/],
      [{ ...PEDIDOS.music, seconds: 400 } as PedidoMusica, /300 s/],
      [{ ...PEDIDOS.voice, voice: "robot" }, /robot/],
      [{ ...PEDIDOS.image, model: "otro" } as PedidoImagen, /no tiene el modelo «otro»/],
      [{ ...PEDIDOS.image, inputs: [{ role: "product", key: "no-existe.png" }] }, /No existe el archivo/],
    ];
    for (const [p, r] of casos) {
      const e = await error(motores.run(p));
      expect(e).toBeInstanceOf(ErrorDefinitivo);
      expect(e.message).toMatch(r);
    }
    expect(rw.tareas).toHaveLength(0);
  });
});

describe("no pagar dos veces", () => {
  it("si se corta la respuesta, repite con el mismo id y usa el pedido que ya existe", async () => {
    const { rw, motores } = await preparar({ crear: ["cortar-tras-crear"] });
    expect((await motores.run(PEDIDOS.image)).key).toBeTruthy();
    expect(rw.tareas).toHaveLength(2);
    expect(rw.creadas.size).toBe(1);
  });

  it("si nunca contesta, el siguiente intento sigue con el mismo id, también tras reiniciar", async () => {
    const { rw, motores, studio } = await preparar({ crear: ["cortar", "cortar", "cortar"] });
    expect((await error(motores.run(PEDIDOS.image))).message).toMatch(/No hubo respuesta/);
    await studio.cerrar();
    const otra = await montar(rw, studio.dir);
    expect((await otra.motores.run(PEDIDOS.image)).key).toBeTruthy();
    expect(new Set(rw.tareas.map((t) => t.taskUUID)).size).toBe(1);
  });

  it("dos pedidos iguales a la vez son dos pedidos", async () => {
    const { rw, motores } = await preparar();
    const [a, b] = await Promise.all([motores.run(PEDIDOS.image), motores.run(PEDIDOS.image)]);
    expect(a.key).not.toBe(b.key);
    expect(rw.creadas.size).toBe(2);
  });

  it("un fallo al consultar o al bajar no pide otro", async () => {
    const { rw, motores } = await preparar({
      consultar: ["cortar", { status: 429, json: fallo("serviceOverloaded", "busy") }, { status: 402, json: fallo("insufficientCredits", "no money") }, { status: 503, texto: "caído" }],
      archivo: [{ status: 404, texto: "" }, "cortar"],
    });
    expect((await motores.run(PEDIDOS.image)).key).toBeTruthy();
    expect(rw.creadas.size).toBe(1);
  });
});

describe("errores", () => {
  it.each([
    [{ status: 401, json: fallo("invalidApiKey", "Invalid") }, /no aceptó la clave/, true],
    [{ status: 402, json: fallo("insufficientCredits", "Top up") }, /No hay saldo/, true],
    [{ status: 400, json: fallo("invalidParameter", `Bad ${CLAVE} https://x.test/a?b=1`, { parameter: "duration" }) }, /Bad \[clave\] \[enlace\] \(duration\)/, true],
    [{ status: 403, json: fallo("rejectedContent", "Not allowed") }, /refused: Not allowed/, true],
    [{ status: 429, json: fallo("serviceOverloaded", "busy") }, /demasiados pedidos/, false],
  ])("al crear: %j", async (r, mensaje, definitivo) => {
    const { motores, studio } = await preparar({ crear: r });
    const e = await error(motores.run(PEDIDOS.image));
    expect(e.message).toMatch(mensaje);
    expect(e instanceof ErrorDefinitivo).toBe(definitivo);
    expect(studio.ctx.db.prepare("SELECT COUNT(*) AS n FROM runware_envios").get()).toEqual({ n: definitivo ? 0 : expect.any(Number) });
  });

  it("espera el cupo y sigue", async () => {
    const { rw, motores } = await preparar({ crear: [{ status: 429, json: fallo("serviceOverloaded", "busy") }] });
    expect((await motores.run(PEDIDOS.image)).key).toBeTruthy();
    expect(rw.tareas).toHaveLength(2);
  });

  it("un contenido rechazado no se repite; un tropiezo del proveedor sí se puede", async () => {
    const { motores, rw } = await preparar();
    // El último es el que da Seedance cuando no acepta una cara.
    for (const codigo of ["rejectedContent", "sensitiveContentDetected", "invalidProviderContent"]) {
      rw.respuestas.consultar = { status: 403, json: fallo(codigo, "Policy") };
      const e = await error(motores.run(PEDIDOS.image));
      expect(e, codigo).toBeInstanceOf(ErrorDefinitivo);
      expect(e.message).toMatch(/refused: Policy/);
    }
    rw.respuestas.consultar = { status: 500, json: fallo("unavailableProvider", "Down", { retryable: true }) };
    expect(await error(motores.run(PEDIDOS.image))).not.toBeInstanceOf(ErrorDefinitivo);
  });

  it("texto que no es JSON", async () => {
    const { rw, motores } = await preparar();
    rw.responderTexto("Claro, aquí va");
    expect((await error(motores.run(PEDIDOS.text))).message).toMatch(/no es JSON válido/);
  });
});

it("precios: exactos en imagen, clips y nunca desconocidos", async () => {
  const { motor } = await preparar();
  const costo = (p: Partial<PedidoMotor> & { kind: PedidoMotor["kind"] }) => motor.costo!({ ...PEDIDOS[p.kind], ...p } as PedidoMotor);
  expect(costo({ kind: "image" })).toBe(0.06895);
  expect(costo({ kind: "video", seconds: 5, audio: false })).toBeCloseTo(0.1092);
  expect(costo({ kind: "video", seconds: 6 })).toBeCloseTo(0.42);
  for (const kind of ["text", "voice", "music"] as const) expect(costo({ kind, prompt: "-" })).toBeGreaterThan(0);
});
