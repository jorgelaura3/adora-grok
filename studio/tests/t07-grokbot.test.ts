import { randomUUID } from "node:crypto";
import { globSync, readFileSync } from "node:fs";
import { createServer, type RequestListener, type Server } from "node:http";
import { createServer as servidorTcp, type AddressInfo, type Server as ServidorTcp } from "node:net";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { crearMotorGrokBot } from "../src/server/engines/grokbot/motor.ts";
import { firmar } from "../src/server/engines/grokbot/firma.ts";
import { topeAudio, type PedidoMotor } from "../src/shared/engine.ts";
import { vaPorPartes } from "../src/server/audio/voz.ts";
import { ErrorDefinitivo } from "../src/server/contracts.ts";
import { PEDIDOS, probarMotor } from "./engine-contract.ts";
import { appDePrueba } from "./helpers.ts";
// @ts-expect-error: script sin tipos de la app actual
import * as bot from "../../scripts/fake-studio-bot.mjs";
// @ts-expect-error: módulo sin tipos de la app actual
import * as firmaActual from "../../functions/_lib/sign.js";

const SECRETO = "secreto-de-prueba-ñ";
const cierres: (() => void)[] = [];
afterEach(() => { for (const c of cierres.splice(0)) c(); });

async function escuchar(server: Server | ServidorTcp) {
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  cierres.push(() => { if ("closeAllConnections" in server) server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** App con almacén en disco servida por HTTP, para que el bot descargue y suba de verdad. */
async function montar(env: Record<string, string>, dataDir?: string) {
  let app: { fetch(r: Request): Response | Promise<Response> };
  const url = await new Promise<string>((ok) => {
    const s = serve({ fetch: (r) => app.fetch(r), port: 0, hostname: "127.0.0.1" }, (i) => ok(`http://127.0.0.1:${i.port}`)) as Server;
    cierres.push(() => { s.closeAllConnections(); s.close(); });
  });
  const studio = await appDePrueba({ MOTOR: "grokbot", GROK_BOT_SIGNING_SECRET: SECRETO, PUBLIC_URL: url, ENGINE_POLL_MS: "10", ENGINE_TIMEOUT_MS: "20000", ...env }, dataDir);
  app = studio.app;
  return { ...studio, motor: studio.engines.resolve("text"), almacen: studio.storage };
}
const conBot = async () => montar({ GROK_BOT_WEBHOOK_URL: await escuchar(bot.createBotServer({ secret: SECRETO })) });

/** Webhook que guarda los mensajes y responde lo que diga la prueba. */
async function conWebhook(status = 200, env: Record<string, string> = {}, tardaMs = 0) {
  const mensajes: { raw: string; headers: Record<string, unknown>; body: any }[] = [];
  const recibir: RequestListener = async (req, res) => {
    let raw = "";
    for await (const c of req.setEncoding("utf8")) raw += c;
    mensajes.push({ raw, headers: req.headers, body: JSON.parse(raw) });
    if (tardaMs) await new Promise((ok) => setTimeout(ok, tardaMs));
    res.writeHead(status).end("detalle interno");
  };
  const url = await escuchar(createServer(recibir));
  return { ...(await montar({ GROK_BOT_WEBHOOK_URL: url, ...env })), mensajes, url };
}
type Montaje = Awaited<ReturnType<typeof conWebhook>>;
const bytes = (v: unknown) => new TextEncoder().encode(typeof v === "string" ? v : JSON.stringify(v));
/** Deja en el almacén lo que habría subido la rutina y consulta una vez. */
async function entregar(m: Montaje, pedido: PedidoMotor, archivos: Record<string, unknown>) {
  const id = randomUUID();
  for (const [sufijo, v] of Object.entries(archivos)) await m.almacen.put(`${id}.${sufijo}`, v instanceof Uint8Array ? v : bytes(v), "");
  return { id, estado: await m.motor.poll(id, pedido) };
}

probarMotor("Grok Bot", async () => {
  const { motor, almacen } = await conBot();
  return { motor, almacen, fallar: (p) => ({ ...p, prompt: `${p.prompt} [fail]` }) };
});

describe("aviso al webhook", () => {
  it("firma igual que la app actual", async () => {
    for (const cuerpo of ["{}", '{"prompt":"Licuadora ñandú 🥤"}']) {
      expect(firmar(SECRETO, cuerpo, 1700000000)).toBe((await firmaActual.signWebhookBody(SECRETO, cuerpo, 1700000000)).header);
      expect(await firmaActual.verifyWebhookSignature(SECRETO, firmar(SECRETO, cuerpo), cuerpo)).toBe(true);
    }
  });

  it("envía el mensaje del contrato, sin cabeceras de autenticación nuevas", async () => {
    const m = await conWebhook();
    await m.almacen.put("cuadro.jpg", bytes("x"), "image/jpeg");
    const pedido: PedidoMotor = {
      kind: "video", prompt: "Habla a cámara", aspect: "9:16", seconds: 8, audio: true,
      speech: { text: "Hola", language: "es", speaker: "A" }, inputs: [{ role: "person", key: "cuadro.jpg", label: "A" }],
    };
    const { externalId: id } = await m.motor.start(pedido);
    const [{ raw, headers, body }] = m.mensajes as [Montaje["mensajes"][0]];
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4/);
    expect(await firmaActual.verifyWebhookSignature(SECRETO, headers["x-signature"], raw)).toBe(true);
    expect(headers).not.toHaveProperty("authorization");
    const url = (k: string) => m.almacen.presignGet(k);
    expect(body).toEqual({
      job_id: id, kind: "video", prompt: "Habla a cámara",
      params: { aspect: "9:16", seconds: 8, audio: true, speech: { text: "Hola", language: "es", speaker: "A" } },
      inputs: [{ role: "person", label: "A", url: await url("cuadro.jpg"), content_type: "image/jpeg" }],
      output: { extension: "mp4", content_type: "video/mp4" },
      upload_url: await url(`${id}.mp4`), error_url: await url(`${id}.error.json`), meta_url: await url(`${id}.meta.json`),
      created_at: expect.stringMatching(/^\d{4}-.*Z$/),
    });
  });

  it("un pedido que no cabe en el mensaje viaja en un archivo, y el bot lo completa", async () => {
    const m = await conWebhook();
    await m.almacen.put("foto.jpg", bytes("x"), "image/jpeg");
    const pedido: PedidoMotor = { ...PEDIDOS.text, prompt: "ñ".repeat(3000), inputs: [{ role: "product", key: "foto.jpg" }] };
    const { externalId: id } = await m.motor.start(pedido);
    const { raw, body } = m.mensajes[0]!;
    expect(raw.length).toBeLessThan(3500);
    // Si aun así se cortara, el bot ya tiene dónde entregar o avisar del error.
    expect(raw.indexOf('"meta_url"')).toBeLessThan(raw.indexOf('"prompt"'));
    expect(body.inputs).toEqual([{ role: "media", label: "job", url: await m.almacen.presignGet(`${id}.job.json`), content_type: "application/json" }]);
    expect(JSON.parse(new TextDecoder().decode(await m.almacen.get(`${id}.job.json`)))).toEqual({
      prompt: pedido.prompt, params: { json_schema: (pedido as { jsonSchema: unknown }).jsonSchema },
      inputs: [{ role: "product", url: await m.almacen.presignGet("foto.jpg"), content_type: "image/jpeg" }],
    });
    const real = await conBot();
    expect((await real.engines.run({ ...PEDIDOS.text, prompt: "x".repeat(6000) })).json).toBeTruthy();
  });

  it("manda el acento de la voz aparte del texto que se lee", async () => {
    const m = await conWebhook();
    await m.motor.start({ kind: "voice", prompt: "Hola, Lima", language: "es-MX", voice: "mujer", style: "acento peruano" });
    expect((m.mensajes[0]!.body as { params: unknown }).params).toEqual({
      speech: { text: "Hola, Lima", language: "es-MX", voice: "mujer", style: "acento peruano" },
    });
  });

  it("si el webhook responde mal se puede repetir, y el error no revela datos", async () => {
    const m = await conWebhook(503);
    const e = await m.motor.start(PEDIDOS.image).catch((x) => x);
    expect(e.message).toContain("503");
    expect(e).not.toBeInstanceOf(ErrorDefinitivo);
    for (const secreto of [SECRETO, m.url, "detalle interno"]) expect(e.message).not.toContain(secreto);
  });

  it("si no hay conexión lo dice sin la dirección", async () => {
    const m = await montar({ GROK_BOT_WEBHOOK_URL: "http://127.0.0.1:1/clave-privada" });
    const e = await m.motor.start(PEDIDOS.image).catch((x) => x);
    expect(e.message).toBe("No se pudo conectar con Grok Bot.");
    expect(e.cause).toBeUndefined();
  });

  it("da por recibido un aviso cuya respuesta tarda, y no uno que no llegó a conectar", async () => {
    const m = await conWebhook(200, {}, 400);
    const deps = { almacen: () => m.almacen, limites: () => m.services.limites, esperaWebhookMs: 100 };
    const con = (url: string) => crearMotorGrokBot({ ...deps, env: { ...m.config.env, GROK_BOT_WEBHOOK_URL: url } });
    const { externalId } = await con(m.url).start(PEDIDOS.image);
    expect(m.mensajes.map((x) => x.body.job_id)).toEqual([externalId]);
    // Acepta la conexión pero nunca completa el saludo TLS: el aviso no salió.
    const mudo = await escuchar(servidorTcp((s) => { cierres.push(() => s.destroy()); s.on("error", () => {}); }));
    for (const url of [mudo.replace("http:", "https:"), "http://no-existe.invalid/x"])
      await expect(con(url).start(PEDIDOS.image)).rejects.toThrow("No se pudo conectar con Grok Bot.");
  });

  it("si el servidor se apaga durante el envío, al volver retoma el mismo pedido", async () => {
    const a = await conWebhook(200, {}, 300);
    const registrar = (s: Pick<Montaje, "queue" | "engines">) => s.queue.register("ia", (p, { job, save, signal }) =>
      s.engines.run(p, { signal, resumeId: (job.state as { id: string } | null)?.id, onStart: (id) => save({ id }) }));
    registrar(a);
    a.start();
    const { id } = a.queue.enqueue({ type: "ia", payload: PEDIDOS.text, groupId: "g" });
    await expect.poll(() => a.mensajes.length).toBe(1);
    await a.cerrar();
    const b = await montar({ GROK_BOT_WEBHOOK_URL: a.url }, a.dir);
    registrar(b);
    b.start();
    await b.almacen.put(`${a.mensajes[0]!.body.job_id}.json`, bytes({ titular: "Hola" }), "");
    await b.queue.idle("g");
    expect(b.queue.get(id)).toMatchObject({ status: "listo", result: { json: { titular: "Hola" } } });
    expect(a.mensajes).toHaveLength(1);
  });

  it("esperar cupo no agota el tiempo del pedido", async () => {
    const m = await conWebhook(200, { ENGINE_TIMEOUT_MS: "50" });
    const tomar = m.services.limites.tomar;
    m.services.limites.tomar = async (...a) => { await new Promise((ok) => setTimeout(ok, 200)); return tomar(...a); };
    await expect(m.engines.run(PEDIDOS.image)).rejects.toThrow(/no respondió/);
    expect(m.mensajes).toHaveLength(1);
  });

  it("no avisa si falta un archivo de entrada", async () => {
    const m = await conWebhook();
    await expect(m.engines.run({ ...PEDIDOS.image, inputs: [{ role: "product", key: "no-esta.png" }] })).rejects.toThrow(ErrorDefinitivo);
    expect(m.mensajes).toHaveLength(0);
  });

  it("da por perdido un pedido aceptado que no entrega nada, pero usa lo que llegue tarde", async () => {
    const m = await conWebhook();
    const motor = crearMotorGrokBot({ env: m.config.env, almacen: () => m.almacen, limites: () => m.services.limites, esperaRespuestaMs: 1000 });
    const { externalId: id } = await motor.start(PEDIDOS.text);
    expect(await motor.poll(id, PEDIDOS.text)).toEqual({ status: "running" });
    await new Promise((ok) => setTimeout(ok, 1050));
    expect(await motor.poll(id, PEDIDOS.text)).toMatchObject({ status: "failed", perdido: true });
    // Tras un reinicio no se sabe cuándo salió: se le da la espera completa.
    expect(await motor.poll(randomUUID(), PEDIDOS.text)).toEqual({ status: "running" });
    await m.almacen.put(`${id}.json`, bytes({ titular: "Hola" }), "");
    expect(await motor.poll(id, PEDIDOS.text)).toMatchObject({ status: "done" });
  });

  it("a la voz la espera 15 minutos y a lo demás 6", async () => {
    // La voz más lenta que llegó tardó 14 minutos; con 6 se pedía dos veces.
    const m = await conWebhook();
    const reloj = vi.spyOn(Date, "now");
    try {
      const inicio = 1_800_000_000_000;
      for (const [pedido, minutos] of [[PEDIDOS.voice, 15], [PEDIDOS.image, 6], [PEDIDOS.video, 6], [PEDIDOS.text, 6]] as const) {
        const id = randomUUID();
        const a = (min: number) => { reloj.mockReturnValue(inicio + min * 60_000); return m.motor.poll(id, pedido); };
        expect(await a(0)).toEqual({ status: "running" });
        expect(await a(minutos - 0.1)).toEqual({ status: "running" });
        expect(await a(minutos)).toMatchObject({ status: "failed", perdido: true, error: `aceptó el pedido, pero no respondió en ${minutos} minutos` });
      }
    } finally { reloj.mockRestore(); }
  });

  it("la voz y la música tienen topes distintos, salvo que se configure uno", async () => {
    const topes = async (env: Record<string, string>) => {
      const { motor } = await conWebhook(200, env);
      return [topeAudio(motor, "voice"), topeAudio(motor, "music")];
    };
    expect(await topes({})).toEqual([35, 15]);
    expect(await topes({ GROK_BOT_AUDIO_SEGUNDOS: "20" })).toEqual([20, 20]);
  });

  it("pide de una sola vez una narración como la del video de SUMAQ", async () => {
    const m = await conBot();
    const partes = ["¿Sales con frío y tu mate se enfría antes de llegar?", "Con SUMAQ, pones tus hierbas y agua caliente en casa.", "La infusión se hace sola mientras caminas.",
      "Su doble pared de acero mantiene el calor doce horas, y la tapa no derrama.", "Llévatelo a ciento ochenta y nueve bolivianos. Escríbenos por WhatsApp."].map((texto) => ({ texto }));
    expect(vaPorPartes(m.ctx, partes, "grokbot")).toBe(false);
    expect(vaPorPartes(m.ctx, [...partes, ...partes], "grokbot")).toBe(true);
    const r = await m.engines.run({ ...PEDIDOS.voice, prompt: partes.map((p) => p.texto).join("\n\n") }, { motor: "grokbot" });
    expect(r.duration).toBeGreaterThan(15);
  });

  it("respeta el tope por hora y no envía un pedido que ya nadie espera", async () => {
    const m = await conWebhook(200, { GROK_BOT_MAX_PER_HOUR: "2" });
    await m.motor.start(PEDIDOS.image);
    await m.motor.start(PEDIDOS.image);
    await expect(m.engines.run(PEDIDOS.image, { signal: AbortSignal.timeout(50) })).rejects.toThrow();
    expect(m.mensajes).toHaveLength(2);
    expect(m.db.prepare("SELECT COUNT(*) AS n FROM limites_uso WHERE clave = 'grokbot'").get()).toEqual({ n: 2 });
  });
});

describe("resultado", () => {
  const texto = PEDIDOS.text;

  it("espera mientras no hay nada, con una sola ronda de consultas", async () => {
    const m = await conWebhook();
    const vistos: string[] = [];
    const head = m.almacen.head;
    m.almacen.head = (k) => { vistos.push(k); return head(k); };
    const id = randomUUID();
    expect(await m.motor.poll(id, texto)).toEqual({ status: "running" });
    expect(vistos).toEqual([`${id}.json`, `${id}.error.json`]);
  });

  it.each<[string, unknown, string, boolean]>([
    ["un fallo pasajero", { error: "generation timed out" }, "generation timed out", true],
    ["una conexión caída", { error: "connection refused" }, "connection refused", true],
    ["algo que no sabe hacer", { error: "unsupported: voice: no speech tool available" }, "unsupported: voice: no speech tool available", false],
    ["un rechazo", { error: "refused: sexual content" }, "refused: sexual content", false],
    ["un servidor que no conecta", { error: "server refused to connect" }, "server refused to connect", true],
    ["un tope ajeno", { error: "rejected: rate limit" }, "rejected: rate limit", true],
    ["un error con enlaces", { error: "PUT https://x.test/a?X-Amz-Signature=1 failed" }, "PUT [enlace] failed", true],
    ["un error sin motivo", {}, "falló sin explicar el motivo", true],
    ["texto suelto", "se cortó", "se cortó", true],
  ])("error.json con %s", async (_n, cuerpo, error, retryable) => {
    expect((await entregar(await conWebhook(), texto, { "error.json": cuerpo })).estado).toEqual({ status: "failed", error, retryable });
  });

  it("un error.json marca el trabajo como fallido, y solo se reintenta si sirve", async () => {
    const m = await conWebhook();
    m.queue.register("ia", (p, { save }) => m.engines.run(p, { onStart: save }));
    m.start();
    const correr = async (grupo: string, error: string) => {
      const antes = m.mensajes.length;
      const t = m.queue.enqueue({ type: "ia", payload: PEDIDOS.voice, groupId: grupo, maxAttempts: 1 });
      await expect.poll(() => m.mensajes.length).toBe(antes + 1);
      await m.almacen.put(`${m.mensajes.at(-1)!.body.job_id}.error.json`, bytes({ error }), "application/json");
      await m.queue.idle(grupo);
      return m.queue.get(t.id)!;
    };
    expect(await correr("a", "sin memoria")).toMatchObject({ status: "fallido", error: "Grok Bot: sin memoria" });
    expect(await correr("b", "unsupported: voice")).toMatchObject({ status: "fallido", error: "Grok Bot: unsupported: voice" });
  });

  it.each([
    ["puro", '{"titular":"Hola"}'],
    ["con bloque Markdown", '```json\n{"titular":"Hola"}\n```\n'],
    ["con marca BOM", '\uFEFF{"titular":"Hola"}'],
  ])("lee el JSON %s", async (_n, cuerpo) => {
    const { estado } = await entregar(await conWebhook(), texto, { json: cuerpo, "meta.json": { model: "grok" } });
    expect(estado).toEqual({ status: "done", result: { json: { titular: "Hola" }, model: "grok" } });
  });

  it("pide repetir el texto si no es JSON", async () => {
    const { estado } = await entregar(await conWebhook(), texto, { json: "Claro, aquí tienes" });
    expect(estado).toEqual({ status: "failed", error: "la respuesta no es JSON válido", retryable: true });
  });

  it("entrega un JSON que no cumple el esquema para que lo corrija quien pidió", async () => {
    const { estado } = await entregar(await conWebhook(), texto, { json: '{"titular":"","otro":1}' });
    expect(estado).toEqual({ status: "done", result: { json: { titular: "", otro: 1 } } });
  });

  it("solo llama dañado a un archivo que ffprobe pudo abrir y rechazó", async () => {
    const m = await conBot();
    const mp3 = await m.almacen.get((await m.engines.run(PEDIDOS.voice)).key!);
    const roto = new Uint8Array(64);
    roto.set([0x49, 0x44, 0x33]);
    expect((await entregar(m as unknown as Montaje, PEDIDOS.voice, { mp3: roto })).estado).toMatchObject({ status: "failed", error: "el archivo recibido está dañado", retryable: true });
    vi.stubEnv("PATH", "/no-existe");
    try {
      const e = await entregar(m as unknown as Montaje, PEDIDOS.voice, { mp3 }).catch((x) => x);
      expect(e).toBeInstanceOf(ErrorDefinitivo);
      expect(e.message).toMatch(/ffprobe/);
    } finally { vi.unstubAllEnvs(); }
  });

  it("mide la duración y descarta metadatos inválidos", async () => {
    const m = await conBot();
    const voz = await m.engines.run(PEDIDOS.voice);
    expect(voz).toMatchObject({ model: "fake-studio-bot", motor: "grokbot" });
    expect(voz.words!.map((w) => w.text).join(" ")).toBe(PEDIDOS.voice.prompt);
    const mp3 = await m.almacen.get(voz.key!);
    const probar = async (meta: unknown) => (await entregar(m as unknown as Montaje, PEDIDOS.voice, { mp3, ...(meta !== undefined && { "meta.json": meta }) })).estado;
    const { duration } = voz;
    expect(duration).toBeGreaterThan(1);
    const word = { text: "Hola", start: 0, end: 0.4 };
    for (const meta of [undefined, "roto", null, { words: [{ text: "Hola", start: "0" }] }, { words: [{ ...word, end: -1 }] }, { words: [{ ...word, end: 90 }] }, { duration: "3" }])
      expect(await probar(meta), JSON.stringify(meta)).toEqual({ status: "done", result: { key: expect.any(String), duration } });
    expect(await probar({ words: [word], duration: 99 })).toMatchObject({ result: { duration, words: [word] } });
  });

  it("comprueba el tipo real del archivo", async () => {
    const m = await conWebhook();
    const jpg = new Uint8Array(64);
    jpg.set([0xff, 0xd8, 0xff, 0xe0]);
    const { id, estado } = await entregar(m, PEDIDOS.image, { png: jpg });
    expect(estado).toEqual({ status: "done", result: { key: `${id}.jpg` } });
    expect((await m.almacen.head(`${id}.jpg`))!.contentType).toBe("image/jpeg");
    expect((await entregar(m, PEDIDOS.video, { mp4: jpg })).estado).toMatchObject({ status: "failed", error: "el archivo recibido no es de video", retryable: true });
    expect((await entregar(m, PEDIDOS.image, { png: "<html>error de proxy</html>" })).estado).toMatchObject({ status: "failed", retryable: true });
  });

  it("retoma el pedido tras reiniciar el servidor sin avisar otra vez", async () => {
    const a = await conWebhook();
    const { externalId } = await a.motor.start(PEDIDOS.image);
    await a.cerrar();
    const b = await montar({ GROK_BOT_WEBHOOK_URL: a.url }, a.dir);
    const espera = b.engines.run(PEDIDOS.image, { resumeId: externalId });
    // La entrega llega con el servidor nuevo; las direcciones apuntan a su puerto.
    const { body } = a.mensajes[0]!;
    const mover = (u: string) => u.replace(/^http:\/\/[^/]+/, b.config.env.PUBLIC_URL!);
    await bot.handleJob({ ...body, upload_url: mover(body.upload_url), error_url: mover(body.error_url), meta_url: mover(body.meta_url) });
    expect(await espera).toMatchObject({ key: `${externalId}.png`, motor: "grokbot" });
    expect(a.mensajes).toHaveLength(1);
  });

  it("un pedido guardado de otro motor se pide de nuevo", async () => {
    const m = await conBot();
    expect((await m.engines.run(PEDIDOS.text, { resumeId: "fal-123" })).json).toHaveProperty("titular");
  });
});

describe("configuración", () => {
  const falta = async (env: Record<string, string>) => {
    const s = await appDePrueba(env);
    return s.engines.list().find((m) => m.id === "grokbot")!.falta();
  };
  const bucket = { R2_ACCOUNT_ID: "c", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET_NAME: "b" };
  const remoto = { GROK_BOT_WEBHOOK_URL: "https://bot.test/privado", GROK_BOT_SIGNING_SECRET: SECRETO };

  it("dice qué variables faltan, solo por nombre", async () => {
    expect(await falta({})).toBe("falta configurar GROK_BOT_WEBHOOK_URL, GROK_BOT_SIGNING_SECRET, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME");
    expect(await falta({ ...remoto, R2_ACCOUNT_ID: "c", R2_BUCKET_NAME: "b" })).toBe("falta configurar R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY");
    expect(await falta({ ...remoto, ...bucket })).toBeNull();
    expect(await falta({ ...remoto, GROK_BOT_WEBHOOK_URL: "http://localhost:8791" })).toBeNull();
    expect(await falta({ ...remoto, ...bucket, GROK_BOT_WEBHOOK_URL: "bot.test" })).toBe("GROK_BOT_WEBHOOK_URL no es una dirección web válida");
  });

  it("nada en el estudio llama a la API de xAI", () => {
    const src = join(import.meta.dirname, "../src");
    const archivos = globSync("**/*.{ts,tsx,json}", { cwd: src });
    expect(archivos.length).toBeGreaterThan(20);
    expect(archivos.filter((f) => /\bx\.ai\b|XAI_API/i.test(readFileSync(join(src, f), "utf8")))).toEqual([]);
  });
});
