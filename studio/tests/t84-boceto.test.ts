import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Cotizacion } from "../src/server/costs/tipos.ts";
import type { CargaClip } from "../src/server/scenes/tipos.ts";
import type { VistaVideo } from "../src/server/v1/tipos.ts";
import type { Motor, PedidoMotor } from "../src/shared/engine.ts";
import { PedidoV1 } from "../src/shared/schemas.ts";
import { combinar } from "../src/web/v1/borrador.ts";
import { appDePrueba } from "./helpers.ts";

const brief = { marca: "Licuamás", queVende: "Licuadora portátil", publico: "Personas apuradas", dolor: "Salen sin desayunar", oferta: "Envío gratis", pais: "PE" };
const carpetas: string[] = [];
const carpeta = () => { const d = mkdtempSync(join(tmpdir(), "t84-")); carpetas.push(d); return d; };
afterAll(() => { for (const d of carpetas) rmSync(d, { recursive: true, force: true }); });

/** El simulado, que anota cada pedido y cobra 1 USD por clip y 0,1 por imagen. */
async function abrir({ dir, fallar = () => false, env = {} }: { dir?: string; fallar?(p: PedidoMotor): boolean; env?: Record<string, string> } = {}) {
  const s = await appDePrueba({ MOTOR: "espia", ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320", ...env }, dir);
  const mock = s.ctx.engines.resolve("text", "mock"), pedidos: PedidoMotor[] = [];
  s.ctx.engines.register({
    ...mock, id: "espia", nombre: "Espía", costo: (p) => (p.kind === "video" ? (p.calidad === "1080p" ? 2 : 1) : p.kind === "image" ? 0.1 : 0),
    async start(p, signal) { pedidos.push(p); return fallar(p) ? { externalId: "roto" } : mock.start(p, signal); },
    async poll(id, p) { return id === "roto" ? { status: "failed", error: "fallo de prueba", retryable: false } : mock.poll(id, p); },
  } satisfies Motor);
  s.start();
  const cuenta = (k: PedidoMotor["kind"]) => pedidos.filter((p) => p.kind === k).length;
  const pedir = async (ruta: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
    const r = body === undefined ? await s.app.request(`/api${ruta}`, { method }) : await s.json(`/api${ruta}`, body, method);
    return { status: r.status, cuerpo: await r.json() as any };
  };
  const ver = async (id: string) => (await pedir(`/videos/${id}`)).cuerpo as VistaVideo;
  const hasta = async (id: string, estado: VistaVideo["estado"]) => {
    await expect.poll(async () => { const v = await ver(id); return `${v.estado} ${v.estado === estado ? "" : v.error ?? ""}`.trim(); }, { timeout: 40_000 }).toBe(estado);
    return ver(id);
  };
  const crear = async (tematica = "crochet", extra: object = { boceto: true }) => {
    const { status, cuerpo } = await pedir("/videos", { brief, carrito: [{ tematica, clips: 3 }], ...extra });
    expect(status).toBe(201);
    return cuerpo.videos[0].id as string;
  };
  /** Claves de lo que usa el video ahora. */
  const piezas = (id: string) => {
    const clave = (t?: string) => (s.ctx.queue.get(t ?? "")?.result as { key?: string } | null)?.key;
    return s.ctx.services.escenas.vigentes(id, id).map((e) => ({ imagen: e.imagen.result!.key, voz: clave(e.clip.payload.escena.vozJobId) }));
  };
  const medir = async (key: string) => {
    const ruta = await s.ctx.storage.local(key);
    // Decodificarlo entero prueba que se reproduce.
    execFileSync("ffmpeg", ["-v", "error", "-xerror", "-i", ruta, "-f", "null", "-"]);
    const { streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", ruta], { encoding: "utf8" })) as { streams: Record<string, string>[] };
    const de = (t: string) => streams.find((x) => x.codec_type === t)!;
    return { ancho: Number(de("video").width), alto: Number(de("video").height), video: Number(de("video").duration), audio: Number(de("audio").duration) };
  };
  return { ...s, pedidos, cuenta, pedir, ver, hasta, crear, piezas, medir };
}
const suma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe("borrador animado", () => {
  it("se detiene sin pedir clips, sobrevive a un reinicio y termina con las mismas imágenes y voces", async () => {
    const dir = carpeta();
    let a = await abrir({ dir });
    const id = await a.crear();
    const v = await a.hasta(id, "por_aprobar");
    expect(a.cuenta("video")).toBe(0);
    expect([v.videoKey, v.escenas.filter((e) => e.imagenKey).length, v.escenas.filter((e) => e.clipKey).length]).toEqual([undefined, 3, 0]);

    // Mide lo que duran las voces grabadas.
    const voces = (a.ctx.queue.group(id).find((t) => t.type === "voz.narracion")!.result as { partes: { seconds: number }[] }).partes;
    const m = await a.medir(v.boceto!.key);
    expect([m.ancho, m.alto]).toEqual([180, 320]);
    expect(Math.abs(m.video - suma(voces.map((p) => p.seconds)))).toBeLessThan(0.15);
    expect(Math.abs(m.video - m.audio)).toBeLessThan(0.1);
    const antes = a.piezas(id), hechos = { imagenes: a.cuenta("image"), voces: a.cuenta("voice") };
    const falta = (await a.pedir(`/videos/${id}/aprobar?estimar=1`, {})).cuerpo as Cotizacion;
    expect(falta.costo.motores[0]!.usd).toEqual({ minimo: 3, maximo: 3 });
    expect(a.ctx.services.costos.uso(id).motores[0]!.usd).toBeCloseTo(hechos.imagenes * 0.1);
    await a.cerrar();

    a = await abrir({ dir });
    expect(await a.ver(id)).toMatchObject({ estado: "por_aprobar", boceto: v.boceto });
    expect((await a.pedir("/videos?estado=por_aprobar")).cuerpo.videos.map((x: VistaVideo) => x.id)).toContain(id);
    // Mientras espera no estorba: otro video se hace entero.
    const otro = await a.crear("crochet", {});
    await a.hasta(otro, "completado");
    expect((await a.ver(id)).estado).toBe("por_aprobar");
    a.pedidos.length = 0;
    const r = await a.pedir(`/videos/${id}/aprobar`, {});
    expect([r.status, r.cuerpo.estado]).toEqual([200, "produciendo"]);
    // Un doble clic no lo pide dos veces.
    expect((await a.pedir(`/videos/${id}/aprobar`, {})).status).toBe(200);
    const listo = await a.hasta(id, "completado");
    expect(listo.boceto).toBeUndefined();
    expect(a.piezas(id)).toEqual(antes);
    expect([a.cuenta("video"), a.cuenta("image"), a.cuenta("voice")]).toEqual([3, 0, 0]);
    expect(Math.abs((await a.medir(listo.videoKey!)).video - m.video)).toBeLessThan(0.15);
  });

  it("cambiar un texto, una imagen y el cierre rehace solo eso, y después no sale ningún clip reemplazado", async () => {
    const a = await abrir(), id = await a.crear();
    const v = await a.hasta(id, "por_aprobar"), antes = a.piezas(id);
    const estimar = async (ruta: string, body: object, metodo?: string) => (await a.pedir(`/videos/${id}${ruta}?estimar=1`, body, metodo)).cuerpo;
    expect(await estimar("/escenas/1/rehacer", { que: "imagen" })).toMatchObject({ boceto: true, costo: { motores: [{ usd: { minimo: 0.1 } }] }, escenas: [{ numero: 1, imagen: true, voz: false, clip: false }] });
    expect((await a.pedir(`/videos/${id}/escenas/1/rehacer`, { que: "clip" })).status).toBe(409);

    const previas = a.cuenta("image");
    expect((await a.pedir(`/videos/${id}/escenas/1/rehacer`, { que: "imagen" })).cuerpo).toMatchObject({ estado: "produciendo", boceto: v.boceto });
    // Con un cambio en marcha no se aprueba lo que todavía no se ve.
    expect((await a.pedir(`/videos/${id}/aprobar`, {})).status).toBe(409);
    const dos = await a.hasta(id, "por_aprobar");
    expect(dos.boceto!.key).not.toBe(v.boceto!.key);
    expect(a.cuenta("image")).toBe(previas + 1);

    await a.pedir(`/videos/${id}/escenas/2`, { voz: "Licuamás te acompaña todos los días." }, "PATCH");
    await a.hasta(id, "por_aprobar");
    expect(await estimar("/cierre", { cierre: { boton: "Aparta la tuya" } }, "PATCH")).toMatchObject({ boceto: true, maximo: 0 });
    await a.pedir(`/videos/${id}/cierre`, { cierre: { boton: "Aparta la tuya" } }, "PATCH");
    const tres = await a.hasta(id, "por_aprobar");
    expect(tres.guion!.escenas[1]!.voz).toBe("Licuamás te acompaña todos los días.");
    expect(tres.guion!.cierre.llamado).toBe("Aparta la tuya");

    const ahora = a.piezas(id);
    expect([ahora[0]!.imagen === antes[0]!.imagen, ahora[0]!.voz === antes[0]!.voz]).toEqual([false, true]);
    expect([ahora[1]!.imagen === antes[1]!.imagen, ahora[1]!.voz === antes[1]!.voz]).toEqual([true, false]);
    expect(ahora[2]).toEqual(antes[2]);
    expect(a.cuenta("video")).toBe(0);
    expect(((await a.pedir(`/videos/${id}/aprobar?estimar=1`, {})).cuerpo as Cotizacion).costo.motores[0]!.pedidos.maximo).toBe(3);
    await a.pedir(`/videos/${id}/aprobar`, {});
    await a.hasta(id, "completado");
    expect(a.cuenta("video")).toBe(3);
    expect(a.piezas(id)).toEqual(ahora);
  });

  it("la calidad se puede cambiar al aprobar", async () => {
    const a = await abrir(), id = await a.crear();
    await a.hasta(id, "por_aprobar");
    const antes = a.piezas(id);
    const alta = (await a.pedir(`/videos/${id}/aprobar?estimar=1`, { calidad: "1080p" })).cuerpo as Cotizacion;
    expect([alta.calidad, alta.costo.motores[0]!.usd]).toEqual(["1080p", { minimo: 6, maximo: 6 }]);
    expect(alta.calidades.find((c) => c.id === "720p")!.usd).toEqual({ minimo: 3, maximo: 3 });
    await a.pedir(`/videos/${id}/aprobar`, { calidad: "1080p" });
    expect((await a.hasta(id, "completado")).pedido.calidad).toBe("1080p");
    expect(a.pedidos.flatMap((p) => (p.kind === "video" ? [p.calidad] : []))).toEqual(["1080p", "1080p", "1080p"]);
    expect(a.piezas(id)).toEqual(antes);
  });

  it("cancelar no gasta más; continuar vuelve a esperar la aprobación", async () => {
    const a = await abrir(), id = await a.crear();
    await a.hasta(id, "por_aprobar");
    const n = a.pedidos.length;
    expect((await a.pedir(`/videos/${id}/cancelar`, {})).cuerpo.estado).toBe("cancelado");
    await a.ctx.queue.idle(id);
    expect((await a.pedir(`/videos/${id}/aprobar`, {})).status).toBe(409);
    expect((await a.pedir(`/videos/${id}/reintentar?estimar=1`, {})).cuerpo).toMatchObject({ boceto: true, maximo: 0, costo: { motores: [] } });
    expect((await a.pedir(`/videos/${id}/reintentar`, {})).cuerpo.estado).toBe("por_aprobar");
    expect(a.pedidos.length).toBe(n);
    // Cancelado también se puede cambiar, y sigue sin salir ningún clip.
    await a.pedir(`/videos/${id}/cancelar`, {});
    await a.pedir(`/videos/${id}/escenas/1`, { voz: "Otra manera de empezar el día." }, "PATCH");
    await a.hasta(id, "por_aprobar");
    expect(a.cuenta("video")).toBe(0);
    await a.pedir(`/videos/${id}/aprobar`, {});
    await a.hasta(id, "completado");
    expect(a.cuenta("video")).toBe(3);
  });

  it("si una imagen nueva falla, se corrige y los clips de antes no reviven", async () => {
    const a = await abrir({ fallar: (p) => p.kind === "image" && p.prompt.includes("IMPOSIBLE") }), id = await a.crear();
    const v = await a.hasta(id, "por_aprobar");
    await a.pedir(`/videos/${id}/escenas/1`, { queSeVe: "Algo IMPOSIBLE de dibujar" }, "PATCH");
    expect((await a.hasta(id, "fallido")).boceto).toEqual(v.boceto);
    await a.pedir(`/videos/${id}/escenas/1`, { voz: "Hoy desayunas distinto." }, "PATCH");
    await a.hasta(id, "fallido");
    await a.pedir(`/videos/${id}/escenas/1`, { queSeVe: "Una licuadora sobre la mesa" }, "PATCH");
    await a.hasta(id, "por_aprobar");
    const pendientes = a.ctx.queue.group(id).filter((t) => t.type === "escena.clip" && t.status === "pendiente");
    expect(pendientes.map((t) => (t.payload as CargaClip).escena.numero).sort()).toEqual([1, 2, 3]);
    await a.pedir(`/videos/${id}/aprobar`, {});
    await a.hasta(id, "completado");
    expect(a.cuenta("video")).toBe(3);
  });

  it("quien habla a cámara va con subtítulos y sin voz, y no se paga una de reemplazo", async () => {
    const a = await abrir(), id = await a.crear("entrevista-callejera");
    const v = await a.hasta(id, "por_aprobar");
    const habladas = v.guion!.escenas.filter((e) => e.tipo === "dialogo").length;
    expect(habladas).toBeGreaterThan(0);
    const conVoz = a.pedidos.flatMap((p) => (p.kind === "voice" ? [p.prompt] : [])).join(" ");
    for (const e of v.guion!.escenas) if (e.tipo === "dialogo") expect(conVoz).not.toContain(e.voz);
    expect(a.cuenta("video")).toBe(0);
    const { video, audio } = await a.medir(v.boceto!.key);
    expect(Math.abs(video - audio)).toBeLessThan(0.1);
    await a.pedir(`/videos/${id}/aprobar`, {});
    await a.hasta(id, "completado");
    expect(a.cuenta("video")).toBe(3);
  });

  it("un video cantado se oye con su canción, que se paga una vez", async () => {
    const tematica = (await (await abrir()).pedir("/catalog")).cuerpo.tematicas.find((t: { tipoEscena: string }) => t.tipoEscena === "cancion").id as string;
    const a = await abrir(), id = await a.crear(tematica);
    const v = await a.hasta(id, "por_aprobar");
    expect([a.cuenta("music"), a.cuenta("video")]).toEqual([1, 0]);
    await a.medir(v.boceto!.key);
    await a.pedir(`/videos/${id}/aprobar`, {});
    await a.hasta(id, "completado");
    expect([a.cuenta("music"), a.cuenta("video")]).toEqual([1, 3]);
  });

  it("sin la opción sale todo como antes, con los mismos pedidos", async () => {
    const a = await abrir(), sin = await a.crear("crochet", {});
    const v = await a.hasta(sin, "completado");
    const tipos = a.pedidos.map((p) => p.kind).sort();
    expect(a.ctx.queue.group(sin).filter((t) => /boceto|aprobacion/.test(t.type))).toEqual([]);
    expect(v.boceto).toBeUndefined();
    expect((await a.pedir(`/videos/${sin}/aprobar?estimar=1`, {})).status).toBe(409);
    a.pedidos.length = 0;
    const con = await a.crear();
    await a.hasta(con, "por_aprobar");
    await a.pedir(`/videos/${con}/aprobar`, {});
    await a.hasta(con, "completado");
    expect(a.pedidos.map((p) => p.kind).sort()).toEqual(tipos);
  });
});

it("una imagen fija se mueve despacio y dura lo pedido", async () => {
  const { ctx, storage, dir } = await appDePrueba();
  const png = join(dir, "carta.png");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=768x1376", "-frames:v", "1", png]);
  await storage.put("carta.png", { path: png }, "image/png");
  const { key, seconds } = await ctx.services.montaje.montar({
    escenas: [0, 1].map(() => ({ clipKey: "carta.png", fija: true as const, texto: "", seconds: 2 })), subtitulos: false, salida: { ancho: 180, alto: 320 },
    tarjeta: { titular: "Pide la tuya", oferta: "", detalle: "", llamado: "Escríbenos", marca: "Licuamás", destino: "whatsapp", seconds: 1 },
  });
  expect(seconds).toBe(5);
  const ruta = await storage.local(key);
  const cuadro = (t: number) => execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", ruta, "-frames:v", "1", "-vf", "format=gray", "-f", "rawvideo", "-"]);
  const cambio = (a: number, b: number) => { const x = cuadro(a), y = cuadro(b); return x.reduce((s, v, i) => s + Math.abs(v - y[i]!), 0) / x.length; };
  // Se acerca en la primera y se aleja en la segunda, sin saltos entre cuadros seguidos.
  for (const t of [0, 2]) {
    expect(cambio(t + 0.1, t + 1.8)).toBeGreaterThan(5);
    expect(cambio(t + 1, t + 1.034)).toBeLessThan(cambio(t + 0.1, t + 1.8) / 4);
  }
});

it("el borrador animado de un invitado es solo suyo, sin nombres de modelos, y se cobra a su nombre", async () => {
  const claves = { ESTUDIO_CLAVE: "una-clave-de-prueba", ESTUDIO_CLAVE_INVITADO: "otra-clave-de-invitado" };
  const a = await abrir({ env: claves });
  const enviar = (datos: Record<string, string>) => a.app.request("/entrar", { method: "POST", body: new URLSearchParams(datos) });
  const entrar = async (nombre: string) => {
    const pase = /name="pase" value="([^"]+)"/.exec(await (await enviar({ clave: claves.ESTUDIO_CLAVE_INVITADO })).text())![1]!;
    const cookie = (await enviar({ pase, nombre })).headers.get("set-cookie")!.split(";")[0]!;
    return async (ruta: string, body?: unknown) => {
      const r = await a.app.request(`/api${ruta}`, { method: body ? "POST" : "GET", headers: { cookie, "Content-Type": "application/json" }, ...(body !== undefined && { body: JSON.stringify(body) }) });
      return { status: r.status, cuerpo: await r.json() as any };
    };
  };
  const ana = await entrar("Ana"), luis = await entrar("Luis");
  const id = (await ana("/videos", { brief, carrito: [{ tematica: "crochet", clips: 3 }], boceto: true })).cuerpo.videos[0].id;
  await expect.poll(async () => (await ana(`/videos/${id}`)).cuerpo.estado, { timeout: 40_000 }).toBe("por_aprobar");
  for (const ruta of [`/videos/${id}/aprobar`, `/videos/${id}/aprobar?estimar=1`]) expect((await luis(ruta, {})).status).toBe(404);
  const falta = await ana(`/videos/${id}/aprobar?estimar=1`, {});
  expect(falta.cuerpo).toMatchObject({ costo: { motores: [{ nombre: "Total", usd: { minimo: 3, maximo: 3 } }] } });
  expect(JSON.stringify([falta.cuerpo, (await ana(`/videos/${id}`)).cuerpo])).not.toMatch(/esp[ií]a|mock|simulado|desglose/i);
  // Los clips se vuelven a encargar al cambiar la calidad: siguen siendo suyos.
  expect((await ana(`/videos/${id}/aprobar`, { calidad: "1080p" })).status).toBe(200);
  await expect.poll(async () => (await ana(`/videos/${id}`)).cuerpo.estado, { timeout: 40_000 }).toBe("completado");
  const deQuien = a.db.prepare("SELECT DISTINCT persona FROM usos_motor WHERE grupo = ?").all(id).map((f) => f.persona);
  expect(deQuien).toEqual(["ana"]);
});

it("lo guardado antes no lleva la opción; el formulario la trae marcada", () => {
  expect(PedidoV1.parse({ brief, carrito: [{ tematica: "crochet" }] }).boceto).toBe(false);
  expect(combinar({ marca: "Mía" }).boceto).toBe(true);
  expect(combinar({ boceto: false }).boceto).toBe(false);
  // Se envió y no se supo la respuesta: tiene que poder repetirse igual.
  expect(combinar({ envio: { id: "x", pedido: "{}" } }).boceto).toBe(false);
});
