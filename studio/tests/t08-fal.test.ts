import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { Detencion, ErrorDefinitivo, type Almacen } from "../src/server/contracts.ts";
import { ajustarSegundos, costoDe, MODELOS, type ModeloVideo } from "../src/server/engines/fal/modelos.ts";
import { crearMotorFal } from "../src/server/engines/fal/motor.ts";
import { crearMotores } from "../src/server/engines/registry.ts";
import type { PedidoImagen, PedidoVideo } from "../src/shared/engine.ts";
import { PEDIDOS, probarMotor } from "./engine-contract.ts";
import { appDePrueba } from "./helpers.ts";

const CLAVE = "clave-de-prueba:0123456789";
const archivos = {} as Record<"png" | "mp4", Buffer>;
beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), "fal-"));
  const ff = (ext: "png" | "mp4", ...args: string[]) => {
    execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=s=64x112:d=1:r=10", ...args, join(dir, `a.${ext}`)]);
    archivos[ext] = readFileSync(join(dir, `a.${ext}`));
  };
  ff("png", "-frames:v", "1");
  ff("mp4", "-f", "lavfi", "-i", "sine=d=1", "-pix_fmt", "yuv420p", "-shortest");
  rmSync(dir, { recursive: true, force: true });
});

const cierres: (() => void)[] = [];
afterEach(() => { for (const c of cierres.splice(0)) c(); });

interface Peticion { method: string; ruta: string; auth?: string; body?: any }
type Respuesta = { status?: number; json?: unknown; texto?: string; headers?: Record<string, string> } | "colgar" | "cortar";
type Paso = "crear" | "estado" | "resultado" | "archivo" | "anular";

/** Imita queue.fal.run. `respuestas` cambia lo que contesta cada paso; una lista se gasta en orden y luego vuelve a lo normal. */
async function falsoFal(respuestas: Partial<Record<Paso, Respuesta | Respuesta[]>> = {}) {
  const peticiones: Peticion[] = [];
  const endpoints = new Map<string, string>();
  let url = "";
  const responder = (res: ServerResponse, r: Respuesta) => {
    if (r === "colgar") return;
    if (r === "cortar") return void res.destroy();
    res.writeHead(r.status ?? 200, r.headers).end(r.texto ?? JSON.stringify(r.json));
  };
  const server = createServer(async (req: IncomingMessage, res) => {
    const partes: Buffer[] = [];
    try { for await (const b of req) partes.push(b as Buffer); } catch { return; }
    const ruta = req.url!, raw = Buffer.concat(partes).toString();
    peticiones.push({ method: req.method!, ruta, auth: req.headers.authorization, ...(raw && { body: JSON.parse(raw) }) });
    const m = /^\/([^/]+\/[^/]+)\/requests\/([^/]+)(\/status|\/cancel)?$/.exec(ruta);
    const paso: Paso = ruta.startsWith("/archivo") ? "archivo" : !m ? "crear" : m[3] === "/status" ? "estado" : m[3] === "/cancel" ? "anular" : "resultado";
    const propia = respuestas[paso];
    const r = Array.isArray(propia) ? propia.shift() : propia;
    if (r) return responder(res, r);
    if (paso === "archivo") return void res.end(ruta.endsWith("mp4") ? archivos.mp4 : archivos.png);
    if (paso === "crear") {
      const request_id = `req-${String(endpoints.size + 1).padStart(8, "0")}`;
      endpoints.set(request_id, ruta.slice(1));
      return responder(res, { json: { status: "IN_QUEUE", request_id, queue_position: 0 } });
    }
    const endpoint = endpoints.get(m![2]!);
    if (endpoint?.split("/").slice(0, 2).join("/") !== m![1]) return responder(res, { status: 404, json: { detail: "Request not found" } });
    if (paso === "estado") return responder(res, { json: { status: "COMPLETED", request_id: m![2] } });
    if (paso === "anular") return responder(res, { status: 202, json: { status: "CANCELLATION_REQUESTED" } });
    responder(res, { json: endpoint.includes("video") ? { video: { url: `${url}/archivo.mp4` } } : { images: [{ url: `${url}/archivo.png` }] } });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  cierres.push(() => { server.closeAllConnections(); server.close(); });
  return { url, peticiones, respuestas, creados: () => peticiones.filter((p) => p.method === "POST") };
}
type Fal = Awaited<ReturnType<typeof falsoFal>>;

type Extra = { env?: Record<string, string>; almacen?: (s: Almacen) => Almacen; url?: string; dir?: string; esperas?: { crear?: number; consultar?: number; descargar?: number } };
async function montar(fal: Fal, { env, almacen = (s) => s, url = fal.url, dir, esperas }: Extra = {}) {
  const studio = await appDePrueba({}, dir);
  const s = almacen(studio.storage);
  const motor = crearMotorFal({ env: { FAL_KEY: CLAVE, ...env }, db: studio.ctx.db, almacen: () => s, url, esperas });
  const motores = crearMotores({ env: { MOTOR: "fal", ENGINE_POLL_MS: "5", ENGINE_TIMEOUT_MS: "10000" } });
  motores.register(motor);
  return { studio, motor, motores, almacen: s };
}
async function preparar(respuestas: Parameters<typeof falsoFal>[0] = {}, extra: Extra = {}) {
  const fal = await falsoFal(respuestas);
  return { fal, ...(await montar(fal, extra)) };
}
const error = async (p: Promise<unknown>) => {
  const e = await p.then(() => { throw new Error("debía fallar"); }, (x: Error) => x);
  expect(`${e.message} ${String(e.cause ?? "")}`).not.toContain(CLAVE);
  return e;
};

probarMotor("fal.ai", async () => {
  const { fal, motor, almacen } = await preparar();
  return { motor, almacen, fallar: (p) => { fal.respuestas.resultado = { status: 422, json: { detail: [{ loc: ["body"], msg: "Input rejected", type: "value_error" }] } }; return p; } };
});

describe("configuración", () => {
  it("sin clave aparece como no disponible y la app funciona", async () => {
    const s = await appDePrueba();
    const lista = await (await s.app.request("/api/engines")).json();
    expect(lista.find((m: { id: string }) => m.id === "fal")).toMatchObject({ disponible: false, falta: "falta configurar FAL_KEY", kinds: ["image", "video"] });
    expect(() => s.engines.resolve("image", "fal")).toThrow(/FAL_KEY/);
    expect((await s.engines.run(PEDIDOS.image)).motor).toBe("mock");
  });

  it("avisa si el modelo configurado no existe", async () => {
    const { motor } = await preparar({}, { env: { FAL_MODEL_VIDEO: "otro" } });
    expect(motor.falta()).toBe("FAL_MODEL_VIDEO debe ser uno de estos: happywan, pixverse-v7");
  });

  it("estima el costo, con la promoción solo mientras dura", async () => {
    const { motor } = await preparar();
    const video: PedidoVideo = { ...PEDIDOS.video, seconds: 6 };
    const [happy] = MODELOS;
    expect(costoDe(happy!, video, Date.parse("2027-01-13T23:59:59Z"))).toBe(0.3);
    expect(costoDe(happy!, video, Date.parse("2027-01-14T00:00:00Z"))).toBe(0.6);
    expect(motor.costo!({ ...video, model: "pixverse-v7" })).toBe(0.4262);
    expect(motor.costo!(PEDIDOS.image)).toBe(0.08);
    expect(motor.costo!(PEDIDOS.voice)).toBeNull();
  });

  it("ajusta la duración sin quedar corto, dentro de lo admitido", () => {
    const { segundos } = MODELOS.find((m) => m.id === "pixverse-v7") as ModeloVideo;
    expect([1, 3, 4.2, 5.0000001, 60, 90].map((s) => ajustarSegundos(segundos, s))).toEqual([3, 3, 5, 5, 60, 60]);
  });
});

describe("lo que se envía", () => {
  const FOTO = { role: "product", key: "foto.png" } as const, CARA = { role: "person", key: "cara.png", label: "A" } as const;
  async function enviar(pedido: PedidoImagen | PedidoVideo, extra?: Extra) {
    const m = await preparar({}, extra);
    for (const k of ["foto.png", "cara.png", "cuadro.png"]) await m.studio.storage.put(k, archivos.png, "image/png");
    const { externalId } = await m.motor.start(pedido);
    const [p] = m.fal.creados();
    expect(p!.auth).toBe(`Key ${CLAVE}`);
    return { ...m, externalId, ruta: p!.ruta, body: p!.body };
  }
  const datos = () => `data:image/png;base64,${archivos.png.toString("base64")}`;

  it("imagen sin fotos y con fotos", async () => {
    const a = await enviar(PEDIDOS.image);
    expect(a.ruta).toBe("/fal-ai/nano-banana-2");
    expect(a.body).toEqual({ prompt: PEDIDOS.image.prompt, aspect_ratio: "9:16", resolution: "1K", num_images: 1, output_format: "png" });
    const b = await enviar({ ...PEDIDOS.image, inputs: [FOTO, CARA] });
    expect(b.ruta).toBe("/fal-ai/nano-banana-2/edit");
    expect(b.body.image_urls).toEqual([datos(), datos()]);
    expect(b.body.prompt).toContain("- Imagen 1: foto del producto\n- Imagen 2: persona A");
    const c = await enviar({ ...PEDIDOS.image, aspect: "4:5", inputs: [FOTO] }, { env: { FAL_MODEL_IMAGE: "seedream-4.5" } });
    expect(c.ruta).toBe("/fal-ai/bytedance/seedream/v4.5/edit");
    expect(c.body.image_size).toEqual({ width: 1728, height: 2160 });
  });

  it("video de HappyWan desde el primer cuadro, con el diálogo en el texto", async () => {
    const { ruta, body } = await enviar({
      ...PEDIDOS.video, aspect: "4:5", seconds: 4.3, inputs: [{ role: "first_frame", key: "cuadro.png" }, FOTO],
      speech: { text: "Pruébala hoy", language: "es-PE", speaker: "A" },
    });
    expect(ruta).toBe("/alibaba/happy-wan/image-to-video");
    expect(body).toEqual({ prompt: expect.stringContaining("La persona A dice exactamente, en el idioma «es-PE»: «Pruébala hoy»"), start_image_url: datos(), resolution: "720p", duration: 5, audio: true, aspect_ratio: "adaptive" });
  });

  it("video de PixVerse con fotos de referencia", async () => {
    const { ruta, body } = await enviar({ ...PEDIDOS.video, model: "pixverse-v7", audio: false, inputs: [FOTO] });
    expect(ruta).toBe("/pixverse/v7/reference-to-video");
    expect(body).toMatchObject({ image_references: [{ ref_name: "imagen1", image_url: datos() }], aspect_ratio: "9:16", duration: 3, generate_audio_switch: false });
    expect(body.prompt).toContain("@imagen1: foto del producto");
  });

  it("con almacén remoto manda una dirección firmada que dura un día", async () => {
    const { body } = await enviar({ ...PEDIDOS.image, inputs: [FOTO] }, { almacen: (s) => ({ ...s, remoto: true, presignGet: async (k, seg) => `https://r2.test/${k}?vence=${seg}` }) });
    expect(body.image_urls).toEqual(["https://r2.test/foto.png?vence=86400"]);
  });

  it("rechaza sin gastar lo que el modelo no admite", async () => {
    const { fal, motor, studio } = await preparar();
    await studio.storage.put("foto.png", archivos.png, "image/png");
    await studio.storage.put("clip.mp4", archivos.mp4, "video/mp4");
    const casos: [PedidoImagen | PedidoVideo, RegExp][] = [
      [{ ...PEDIDOS.video, aspect: "4:5" }, /unsupported: HappyWan no hace el formato 4:5/],
      [{ ...PEDIDOS.video, seconds: 100 }, /unsupported: HappyWan hace clips de hasta 45 s y se pidieron 100 s/],
      [{ ...PEDIDOS.image, inputs: Array(15).fill(FOTO) }, /unsupported: Nano Banana 2 admite hasta 14/],
      [{ ...PEDIDOS.image, model: "happywan" }, /unsupported: no hay un modelo de imagen/],
      [{ ...PEDIDOS.image, inputs: [{ role: "media", key: "clip.mp4" }] }, /unsupported: .*no es una imagen/],
      [{ ...PEDIDOS.image, inputs: [{ role: "media", key: "nada.png" }] }, /No existe el archivo/],
    ];
    for (const [p, mensaje] of casos) {
      const e = await error(motor.start(p));
      expect(e).toBeInstanceOf(ErrorDefinitivo);
      expect(e.message).toMatch(mensaje);
    }
    expect(fal.peticiones).toHaveLength(0);
  });
});

describe("al crear el pedido", () => {
  it("si se pierde la respuesta no lo repite solo, y la persona sí puede", async () => {
    for (const r of ["colgar", "cortar", { status: 502, texto: "<html>" }, { texto: "no es json" }] as Respuesta[]) {
      const { fal, motor, motores } = await preparar({ crear: [r] }, { esperas: { crear: 300 } });
      const e = await error(motores.run(PEDIDOS.image));
      expect(e).toBeInstanceOf(ErrorDefinitivo);
      expect(e.message).toContain("pudo haber recibido el pedido");
      expect(fal.creados()).toHaveLength(1);
      await expect(motor.start(PEDIDOS.image)).resolves.toHaveProperty("externalId");
    }
  });

  it("rescata el id de la cabecera si el cuerpo llega dañado", async () => {
    const { motor } = await preparar({ crear: { texto: "{", headers: { "x-fal-request-id": "req-cabecera-1" } } });
    expect(await motor.start(PEDIDOS.image)).toEqual({ externalId: "fal-ai/nano-banana-2#req-cabecera-1" });
  });

  it("si no llegó a conectar, repetir es seguro", async () => {
    const { motor } = await preparar({}, { url: "http://127.0.0.1:1" });
    const e = await error(motor.start(PEDIDOS.image));
    expect(e.message).toBe("No se pudo conectar con fal.ai.");
    expect(e).not.toBeInstanceOf(ErrorDefinitivo);
  });

  it("explica los rechazos de la cuenta", async () => {
    const casos: [number, string, RegExp, boolean][] = [
      [401, `bad key ${CLAVE}`, /Revisa FAL_KEY/, true],
      [402, "pay", /no tiene saldo/, true],
      [403, "User is locked. Reason: Exhausted balance.", /no tiene saldo/, true],
      [403, `Key ${CLAVE} cannot access model`, /no tiene permiso.*\[clave\]/, true],
      [404, "Application not found", /unsupported: el modelo ya no existe/, true],
      [429, "Too many", /demasiados pedidos/, false],
      [503, "down", /no está disponible/, false],
    ];
    for (const [status, detail, mensaje, definitivo] of casos) {
      const { motor } = await preparar({ crear: { status, json: { detail } } });
      const e = await error(motor.start(PEDIDOS.image));
      expect(e.message).toMatch(mensaje);
      expect(e instanceof ErrorDefinitivo, String(status)).toBe(definitivo);
    }
  });
});

describe("consulta y resultado", () => {
  const detalle = (type: string, msg = "motivo") => ({ detail: [{ loc: ["body"], msg, type }] });

  it("espera mientras está en cola o en marcha y aguanta fallos pasajeros", async () => {
    const { fal, motores, almacen } = await preparar({
      estado: [{ status: 202, json: { status: "IN_QUEUE" } }, "cortar", { status: 500, json: {} }, { texto: "{" }, { status: 429, json: { detail: "x" } }, { status: 401, json: { detail: "x" } }, { status: 202, json: { status: "IN_PROGRESS" } }],
      resultado: [{ status: 502, texto: "<html>" }, { texto: "{" }],
      archivo: [{ status: 500, texto: "" }],
    });
    const r = await motores.run(PEDIDOS.video);
    expect(r).toMatchObject({ model: "alibaba/happy-wan/text-to-video", motor: "fal", duration: 1 });
    expect((await almacen.head(r.key!))!.size).toBe(archivos.mp4.length);
    expect(fal.creados()).toHaveLength(1);
    expect(fal.peticiones.filter((p) => p.ruta.startsWith("/archivo")).map((p) => p.auth)).toEqual([undefined, undefined]);
  });

  it("corta una consulta que no responde", async () => {
    const { motor } = await preparar({ estado: "colgar" }, { esperas: { consultar: 100 } });
    const { externalId } = await motor.start(PEDIDOS.image);
    expect((await error(motor.poll(externalId, PEDIDOS.image))).message).toMatch(/No hubo respuesta/);
  });

  it("distingue fallos finales de los que se pueden repetir", async () => {
    const casos: [Respuesta, RegExp, boolean][] = [
      [{ status: 422, json: detalle("content_policy_violation", "flagged https://x.test/a") }, /^refused: .*flagged \[enlace\]/, false],
      [{ status: 422, json: detalle("no_media_generated") }, /no generó nada/, false],
      [{ status: 422, json: detalle("image_too_small") }, /no aceptó el pedido: motivo/, false],
      [{ status: 500, json: detalle("internal_server_error") }, /falló al generar/, true],
      [{ status: 500, json: detalle("downstream_service_error"), headers: { "x-fal-needs-retry": "0" } }, /falló al generar/, false],
      [{ status: 504, json: { detail: "Request timed out", error_type: "request_timeout" } }, /timed out/, true],
      [{ status: 499, json: { detail: "cancelled", error_type: "client_cancelled" } }, /cancelado/, false],
      [{ json: { images: [] } }, /no trae el archivo/, false],
      [{ json: { images: [{ url: "file:///etc/hosts" }] } }, /no trae el archivo/, false],
    ];
    for (const [resultado, mensaje, retryable] of casos) {
      const { motor } = await preparar({ resultado });
      const { externalId } = await motor.start(PEDIDOS.image);
      const estado = await motor.poll(externalId, PEDIDOS.image);
      expect(estado).toEqual({ status: "failed", error: expect.stringMatching(mensaje), retryable, ...(/cancelado/.test(mensaje.source) && { anulado: true }) });
    }
  });

  const veces = (fal: Fal, inicio: string) => fal.peticiones.filter((p) => p.ruta.startsWith(inicio)).length;

  it("un archivo que falta por un momento se vuelve a descargar, sin generar otro", async () => {
    const { fal, motores } = await preparar({ archivo: [403, 404, 410].map((status) => ({ status, texto: "" })) });
    expect((await motores.run(PEDIDOS.image)).key).toBeTruthy();
    expect(fal.creados()).toHaveLength(1);
    expect(veces(fal, "/archivo")).toBe(4);
    // Cada intento volvió a leer la dirección.
    expect(fal.peticiones.filter((p) => p.ruta.endsWith("/requests/req-00000001"))).toHaveLength(4);
  });

  it("si el archivo pagado no aparece, termina con el id y sin pagar otro", async () => {
    for (const r of [{ archivo: { status: 403, texto: "" } }, { resultado: { status: 404, json: { detail: "expired" } } }]) {
      const { fal, motores } = await preparar(r);
      const e = await error(motores.run(PEDIDOS.image));
      expect(e).toBeInstanceOf(ErrorDefinitivo);
      expect(e.message).toMatch(/ya se generó y se pagó.*req-00000001/);
      expect(fal.creados()).toHaveLength(1);
    }
  });

  it("un pedido que fal.ai no encuentra no se genera de nuevo al retomarlo", async () => {
    const { fal, motores } = await preparar();
    const e = await error(motores.run(PEDIDOS.image, { resumeId: "fal-ai/nano-banana-2#req-perdido-1" }));
    expect(e).toBeInstanceOf(ErrorDefinitivo);
    expect(e.message).toContain("no encuentra el pedido req-perdido-1");
    expect(fal.creados()).toHaveLength(0);
  });

  it("un resultado con otra forma, sin sonido o muy corto se paga una sola vez", async () => {
    const casos: [PedidoImagen | PedidoVideo, RegExp][] = [
      [{ ...PEDIDOS.image, aspect: "16:9" }, /64x112 y se pidió 16:9/],
      [{ ...PEDIDOS.video, aspect: "16:9" }, /64x112 y se pidió 16:9/],
      [{ ...PEDIDOS.video, seconds: 6 }, /clip de 1\.0 s/],
    ];
    for (const [p, mensaje] of casos) {
      const { fal, motores } = await preparar();
      const e = await error(motores.run(p));
      expect(e).toBeInstanceOf(ErrorDefinitivo);
      expect(e.message).toMatch(mensaje);
      expect(e.message).toContain("Ya se pagó");
      expect(fal.creados()).toHaveLength(1);
    }
  });

  it("un archivo que no sirve no se vuelve a pedir", async () => {
    const { motor } = await preparar({ archivo: { texto: "esto no es una imagen" } });
    const { externalId } = await motor.start(PEDIDOS.image);
    expect(await motor.poll(externalId, PEDIDOS.image)).toEqual({ status: "failed", error: "el archivo recibido no es de imagen", retryable: false });
  });
});

describe("cancelar y reiniciar", () => {
  it("al cancelar anula el pedido en fal.ai", async () => {
    const { fal, motores } = await preparar({ estado: { status: 202, json: { status: "IN_PROGRESS" } } });
    const corte = new AbortController();
    await error(motores.run(PEDIDOS.image, { signal: corte.signal, onStart: () => setTimeout(() => corte.abort(new Error("cancelado")), 30) }));
    expect(fal.peticiones.at(-1)).toMatchObject({ method: "PUT", ruta: "/fal-ai/nano-banana-2/requests/req-00000001/cancel", auth: `Key ${CLAVE}` });
  });

  it("retomar un pedido ya anulado hace uno nuevo", async () => {
    const { motores, fal } = await preparar({ resultado: [{ status: 499, json: { detail: "cancelled", error_type: "client_cancelled" } }] });
    const ids: string[] = [];
    await motores.run(PEDIDOS.image, { resumeId: (await motores.resolve("image").start(PEDIDOS.image)).externalId, onStart: (x) => ids.push(x) });
    expect([ids.length, fal.creados().length]).toEqual([1, 2]);
  });

  describe("tras agotar el tiempo dos veces", () => {
    async function agotar(m: Awaited<ReturnType<typeof preparar>>) {
      const motores = crearMotores({ env: { MOTOR: "fal", ENGINE_POLL_MS: "5", ENGINE_TIMEOUT_MS: "500" } });
      motores.register(m.motor);
      const ids: string[] = [];
      const intento = () => motores.run(PEDIDOS.image, { resumeId: ids.at(-1), onStart: (x) => ids.push(x) });
      await expect(intento()).rejects.toThrow(/no respondió/);
      expect(m.fal.peticiones.some((p) => p.method === "PUT")).toBe(false);
      return { ids, segundo: intento() };
    }
    const enMarcha = { status: 202, json: { status: "IN_PROGRESS" } };

    it("anula el anterior antes de permitir otro", async () => {
      const m = await preparar({ estado: enMarcha });
      Object.defineProperty(m.fal.respuestas, "anular", { get: () => {
        m.fal.respuestas.estado = undefined;
        m.fal.respuestas.resultado = { status: 499, json: { detail: "cancelled", error_type: "client_cancelled" } };
        return { status: 202, json: { status: "CANCELLATION_REQUESTED" } };
      } });
      const { ids, segundo } = await agotar(m);
      await expect(segundo).rejects.toThrow(/no respondió/);
      expect(ids).toEqual(["fal-ai/nano-banana-2#req-00000001", ""]);
      expect(m.fal.creados()).toHaveLength(1);
    });

    it("si no se pudo anular, conserva el pedido y no paga otro", async () => {
      const m = await preparar({ estado: enMarcha });
      const { ids, segundo } = await agotar(m);
      const e = await segundo.catch((x) => x);
      expect(e).toBeInstanceOf(ErrorDefinitivo);
      expect(e.message).toMatch(/fal\.ai no terminó a tiempo.*no se paga otro/);
      expect(ids).toEqual(["fal-ai/nano-banana-2#req-00000001"]);
      expect(m.fal.creados()).toHaveLength(1);
    });

    it("si terminó justo entonces, lo usa", async () => {
      const m = await preparar({ estado: enMarcha });
      const anular: Respuesta = { status: 400, json: { status: "ALREADY_COMPLETED" } };
      // Desde que llega la anulación, el pedido figura terminado.
      Object.defineProperty(m.fal.respuestas, "anular", { get: () => { m.fal.respuestas.estado = undefined; return anular; } });
      const { ids, segundo } = await agotar(m);
      expect((await segundo).key).toBe("fal-req-00000001.png");
      expect(ids).toHaveLength(1);
      expect(m.fal.creados()).toHaveLength(1);
    });

    it("si lo pagado no se puede descargar, conserva el pedido", async () => {
      const m = await preparar({ estado: enMarcha });
      Object.defineProperty(m.fal.respuestas, "anular", { get: () => {
        m.fal.respuestas.estado = undefined;
        m.fal.respuestas.archivo = { status: 403, texto: "" };
        return { status: 400, json: { status: "ALREADY_COMPLETED" } };
      } });
      const { ids, segundo } = await agotar(m);
      await expect(segundo).rejects.toThrow(/no respondió/);
      expect(ids).toHaveLength(1);
    });

    it("si no puede saberlo, conserva el pedido", async () => {
      const m = await preparar({ estado: "cortar" });
      const { ids, segundo } = await agotar(m);
      await expect(segundo).rejects.toThrow(/no respondió/);
      expect(ids).toEqual(["fal-ai/nano-banana-2#req-00000001"]);
    });
  });

  it("no envía un pedido ya cancelado", async () => {
    const { fal, motor } = await preparar();
    await error(motor.start(PEDIDOS.image, AbortSignal.abort(new Error("cancelado"))));
    expect(fal.peticiones).toHaveLength(0);
  });

  async function conReinicio(respuestas: Parameters<typeof falsoFal>[0], antes: (m: Awaited<ReturnType<typeof montar>>, fal: Fal) => Promise<void>) {
    const dir = mkdtempSync(join(tmpdir(), "fal-reinicio-"));
    cierres.push(() => rmSync(dir, { recursive: true, force: true }));
    const fal = await falsoFal(respuestas);
    const a = await montar(fal, { dir });
    await antes(a, fal);
    await a.studio.cerrar();
    return { fal, ...(await montar(fal, { dir })) };
  }

  it("tras apagarse sigue con el mismo pedido", async () => {
    let id = "";
    const { fal, motores } = await conReinicio({ estado: [{ status: 202, json: { status: "IN_PROGRESS" } }] }, async ({ motores }) => {
      const corte = new AbortController();
      await error(motores.run(PEDIDOS.image, { signal: corte.signal, onStart: (x) => { id = x; corte.abort(new Detencion()); } }));
    });
    expect((await motores.run(PEDIDOS.image, { resumeId: id })).key).toBe("fal-req-00000001.png");
    expect(fal.creados()).toHaveLength(1);
    expect(fal.peticiones.some((p) => p.method === "PUT")).toBe(false);
  });

  it("si se cayó antes de guardar el id, lo recupera una sola vez", async () => {
    const { fal, motor } = await conReinicio({}, async ({ motor }) => { await motor.start(PEDIDOS.image); });
    const ids = [(await motor.start(PEDIDOS.image)).externalId, (await motor.start(PEDIDOS.image)).externalId];
    expect(ids).toEqual(["fal-ai/nano-banana-2#req-00000001", "fal-ai/nano-banana-2#req-00000002"]);
    expect(fal.creados()).toHaveLength(2);
  });

  it("si se cayó en pleno envío, avisa en vez de pagar otra vez", async () => {
    const { fal, motor } = await conReinicio({ crear: ["colgar"] }, async ({ motor }, fal) => {
      motor.start(PEDIDOS.image).catch(() => {});
      await expect.poll(() => fal.creados().length).toBe(1);
    });
    const e = await error(motor.start(PEDIDOS.image));
    expect(e).toBeInstanceOf(ErrorDefinitivo);
    expect(e.message).toContain("pudo haber recibido");
    expect(fal.creados()).toHaveLength(1);
  });
});

it("todos los modelos tienen precio para su resolución y fuente", () => {
  for (const m of MODELOS) {
    expect(m.precio[m.resolucion], m.id).toBeGreaterThan(0);
    expect(m.fuente).toMatch(/^https:\/\/fal\.ai\/models\//);
  }
});

afterAll(() => { for (const c of cierres.splice(0)) c(); });
