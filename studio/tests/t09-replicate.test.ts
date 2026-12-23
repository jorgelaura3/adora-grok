// Todo contra un servidor HTTP local que imita a Replicate: aquí nunca se crea una predicción real.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Detencion, ErrorDefinitivo, type Almacen } from "../src/server/contracts.ts";
import { crearArchivo } from "../src/server/engines/mock/archivos.ts";
import { crearMotores } from "../src/server/engines/registry.ts";
import type { Tiempos } from "../src/server/engines/replicate/api.ts";
import { crearCola } from "../src/server/jobs/cola.ts";
import { planificar } from "../src/server/engines/replicate/entrada.ts";
import { aspectoCercano, MODELOS, precioDe, segundosCercanos, type ModeloVideo } from "../src/server/engines/replicate/modelos.ts";
import { crearMotorReplicate } from "../src/server/engines/replicate/motor.ts";
import type { PedidoMotor, PedidoVideo } from "../src/shared/engine.ts";
import { PEDIDOS, probarMotor } from "./engine-contract.ts";
import { appDePrueba } from "./helpers.ts";

const CLAVE = "clave-de-mentira";
const dir = mkdtempSync(join(tmpdir(), "t09-"));
const medios = {} as Record<"video" | "image", Buffer>;
beforeAll(async () => {
  await crearArchivo({ ...PEDIDOS.video, audio: true }, join(dir, "v.mp4"));
  await crearArchivo(PEDIDOS.image, join(dir, "i.png"));
  await crearArchivo({ ...PEDIDOS.video, aspect: "16:9" }, join(dir, "ancho.mp4"));
  medios.video = readFileSync(join(dir, "v.mp4"));
  medios.image = readFileSync(join(dir, "i.png"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const cierres: (() => void)[] = [];
afterEach(() => { for (const c of cierres.splice(0)) c(); });

type Prediccion = Record<string, any>;
type Manejador = (req: IncomingMessage, res: ServerResponse, cuerpo: Buffer) => boolean | void | Promise<boolean | void>;

async function replicateFalso() {
  const f = {
    url: "", predicciones: new Map<string, Prediccion>(), creadas: [] as { ruta: string; body: any }[],
    peticiones: [] as string[], auth: new Set<string | undefined>(), subidas: 0,
    /** Atiende antes que el comportamiento normal; true = ya respondió. */
    antes: undefined as Manejador | undefined,
    /** Cambios a las predicciones al consultarlas. */
    estado: {} as Prediccion,
    crear(ruta: string, body: any) {
      const id = `pred${String(f.creadas.length).padStart(12, "0")}`;
      f.creadas.push({ ruta, body });
      const [, owner, name] = /^\/models\/([^/]+)\/([^/]+)\/predictions$/.exec(ruta) ?? [];
      const model = `${owner}/${name}`;
      const kind = MODELOS.find((m) => m.id === model)!.kind;
      const p = { id, model, version: "hidden", input: body.input, output: null, error: null, status: "starting", kind, created_at: new Date().toISOString() };
      f.predicciones.set(id, p);
      return p;
    },
  };
  const server = createServer(async (req, res) => {
    const trozos: Buffer[] = [];
    for await (const t of req) trozos.push(t as Buffer);
    const cuerpo = Buffer.concat(trozos);
    const url = new URL(req.url!, f.url);
    const json = (status: number, v: unknown) => void res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(v));
    f.peticiones.push(`${req.method} ${url.pathname}`);
    if (!url.pathname.startsWith("/salida/")) f.auth.add(req.headers.authorization);
    if (await f.antes?.(req, res, cuerpo)) return;
    if (url.pathname.startsWith("/salida/")) return void res.writeHead(200).end(medios[url.pathname.endsWith(".mp4") ? "video" : "image"]);
    if (req.method === "POST" && url.pathname === "/files") return json(201, { id: "f", urls: { get: `${f.url}/files/f${f.subidas++}` } });
    if (req.method === "POST" && /^\/models\/.*\/predictions$/.test(url.pathname)) return json(201, f.crear(url.pathname, JSON.parse(cuerpo.toString())));
    if (url.pathname === "/predictions") return json(200, { next: null, results: [...f.predicciones.values()].reverse() });
    const [, id, cancelar] = /^\/predictions\/(\w+)(\/cancel)?$/.exec(url.pathname) ?? [];
    const p = f.predicciones.get(id ?? "");
    if (!p) return json(404, { detail: "Not found" });
    if (cancelar) p.status = "canceled";
    else if (p.status === "starting") Object.assign(p, {
      status: "succeeded", completed_at: new Date().toISOString(),
      output: p.kind === "video" ? `${f.url}/salida/${id}.mp4` : [`${f.url}/salida/${id}.png`],
    }, f.estado);
    json(200, p);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  f.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cierres.push(() => { server.closeAllConnections(); server.close(); });
  return f;
}

async function montar(opts: { env?: Record<string, string>; tiempos?: Partial<Tiempos>; f?: Awaited<ReturnType<typeof replicateFalso>>; dir?: string; almacen?: Partial<Almacen> } = {}) {
  const f = opts.f ?? await replicateFalso();
  const studio = await appDePrueba({}, opts.dir);
  const env = { REPLICATE_API_TOKEN: CLAVE, MOTOR: "replicate", ENGINE_POLL_MS: "5", ENGINE_TIMEOUT_MS: "20000", ...opts.env };
  const almacen = Object.assign(Object.create(studio.storage), studio.storage, opts.almacen) as Almacen;
  const motor = crearMotorReplicate({ env, db: studio.db, almacen: () => almacen, base: f.url, tiempos: { busqueda: 5, alParar: 100, ...opts.tiempos } });
  const motores = crearMotores({ env });
  motores.register(motor);
  const foto = async () => { const k = almacen.nuevaClave("png"); await almacen.put(k, medios.image, "image/png"); return k; };
  return { f, studio, almacen, motor, motores, foto };
}
/** Con la cola real: guarda el id y reintenta como los trabajos del estudio. */
async function montarCola(env: Record<string, string> = {}) {
  const m = await montar({ env });
  const cola = crearCola(m.studio.db, { esperaMs: 10 });
  cierres.push(() => void cola.stop());
  cola.register("t09", (pedido: PedidoMotor, { job, signal, save }) => m.motores.run(pedido, {
    signal, resumeId: (job.state as { id?: string } | null)?.id, onStart: (id) => save({ id }),
  }));
  cola.start();
  let n = 0;
  const conCola = async (payload: PedidoMotor, maxAttempts = 3) => {
    const groupId = `g${n++}`;
    cola.enqueue({ type: "t09", payload, groupId, maxAttempts });
    return (await cola.idle(groupId, 20_000))[0]!;
  };
  return { ...m, conCola };
}
const mensajeDe = (p: Promise<unknown>) => p.then(() => { throw new Error("debía fallar"); }, (e: Error) => e);
const esCrear = (req: IncomingMessage) => req.method === "POST" && /\/predictions$/.test(req.url!);

probarMotor("Replicate", async () => {
  const { f, motor, almacen } = await montar();
  return { motor, almacen, fallar: (p) => { f.estado = { status: "failed", output: null, error: "CUDA out of memory" }; return p; } };
});

describe("sin clave", () => {
  it("queda no disponible y la app funciona igual", async () => {
    const s = await appDePrueba({ REPLICATE_API_TOKEN: "" });
    const lista = await (await s.app.request("/api/engines")).json() as { id: string }[];
    expect(lista.find((m) => m.id === "replicate")).toMatchObject({ disponible: false, falta: "falta configurar REPLICATE_API_TOKEN", kinds: ["image", "video"] });
    expect((await s.engines.run(PEDIDOS.text)).motor).toBe("mock");
    expect(() => s.engines.resolve("image", "replicate")).toThrow(/no está listo: falta configurar REPLICATE_API_TOKEN/);
  });
  it("con clave está disponible y revisa los modelos elegidos", async () => {
    expect((await montar()).motor.falta()).toBeNull();
    expect((await montar({ env: { REPLICATE_MODEL_VIDEO: "no/existe" } })).motor.falta()).toMatch(/REPLICATE_MODEL_VIDEO no es.*minimax\/h3-lite/);
  });
});

describe("modelos", () => {
  const video = (id: string) => MODELOS.find((m) => m.id === id) as ModeloVideo;
  it("ajusta aspecto y duración a lo que admite cada uno", () => {
    expect(aspectoCercano("9:16", video("minimax/h3-lite").aspectos.valores)).toBe("9:16");
    expect(aspectoCercano("4:5", video("minimax/h3-lite").aspectos.valores)).toBe("3:4");
    const { segundos } = video("minimax/h3-lite");
    expect([1, 4, 4.2, 5.0000001, 20].map((s) => segundosCercanos(s, segundos))).toEqual([4, 4, 5, 5, 15]);
  });
  it("calcula el costo con la duración real y sabe cuándo acaba la oferta", async () => {
    const { motor } = await montar();
    expect(motor.costo!({ ...PEDIDOS.video, seconds: 5 })).toBe(0.3556);
    expect(motor.costo!({ ...PEDIDOS.image, model: "bytedance/seedream-4.5" })).toBe(0.04);
    expect(motor.costo!(PEDIDOS.voice)).toBeNull();
    expect(precioDe(video("minimax/h3-lite"), "2026-12-31")).toBe(0.02);
    expect(precioDe(video("minimax/h3-lite"), "2027-01-01")).toBe(0.04);
  });
  it("con primer cuadro lo anima y no manda aspecto ni otras fotos", async () => {
    const { f, motor, foto } = await montar();
    const [cuadro, producto] = [await foto(), await foto()];
    await motor.start({ ...PEDIDOS.video, seconds: 4.2, inputs: [{ role: "first_frame", key: cuadro }, { role: "product", key: producto }],
      speech: { text: 'Prueba el "batido"', language: "es", speaker: "A" } });
    expect(f.creadas).toHaveLength(1);
    expect(f.creadas[0]!.ruta).toBe("/models/pixverse/pixverse-v7/predictions");
    const { prompt, ...resto } = f.creadas[0]!.body.input;
    // PixVerse toma el aspecto de la imagen; por eso no se manda.
    expect(resto).toEqual({ quality: "720p", duration: 5, generate_audio_switch: true, image: `${f.url}/files/f0` });
    expect(prompt).toContain(`La persona A dice en español: "Prueba el 'batido'"`);
    expect(f.subidas).toBe(1);
    expect([...f.auth]).toEqual([`Bearer ${CLAVE}`]);
  });
  it("Seedance 2.0 Mini recibe el aspecto también con primer cuadro", async () => {
    const { f, motor, foto } = await montar({ env: { REPLICATE_MODEL_VIDEO: "bytedance/seedance-2.0-mini" } });
    await motor.start({ ...PEDIDOS.video, inputs: [{ role: "first_frame", key: await foto() }] });
    expect(f.creadas[0]!.body.input).toMatchObject({ aspect_ratio: "9:16", image: expect.stringContaining("/files/") });
  });
  it("sube las referencias y dice qué es cada una", async () => {
    const { f, motor, foto } = await montar();
    const inputs = [{ role: "product" as const, key: await foto() }, { role: "person" as const, key: await foto(), label: "A" }];
    await motor.start({ ...PEDIDOS.image, aspect: "4:5", inputs });
    await motor.start({ ...PEDIDOS.video, inputs });
    const [imagen, clip] = f.creadas.map((c) => c.body.input);
    expect(imagen).toMatchObject({ aspect_ratio: "4:5", image_input: [expect.stringContaining("/files/"), expect.stringContaining("/files/")] });
    expect(imagen.prompt).toContain("imagen 1 es el producto; imagen 2 es la persona A");
    expect(clip.reference_images).toHaveLength(2);
    expect(clip.prompt).toContain("@image2 es la persona A");
  });
  it("rechaza sin gastar lo que el modelo no admite", async () => {
    const { f, motores, foto } = await montar();
    const key = await foto();
    const casos: [Partial<PedidoVideo>, RegExp][] = [
      [{ model: "minimax/h3-lite" }, /unsupported: minimax\/h3-lite no genera sonido/],
      [{ model: "minimax/h3-lite", audio: false, seconds: 31 }, /unsupported: .*hasta 15 s/],
      [{ model: "minimax/h3-lite", audio: false, inputs: [{ role: "product", key }] }, /unsupported: .*dirección pública/],
      [{ model: "bytedance/seedance-1-pro-fast", audio: false, inputs: [{ role: "product", key }] }, /unsupported: .*solo acepta una imagen inicial/],
      [{ model: "bytedance/seedance-2.0-mini", prompt: "a".repeat(4001) }, /unsupported: .*4000 caracteres/],
      [{ inputs: Array.from({ length: 31 }, () => ({ role: "product" as const, key })) }, /unsupported: .*hasta 30 imágenes/],
      [{ model: "otro/modelo" }, /no está en la lista/],
      [{ inputs: [{ role: "first_frame", key: "no-existe.png" }] }, /No existe el archivo/],
    ];
    for (const [cambio, error] of casos) {
      const e = await mensajeDe(motores.run({ ...PEDIDOS.video, ...cambio }));
      expect(e).toBeInstanceOf(ErrorDefinitivo);
      expect(e.message).toMatch(error);
    }
    expect(f.creadas).toHaveLength(0);
  });
  it("con R2, H3 Lite recibe direcciones firmadas", async () => {
    const { f, motor, foto } = await montar({ env: { REPLICATE_MODEL_VIDEO: "minimax/h3-lite" }, almacen: { remoto: true, presignGet: async (k) => `https://r2.test/${k}` } });
    const key = await foto();
    await motor.start({ ...PEDIDOS.video, audio: false, inputs: [{ role: "product", key }] });
    expect(f.creadas[0]!.body.input).toMatchObject({ resolution: "768P", ratio: "9:16", duration: 4, reference_image_urls: [`https://r2.test/${key}`] });
    expect(f.subidas).toBe(0);
  });
  it("cada modelo tiene precio con fecha y fuente, y campos sin chocar", () => {
    for (const m of MODELOS) {
      expect(m.precio.usd, m.id).toBeGreaterThan(0);
      expect(m.precio.fuente).toBe(`https://replicate.com/${m.id}`);
      expect(m.precio.fecha).toMatch(/^\d{4}-\d\d-\d\d$/);
      const pedido = m.kind === "video" ? { ...PEDIDOS.video, audio: false } : PEDIDOS.image;
      expect(planificar(m, pedido).input).toMatchObject({ ...m.fijos, prompt: pedido.prompt });
    }
  });
});

describe("respuesta perdida al crear", () => {
  /** Crea la predicción, pero corta la conexión sin contestar. */
  const perder = (f: Awaited<ReturnType<typeof replicateFalso>>, veces = 1): Manejador => (req, _res, cuerpo) => {
    if (!esCrear(req) || veces-- <= 0) return;
    f.crear(req.url!, JSON.parse(cuerpo.toString()));
    req.socket.destroy();
    return true;
  };
  it("la encuentra en la cuenta y no paga dos veces", async () => {
    const { f, motores, foto } = await montar();
    f.antes = perder(f);
    const r = await motores.run({ ...PEDIDOS.video, inputs: [{ role: "first_frame", key: await foto() }] });
    expect(r.key).toBeTruthy();
    expect(f.creadas).toHaveLength(1);
  });
  it("también si se agota el tiempo o la respuesta no se entiende", async () => {
    for (const responder of [() => {}, (res: ServerResponse) => void res.writeHead(201).end("<html>"), (res: ServerResponse) => void res.writeHead(502).end()]) {
      const { f, motor } = await montar({ tiempos: { envio: 150 } });
      f.antes = (req, res, cuerpo) => {
        if (!esCrear(req)) return;
        f.crear(req.url!, JSON.parse(cuerpo.toString()));
        responder(res);
        return true;
      };
      expect(f.predicciones.has((await motor.start(PEDIDOS.image)).externalId)).toBe(true);
      expect(f.creadas).toHaveLength(1);
    }
  });
  it("si no se puede comprobar, el reintento no crea otra hasta saberlo", async () => {
    const { f, motor } = await montar();
    const corte = perder(f);
    let caida = true;
    f.antes = (req, res, c) => {
      if (caida && req.method === "GET") { res.writeHead(503).end(); return true; }
      return corte(req, res, c);
    };
    await expect(motor.start(PEDIDOS.image)).rejects.toThrow(/Se cortó la conexión/);
    await expect(motor.start(PEDIDOS.image)).rejects.toThrow(/para no pagar dos veces/);
    caida = false;
    const { externalId } = await motor.start(PEDIDOS.image);
    expect(externalId).toBe([...f.predicciones.keys()][0]);
    expect(f.creadas).toHaveLength(1);
    // Ya entregada: un pedido igual hecho a propósito sí es nuevo.
    await motor.start(PEDIDOS.image);
    expect(f.creadas).toHaveLength(2);
  });
  it("si nunca se creó, el reintento la crea", async () => {
    const { f, motor } = await montar();
    let primera = true;
    f.antes = (req) => { if (esCrear(req) && primera) { primera = false; req.socket.destroy(); return true; } };
    await expect(motor.start(PEDIDOS.image)).rejects.toThrow(/Se cortó/);
    await motor.start(PEDIDOS.image);
    expect(f.creadas).toHaveLength(1);
  });
  it("no toma una predicción distinta ni una ya entregada", async () => {
    const { f, motor } = await montar();
    f.crear("/models/google/nano-banana-2/predictions", { input: { prompt: "otra cosa", aspect_ratio: "9:16" } });
    await motor.start(PEDIDOS.image);
    f.antes = (req) => { if (esCrear(req)) { req.socket.destroy(); return true; } };
    await expect(motor.start(PEDIDOS.image)).rejects.toThrow(/Se cortó/);
  });
  it("no toma la de otro pedido igual con otra foto, ni antes ni después de su respuesta", async () => {
    const { f, motor, foto } = await montar();
    let soltar = () => {};
    const espera = new Promise<void>((ok) => { soltar = ok; });
    const pedido = async () => ({ ...PEDIDOS.video, inputs: [{ role: "first_frame" as const, key: await foto() }] });
    const [uno, otro] = [await pedido(), await pedido()];
    let n = 0;
    f.antes = async (req, res, cuerpo) => {
      if (!esCrear(req)) return;
      if (n++) { req.socket.destroy(); return true; }
      const p = f.crear(req.url!, JSON.parse(cuerpo.toString()));
      await espera;
      res.writeHead(201).end(JSON.stringify(p));
      return true;
    };
    const primero = motor.start(uno);
    await vi.waitFor(() => expect(f.creadas).toHaveLength(1));
    await expect(motor.start(otro)).rejects.toThrow(/Se cortó/);
    soltar();
    expect((await primero).externalId).toBe([...f.predicciones.keys()][0]);
    await expect(motor.start(otro)).rejects.toThrow(/Se cortó/);
    expect(f.creadas).toHaveLength(1);
  });
  it("si no se sabe de quién es, avisa y no repite solo", async () => {
    // Una con otros archivos que este estudio no conoce, y dos iguales en todo.
    for (const cambiar of [(i: any) => [{ ...i, image: "https://otro.test/x.png" }], (i: any) => [i, i]]) {
      const { f, motores, foto } = await montar();
      f.antes = (req, _res, cuerpo) => {
        if (!esCrear(req)) return;
        for (const input of cambiar(JSON.parse(cuerpo.toString()).input)) f.crear(req.url!, { input });
        req.socket.destroy();
        return true;
      };
      const antes = await foto();
      const e = await mensajeDe(motores.run({ ...PEDIDOS.video, inputs: [{ role: "first_frame", key: antes }] }));
      expect(e).toBeInstanceOf(ErrorDefinitivo);
      expect(e.message).toMatch(/pudo haber recibido.*replicate\.com\/predictions/);
      expect(f.peticiones.filter((p) => /^POST \/models/.test(p))).toHaveLength(1);
    }
  });
  it("sin conexión no queda nada pendiente", async () => {
    const f = await replicateFalso();
    const { studio, motor } = await montar({ f });
    cierres.pop()!();
    await expect(motor.start(PEDIDOS.image)).rejects.toThrow("No se pudo conectar con Replicate.");
    expect(studio.db.prepare("SELECT count(*) n FROM replicate_envios").get()).toEqual({ n: 0 });
  });
});

describe("reinicio y cancelación", () => {
  it("tras reiniciar retoma con el id guardado y no baja dos veces lo mismo", async () => {
    const datos = mkdtempSync(join(tmpdir(), "t09-datos-"));
    cierres.push(() => rmSync(datos, { recursive: true, force: true }));
    const a = await montar({ dir: datos });
    const { externalId } = await a.motor.start(PEDIDOS.video);
    await a.studio.cerrar();
    const b = await montar({ dir: datos, f: a.f });
    const r = await b.motores.run(PEDIDOS.video, { resumeId: externalId });
    // Aunque Replicate ya lo haya borrado, lo bajado sigue sirviendo.
    Object.assign(a.f.predicciones.get(externalId)!, { output: null, data_removed: true });
    expect((await b.motores.run(PEDIDOS.video, { resumeId: externalId })).key).toBe(r.key);
    expect(r).toMatchObject({ duration: 1, model: "pixverse/pixverse-v7" });
    expect(a.f.creadas).toHaveLength(1);
    expect(a.f.peticiones.filter((p) => p.includes("/salida/"))).toHaveLength(1);
  });
  it("si se apaga mientras crea, al volver recupera la predicción", async () => {
    const datos = mkdtempSync(join(tmpdir(), "t09-datos-"));
    cierres.push(() => rmSync(datos, { recursive: true, force: true }));
    const a = await montar({ dir: datos });
    const corte = new AbortController();
    a.f.antes = (req, _res, c) => {
      if (!esCrear(req)) return;
      a.f.crear(req.url!, JSON.parse(c.toString()));
      corte.abort(new Detencion());
      return true;
    };
    const onStart = vi.fn();
    await expect(a.motores.run(PEDIDOS.video, { signal: corte.signal, onStart })).rejects.toBeInstanceOf(Detencion);
    expect(onStart).not.toHaveBeenCalled();
    await a.studio.cerrar();
    a.f.antes = undefined;
    const b = await montar({ dir: datos, f: a.f });
    expect((await b.motores.run(PEDIDOS.video)).key).toBeTruthy();
    expect(a.f.creadas).toHaveLength(1);
  });
  it("cancelar anula la predicción", async () => {
    const { f, motores } = await montar();
    f.estado = { status: "processing", output: null };
    const corte = new AbortController();
    const p = motores.run(PEDIDOS.video, { signal: corte.signal, onStart: () => setTimeout(() => corte.abort(new Error("cancelado")), 30) });
    await expect(p).rejects.toThrow("cancelado");
    expect([...f.predicciones.values()][0]!.status).toBe("canceled");
  });
  it("cancelar antes de enviar no crea nada", async () => {
    const { f, motor, foto } = await montar();
    const corte = new AbortController();
    f.antes = (req) => { if (req.url === "/files") corte.abort(new Error("cancelado")); };
    await expect(motor.start({ ...PEDIDOS.image, inputs: [{ role: "product", key: await foto() }] }, corte.signal)).rejects.toThrow("cancelado");
    expect(f.creadas).toHaveLength(0);
  });
});

describe("errores", () => {
  it.each([
    [401, /no aceptó la clave/, true], [402, /No hay saldo/, true], [403, /permiso/, true], [404, /ya no exista/, true],
    [422, /rechazó los datos \(HTTP 422\): input: \[clave\] mal \[enlace\]/, true], [429, /demasiados pedidos/, false],
  ])("HTTP %i al crear", async (status, texto, definitivo) => {
    const { f, motor } = await montar();
    f.antes = (req, res) => {
      if (!esCrear(req)) return;
      res.writeHead(status, status === 429 ? { "Retry-After": "0.01" } : {}).end(JSON.stringify({ detail: `input: ${CLAVE} mal https://x.test/a?firma=1` }));
      return true;
    };
    const e = await mensajeDe(motor.start(PEDIDOS.image));
    expect(e.message).toMatch(texto);
    expect(e.message).not.toMatch(new RegExp(`${CLAVE}|firma`));
    expect(e instanceof ErrorDefinitivo).toBe(definitivo);
    expect(f.peticiones.filter((p) => p.startsWith("POST"))).toHaveLength(status === 429 ? 3 : 1);
  });
  it("con 429 espera lo que pide Replicate y sigue", async () => {
    const { f, motor } = await montar();
    let veces = 0;
    f.antes = (req, res) => {
      if (!esCrear(req) || veces++) return;
      res.writeHead(429, { "Retry-After": "0.01" }).end("{}");
      return true;
    };
    await motor.start(PEDIDOS.image);
    expect(f.creadas).toHaveLength(1);
  });
  it("predicción fallida, rechazada, cancelada o descartada", async () => {
    const { f, motor } = await montar();
    const con = async (estado: Prediccion) => {
      f.estado = { output: null, ...estado };
      return motor.poll((await motor.start(PEDIDOS.image)).externalId, PEDIDOS.image);
    };
    expect(await con({ status: "failed", error: `E1001: sin memoria ${CLAVE}` })).toEqual({ status: "failed", error: "E1001: sin memoria [clave]", retryable: true });
    expect(await con({ status: "failed", error: "The input was flagged as sensitive" })).toEqual({ status: "failed", error: "refused: The input was flagged as sensitive", retryable: false });
    expect(await con({ status: "failed", error: null })).toMatchObject({ error: "falló sin explicar el motivo", retryable: true });
    expect(await con({ status: "canceled" })).toMatchObject({ status: "failed", retryable: false });
    expect(await con({ status: "aborted" })).toMatchObject({ status: "failed", retryable: true });
  });
  it("al consultar, un corte, un 401 o una respuesta rara no pierden lo pagado", async () => {
    const { f, motores } = await montar({ tiempos: { consulta: 100 } });
    const fallos = [
      (res: ServerResponse) => res.writeHead(500).end(), (res: ServerResponse) => res.writeHead(401).end("{}"),
      (res: ServerResponse) => res.writeHead(200).end("no es json"), (res: ServerResponse) => res.writeHead(200).end('{"status":"?"}'), () => {},
    ];
    f.antes = (req, res) => {
      if (req.method !== "GET" || !/^\/predictions\/\w/.test(req.url!) || !fallos.length) return;
      fallos.shift()!(res);
      return true;
    };
    expect((await motores.run(PEDIDOS.image)).key).toBeTruthy();
    expect(fallos).toHaveLength(0);
    expect(f.creadas).toHaveLength(1);
  });
  it("un resultado pagado que llega mal se vuelve a leer, pero no se compra otra vez", async () => {
    const html = (res: ServerResponse) => res.writeHead(200).end("<html>no es un video</html>");
    const casos: [string, (res: ServerResponse) => void, Prediccion, RegExp][] = [
      ["otro tipo", html, {}, /no es de video/], ["enlace roto", (res) => res.writeHead(404).end(), {}, /enlace del resultado/],
      ["sin archivo", html, { output: null }, /terminó sin entregar/],
    ];
    for (const [nombre, responder, estado, texto] of casos) {
      const { f, conCola } = await montarCola();
      f.estado = estado;
      f.antes = (req, res) => { if (req.url!.startsWith("/salida/")) { responder(res); return true; } };
      const t = await conCola(PEDIDOS.video);
      expect(t, nombre).toMatchObject({ status: "fallido", error: expect.stringMatching(texto) });
      expect(t.error, nombre).toContain([...f.predicciones.keys()][0]);
      expect(f.creadas, nombre).toHaveLength(1);
      expect(f.peticiones.filter((p) => /^GET \/predictions\/pred/.test(p)).length, nombre).toBe(3);
    }
  });
  it("si la segunda lectura llega bien, se usa", async () => {
    const { f, motores } = await montar();
    let veces = 0;
    f.antes = (req, res) => { if (req.url!.startsWith("/salida/") && !veces++) { res.writeHead(200).end("<html>"); return true; } };
    expect((await motores.run(PEDIDOS.video)).key).toBeTruthy();
    expect(f.creadas).toHaveLength(1);
  });
  it("si Replicate ya borró el resultado, avisa sin pagar otro", async () => {
    const { f, conCola } = await montarCola();
    f.estado = { output: null, data_removed: true };
    expect(await conCola(PEDIDOS.video)).toMatchObject({ status: "fallido", error: expect.stringMatching(/ya borró el resultado.*ya se cobró/) });
    expect(f.creadas).toHaveLength(1);
  });
  it("con la forma equivocada hace un solo intento más", async () => {
    const { f, conCola } = await montarCola();
    f.antes = (req, res) => { if (req.url!.startsWith("/salida/")) { res.writeHead(200).end(readFileSync(join(dir, "ancho.mp4"))); return true; } };
    expect(await conCola(PEDIDOS.video, 5)).toMatchObject({ status: "fallido", error: expect.stringMatching(/480x270 y se pidió 9:16/) });
    expect(f.creadas).toHaveLength(2);
    // Repetirlo a propósito empieza la cuenta de nuevo.
    await conCola(PEDIDOS.video, 5);
    expect(f.creadas).toHaveLength(4);
  });
  it("una descarga cortada se repite", async () => {
    const { f, motores } = await montar();
    let veces = 0;
    f.antes = (req, res) => {
      if (!req.url!.startsWith("/salida/") || veces++) return;
      res.writeHead(200, { "Content-Length": "5000" }).write("a medias");
      setTimeout(() => req.socket.destroy(), 20);
      return true;
    };
    expect((await motores.run(PEDIDOS.video)).key).toBeTruthy();
    expect(veces).toBe(2);
  });
  it("un id de otro motor o borrado no se consulta sin fin", async () => {
    const { f, motor } = await montar();
    expect(await motor.poll("mock-123", PEDIDOS.image)).toMatchObject({ status: "failed" });
    expect(f.peticiones).toHaveLength(0);
    expect(await motor.poll("noexiste1234", PEDIDOS.image)).toMatchObject({ status: "failed", retryable: false });
  });
});

describe("tiempo agotado dos veces", () => {
  const corto = { ENGINE_TIMEOUT_MS: "150" };
  const lenta = { status: "processing", output: null, completed_at: undefined };
  it("anula la anterior antes de crear otra", async () => {
    const { f, conCola } = await montarCola(corto);
    f.estado = lenta;
    f.antes = (req) => { if (/cancel$/.test(req.url!)) { expect(f.creadas).toHaveLength(1); f.estado = {}; } };
    expect(await conCola(PEDIDOS.video)).toMatchObject({ status: "listo" });
    expect(f.creadas).toHaveLength(2);
    expect([...f.predicciones.values()].map((p) => p.status)).toEqual(["canceled", "succeeded"]);
  });
  it("si terminó justo al anularla, usa ese resultado", async () => {
    const { f, conCola } = await montarCola(corto);
    f.estado = lenta;
    f.antes = (req, res) => {
      const id = /^\/predictions\/(\w+)\/cancel$/.exec(req.url!)?.[1];
      if (!id) return;
      Object.assign(f.predicciones.get(id)!, { status: "succeeded", output: `${f.url}/salida/${id}.mp4`, completed_at: new Date().toISOString() });
      res.writeHead(200).end("{}");
      return true;
    };
    expect(await conCola(PEDIDOS.video)).toMatchObject({ status: "listo" });
    expect(f.creadas).toHaveLength(1);
  });
  it("si no se puede anular, no crea otra", async () => {
    const { f, conCola } = await montarCola(corto);
    f.estado = lenta;
    f.antes = (req, res) => { if (/cancel$/.test(req.url!)) { res.writeHead(500).end(); return true; } };
    expect(await conCola(PEDIDOS.video)).toMatchObject({ status: "fallido", error: expect.stringMatching(/No se pudo anular.*pagar dos veces/) });
    expect(f.creadas).toHaveLength(1);
  });
  it("no anula la que otro trabajo igual sigue esperando", async () => {
    const { f, motor } = await montar({ env: corto });
    f.estado = lenta;
    const { externalId } = await motor.start(PEDIDOS.video);
    const reloj = setInterval(() => void motor.poll(externalId, PEDIDOS.video), 20);
    try {
      await new Promise((ok) => setTimeout(ok, 200));
      await motor.start(PEDIDOS.video);
    } finally { clearInterval(reloj); }
    expect(f.creadas).toHaveLength(2);
    expect(f.peticiones.filter((p) => p.endsWith("/cancel"))).toHaveLength(0);
  });
});
