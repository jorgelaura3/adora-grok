import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invitado } from "../src/server/access/sesion.ts";
import { recursoDe } from "../src/server/access/invitado.ts";
import { EJEMPLOS } from "../src/server/ejemplos/lista.ts";
import { CATALOGO } from "../src/server/engines/modelos/catalogo.ts";
import type { GastoPersona } from "../src/server/gasto/tipos.ts";
import type { EstadoMotor, PedidoMotor } from "../src/shared/engine.ts";
import { csv, rango, usd } from "../src/web/gasto/cuentas.ts";
import { appDePrueba } from "./helpers.ts";

const CLAVE = "una-clave-de-prueba", INVITADO = "otra-clave-de-invitado";
const claves = { ESTUDIO_CLAVE: CLAVE, ESTUDIO_CLAVE_INVITADO: INVITADO };
const brief = { marca: "Licuamás", queVende: "Licuadora portátil", publico: "Personas apuradas", dolor: "Salen sin desayunar", oferta: "Envío gratis", pais: "PE" };
const pedido = { brief, carrito: [{ tematica: "crochet", clips: 3 }] };

const persona35 = { descripcion: "Mujer de 35 años con delantal azul", marca: "Licuamás", publico: "Mamás que trabajan" };

const carpetas: string[] = [];
const carpeta = () => { const d = mkdtempSync(join(tmpdir(), "t32-")); carpetas.push(d); return d; };
afterAll(() => { for (const d of carpetas) rmSync(d, { recursive: true, force: true }); });
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

type App = Awaited<ReturnType<typeof appDePrueba>>["app"];
const enviar = (app: App, datos: Record<string, string>) => app.request("/entrar", { method: "POST", body: new URLSearchParams(datos) });
const galleta = (r: Response) => r.headers.get("set-cookie")!.split(";")[0]!;
async function pase(app: App) {
  const r = await enviar(app, { clave: INVITADO });
  expect([r.status, r.headers.get("set-cookie")]).toEqual([200, null]);
  return /name="pase" value="([^"]+)"/.exec(await r.text())![1]!;
}
const entrarComo = async (app: App, nombre?: string) =>
  galleta(await enviar(app, nombre === undefined ? { clave: CLAVE } : { pase: await pase(app), nombre }));

/** «Runware» cobra por imágenes y clips, y sus archivos llevan su nombre, como el de verdad. Nada sale de aquí. */
async function abrir(extra: Record<string, string> = {}, dir?: string) {
  const s = await appDePrueba({ ...claves, MOTOR: "runware", ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320", ...extra }, dir);
  const mock = s.ctx.engines.list().find((m) => m.id === "mock")!;
  const control: { responder(p: PedidoMotor, id: string): EstadoMotor | null; pedidos: PedidoMotor[] } = { responder: () => null, pedidos: [] };
  Object.assign(s.ctx.engines.list().find((m) => m.id === "runware")!, {
    falta: () => null, costo: (p: PedidoMotor) => (p.kind === "video" ? 0.25 : p.kind === "image" ? 0.1 : 0),
    start(p: PedidoMotor, signal?: AbortSignal) { control.pedidos.push(p); return mock.start(p, signal); },
    async poll(id: string, p: PedidoMotor) {
      const propia = control.responder(p, id);
      if (propia) return propia;
      const r = await mock.poll(id, p);
      if (r.status !== "done" || !r.result.key) return r;
      const key = `runware-${id.replace(/\W/g, "")}${r.result.key.slice(r.result.key.lastIndexOf("."))}`;
      if (!(await s.storage.head(key))) await s.storage.put(key, await s.storage.get(r.result.key), (await s.storage.head(r.result.key))!.contentType);
      return { ...r, result: { ...r.result, key, model: "google:gemini@3.5-flash" }, costo: p.kind === "video" ? 0.2 : undefined };
    },
  });
  s.start();
  const cliente = (cookie: string) => async (ruta: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
    const r = await s.app.request(`/api${ruta}`, { method, headers: { cookie, ...(body !== undefined && { "Content-Type": "application/json" }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
    return { status: r.status, cuerpo: (r.status === 204 ? null : await r.json()) as any };
  };
  const como = async (nombre?: string) => cliente(await entrarComo(s.app, nombre));
  const quieto = (grupo: string) => s.ctx.queue.idle(grupo, 40_000);
  const crear = async (api: ReturnType<typeof cliente>, otro: object = {}) => {
    const { status, cuerpo } = await api("/videos", { ...pedido, ...otro });
    expect([status, cuerpo.error]).toEqual([201, undefined]);
    const id = cuerpo.videos[0].id as string;
    await quieto(id);
    return id;
  };
  const gasto = async (api: ReturnType<typeof cliente>) => (await api("/gasto")).cuerpo.personas as GastoPersona[];
  return { ...s, control, como, crear, quieto, gasto };
}

describe("entrar", () => {
  it("la clave de invitado pide el nombre, y con él se entra; /salir cierra", async () => {
    const { app } = await appDePrueba(claves);
    const p = await pase(app);
    expect((await enviar(app, { pase: p, nombre: " 1 " })).status).toBe(400);
    const r = await enviar(app, { pase: p, nombre: "  Ana   María ", volver: "/v1" });
    expect([r.status, r.headers.get("location")]).toEqual([303, "/v1"]);
    const headers = { cookie: galleta(r) };
    expect(await (await app.request("/api/sesion", { headers })).json()).toEqual({ modo: "invitado", nombre: "Ana María", salir: true });
    const fuera = await app.request("/salir", { method: "POST", headers });
    expect([fuera.status, galleta(fuera)]).toEqual([303, "adora_sesion="]);
    const admin = { cookie: await entrarComo(app) };
    expect(await (await app.request("/api/sesion", { headers: admin })).json()).toEqual({ modo: "administrador", nombre: "Administrador", salir: true });
  });

  it("sin contraseñas todo es del administrador", async () => {
    const { app } = await appDePrueba();
    expect(await (await app.request("/api/sesion")).json()).toEqual({ modo: "administrador", nombre: "Administrador", salir: false });
    expect((await app.request("/api/gasto")).status).toBe(200);
  });

  it.each([["corta", "corta"], ["igual a la otra", CLAVE]])("una clave de invitado %s deja cerrado ese modo; el administrador entra", async (_, mala) => {
    const { app } = await appDePrueba({ ESTUDIO_CLAVE: CLAVE, ESTUDIO_CLAVE_INVITADO: mala });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("ESTUDIO_CLAVE_INVITADO"));
    if (mala !== CLAVE) expect((await enviar(app, { clave: mala })).status).toBe(401);
    expect((await enviar(app, { clave: CLAVE })).status).toBe(303);
  });

  it("solo con la clave de invitado, el estudio queda cerrado", async () => {
    const { app } = await appDePrueba({ ESTUDIO_CLAVE_INVITADO: INVITADO });
    expect((await app.request("/api/engines")).status).toBe(503);
  });

  it("nadie se hace pasar por otro ni por el administrador", async () => {
    const { app } = await appDePrueba(claves);
    const pedir = async (cookie: string, a = app) => (await a.request("/api/videos", { headers: { cookie } })).status;
    const ana = await entrarComo(app, "Ana"), [vence, , firma] = ana.split("=")[1]!.split(".");
    expect(await pedir(ana)).toBe(200);
    expect(await pedir(`adora_sesion=${vence}..${firma}`)).toBe(401);
    expect(await pedir(`adora_sesion=${vence}.${Buffer.from("Luis").toString("base64url")}.${firma}`)).toBe(401);
    expect((await enviar(app, { pase: "99999999999999.x", nombre: "Ana" })).status).toBe(401);
    const p = await pase(app);
    // Cambiar la clave de invitado, o quitarla, cierra las sesiones de todos los invitados.
    for (const otra of [{ ...claves, ESTUDIO_CLAVE_INVITADO: "una-nueva-de-invitado" }, { ESTUDIO_CLAVE: CLAVE }]) expect(await pedir(ana, (await appDePrueba(otra)).app)).toBe(401);
    vi.useFakeTimers({ now: Date.now() + 16 * 60_000, toFake: ["Date"] });
    expect((await enviar(app, { pase: p, nombre: "Ana" })).status).toBe(401);
  });

  it("el mismo nombre es la misma persona, con o sin tildes; la ñ no es una tilde", () => {
    expect(["Ana María", " ANA  maria "].map((n) => invitado(n)!.id)).toEqual(["ana maria", "ana maria"]);
    expect(invitado("Peña")!.id).not.toBe(invitado("Pena")!.id);
    for (const malo of ["", "a", "  ", "123", "x".repeat(61), undefined]) expect(invitado(malo), String(malo)).toBeNull();
  });
});

describe("lo de cada uno", () => {
  it("un invitado solo ve y toca lo suyo; el administrador ve todo y quién lo pidió", async () => {
    const s = await abrir();
    const [ana, luis, admin] = [await s.como("Ana"), await s.como("Luis"), await s.como()];
    const deAna = await s.crear(ana, { pedidoId: "11111111-1111-4111-8111-111111111111" }), deAdmin = await s.crear(admin);
    // El mismo id de pedido, de otra persona, es otro pedido.
    const deLuis = await s.crear(luis, { pedidoId: "11111111-1111-4111-8111-111111111111" });
    expect(deLuis).not.toBe(deAna);
    const lista = async (api: typeof ana) => (await api("/videos")).cuerpo.videos.map((v: { id: string; pedidoPor?: string }) => [v.id, v.pedidoPor]);
    expect(await lista(ana)).toEqual([[deAna, undefined]]);
    expect(await lista(admin)).toEqual([[deLuis, "Luis"], [deAdmin, undefined], [deAna, "Ana"]]);
    for (const [ruta, body, metodo] of [[""], ["/reintentar", {}], ["/cancelar", {}], ["/escenas/1", {}, "PATCH"], ["/ediciones"], ["", undefined, "DELETE"]] as [string, object?, string?][])
      for (const id of [deLuis, deAdmin]) expect((await ana(`/videos/${id}${ruta}`, body, metodo)).status, `${metodo} ${ruta}`).toBe(404);
    expect((await ana(`/usos/${deLuis}`)).status).toBe(404);

    const p = await ana("/proyectos", { formato: "ugc-sin-producto", brief });
    expect([p.status, p.cuerpo.error]).toEqual([201, undefined]);
    expect((await luis(`/proyectos/${p.cuerpo.id}`)).status).toBe(404);
    expect((await luis("/proyectos")).cuerpo.proyectos).toEqual([]);
    expect((await ana("/proyectos")).cuerpo.proyectos).toHaveLength(1);
    expect((await admin("/proyectos")).cuerpo.proyectos[0].pedidoPor).toBe("Ana");

    const persona = (await ana("/avatares", persona35)).cuerpo.id as string;
    expect(persona).toBeTruthy();
    expect((await luis(`/avatares/${persona}`)).status).toBe(404);
    const consulta = (await ana("/angulos", { brief, tematica: "crochet" })).cuerpo.id as string;
    expect([(await luis(`/consultas/${consulta}`)).status, (await ana(`/consultas/${consulta}`)).status]).toEqual([404, 200]);
  });

  it("un invitado usa siempre el motor por defecto, aunque pida otro", async () => {
    const s = await abrir();
    const ana = await s.como("Ana");
    await s.crear(ana, { motor: "mock" });
    expect(s.control.pedidos.filter((p) => p.kind === "video").length).toBeGreaterThan(0);
  });
});

describe("un invitado no se entera de con qué se hace", () => {
  const PROHIBIDO = [...new Set([
    ...CATALOGO.flatMap((m) => [m.nombre, m.id, ...Object.values(m.proveedores)]), "Runware", "fal.ai", "Grok Bot", "grokbot", "Replicate", "Modelos elegidos", "Simulado",
    "gemini", "seedance", "seedream", "pixverse", "minimax", "happywan", "ace-step", "piper", "nano banana", "bytedance", "RUNWARE_API_KEY",
  ])].filter((x): x is string => !!x && x.length > 3).map((x) => x.toLowerCase());
  const nombra = (texto: string) => PROHIBIDO.filter((x) => texto.toLowerCase().includes(x));

  it("ninguna ruta de la API lo dice, y las de administrar están cerradas", async () => {
    const s = await abrir();
    const ana = await s.como("Ana");
    for (const e of EJEMPLOS) for (const k of [e.key, e.portada]) if (k) await s.storage.put(k, new Uint8Array(10), "video/mp4");
    // Uno sale bien y con avisos; el otro falla con un error que nombra al servicio y al modelo.
    const bueno = await s.crear(ana);
    s.control.responder = (p) => (p.kind === "video" ? { status: "failed", error: "PixVerse V7 (pixverse:pixverse@7) no pudo; revisa RUNWARE_API_KEY. Provider ByteDance", retryable: false } : null);
    const malo = await s.crear(ana);
    s.control.responder = () => null;
    const persona = (await ana("/avatares", persona35)).cuerpo.id as string;
    await s.quieto(`avatar-${persona}`);
    const consulta = (await ana("/angulos", { brief, tematica: "crochet" })).cuerpo.id as string;
    await s.quieto(s.ctx.queue.get(consulta)!.groupId);
    const proyecto = (await ana("/proyectos", { formato: "ugc-sin-producto", brief, motor: "mock" })).cuerpo.id as string;
    expect((await ana(`/proyectos/${proyecto}/pasos/datos/aprobar`, { version: 1 })).cuerpo.error).toBeUndefined();
    expect((await ana(`/proyectos/${proyecto}/pasos/estrategia/ejecutar`, {})).cuerpo.error).toBeUndefined();
    await s.quieto(proyecto);

    const anuncio = (await ana("/referencias", { key: (await ana(`/videos/${bueno}`)).cuerpo.videoKey })).cuerpo.id as string;
    await s.quieto(`referencia-${anuncio}`);

    const ids: [RegExp, string[]][] = [[/^\/videos\/:/, [bueno, malo]], [/^\/proyectos\/:/, [proyecto]], [/^\/avatares\/:/, [persona]], [/^\/consultas\/:/, [consulta]], [/^\/referencias\/:/, [anuncio]], [/^\/usos\/:/, [bueno, malo, proyecto, `avatar-${persona}`]]];
    const vistas: string[] = [], malas: string[] = [];
    const rutas = [...new Set(s.app.routes.filter((r) => r.method === "GET" && r.path.startsWith("/api/")).map((r) => r.path.slice(4)))]
      // Estas no responden JSON: se miran en «las muestras de voz son de todos» y abajo.
      .filter((r) => r !== "/*" && !r.startsWith("/files/") && r !== "/voces/:voz/muestra");
    for (const r of rutas) for (const id of ids.find(([de]) => de.test(r))?.[1] ?? ["1"]) {
      const ruta = r.replace(/:[a-z]+/i, id).replace(/:paso/, "datos").replace(/:[a-zA-Z]+/g, "1"), { status, cuerpo } = await ana(ruta);
      if (/^\/(engines|modelos|gasto)/.test(ruta)) { expect(status, ruta).toBe(403); continue; }
      if (status === 200) vistas.push(ruta);
      const n = nombra(JSON.stringify(cuerpo));
      if (n.length) malas.push(`${ruta}: ${n}`);
    }
    expect(malas).toEqual([]);
    expect(vistas).toEqual(expect.arrayContaining(["/videos", `/videos/${bueno}`, `/videos/${malo}`, `/usos/${bueno}`, "/ejemplos", "/catalog", "/voces/muestras", "/proyectos", `/proyectos/${proyecto}`, `/avatares/${persona}`, `/consultas/${consulta}`, `/referencias/${anuncio}`, "/health"]));

    const costo = (await ana("/costos/videos", { ...pedido, motor: "runware" })).cuerpo;
    expect(nombra(JSON.stringify(costo))).toEqual([]);
    expect(costo.costo.motores).toEqual([{ motor: "total", nombre: "Total", pedidos: expect.any(Object), usd: { minimo: expect.any(Number), maximo: expect.any(Number) } }]);
    expect(costo.costo.motores[0].usd.minimo).toBeGreaterThan(0);

    // Con la calidad también: el precio de cada una y por qué falta alguna, pero no en qué se va.
    const admin = await s.como(), { motor: _m, ...deProyecto } = { formato: "ugc-sin-producto", brief, motor: "mock" };
    for (const [ruta, cuerpo, limite] of [["/costos/videos", pedido, "1080p"], ["/costos/proyectos", { ...deProyecto, formato: "producto-solo" }, "1080p"], ["/costos/proyectos", deProyecto, ""]] as const) {
      const suyo = await ana(ruta, { ...cuerpo, calidad: "480p" }), completo = await admin(ruta, { ...cuerpo, calidad: "480p" });
      expect([suyo.status, completo.status], ruta).toEqual([200, 200]);
      expect(nombra(JSON.stringify(suyo.cuerpo)), ruta).toEqual([]);
      expect(suyo.cuerpo).not.toHaveProperty("desglose");
      expect(completo.cuerpo.desglose.length).toBeGreaterThan(1);
      // Lo demás es lo mismo que ve el administrador, también el motivo palabra por palabra.
      expect(suyo.cuerpo.calidad).toBe("480p");
      expect(suyo.cuerpo.calidades).toEqual(completo.cuerpo.calidades);
      expect(suyo.cuerpo.calidades[0].usd.maximo).toBeGreaterThan(0);
      if (limite) expect(suyo.cuerpo.calidades[3].motivo).toBe(`Los clips sin voz llegan hasta ${limite} con lo que está elegido ahora.`);
      // No elige motor: el simulado sería gratis.
      expect((await ana(ruta, { ...cuerpo, calidad: "480p", motor: "mock" })).cuerpo).toEqual(suyo.cuerpo);
    }
    const imposible = await ana("/videos", { ...pedido, calidad: "2k" });
    expect([imposible.status, imposible.cuerpo.error]).toEqual([400, "Los clips sin voz llegan hasta 1080p con lo que está elegido ahora."]);

    const fallido = (await ana(`/videos/${malo}`)).cuerpo;
    expect(fallido.estado).toBe("fallido");
    expect(fallido.error).toMatch(/\S/);
    // Lo que escribió la persona no se toca, y sus archivos abren con el nombre que ve.
    const v = (await ana(`/videos/${bueno}`)).cuerpo, key = v.escenas.find((e: any) => e.clipKey).clipKey;
    expect(v.pedido.brief).toMatchObject(brief);
    const cookie = await entrarComo(s.app, "Ana"), abre = async (k: string) => (await s.app.request(`/api/files/${k}`, { headers: { cookie } })).status;
    expect(await abre(key)).toBe(200);
    const ejemplos = (await ana("/ejemplos")).cuerpo as typeof EJEMPLOS;
    expect(ejemplos.map((e) => e.titulo)).toEqual(EJEMPLOS.filter((e) => e.clase === "completo").map((e) => e.titulo));
    for (const e of ejemplos) expect([await abre(e.key), await abre(e.portada!)]).toEqual([200, 200]);

    for (const [ruta, metodo] of [["/modelos/uso", "PUT"], ["/modelos/proveedor", "PUT"], ["/files/x.png", "PUT"]] as const) expect((await ana(ruta, {}, metodo)).status, ruta).toBe(403);
  });

  it("los avisos de calidad le llegan enteros", async () => {
    const s = await abrir();
    const runware = s.ctx.engines.list().find((m) => m.id === "runware")!, ana = await s.como("Ana");
    const id = await s.crear(ana, { calidad: "1080p" });
    runware.calidades = () => ["480p", "720p"];
    expect((await ana(`/videos/${id}/escenas/1/rehacer`, { que: "clip" })).status).toBeLessThan(300);
    await s.quieto(id);
    const { avisos, pedido: suyo } = (await ana(`/videos/${id}`)).cuerpo;
    expect(suyo.calidad).toBe("1080p");
    expect(avisos.join("\n")).toContain("Escena 1: este clip salió en 720p y no en 1080p, porque los clips sin voz no se hacen en esa calidad");
    expect(nombra(avisos.join())).toEqual([]);
  });

  it("toda ruta con un id está clasificada: una nueva tiene que decir de quién es", async () => {
    const s = await appDePrueba(claves);
    const conId = new Set(s.app.routes.map((r) => r.path).filter((p) => /^\/api\/[^:]*:/.test(p)));
    const sinDueno = [...conId].filter((p) => recursoDe(s.ctx, p.replace(/:[a-zA-Z]+/g, "x")) === undefined);
    // Los archivos se abren con una clave que no se puede adivinar; las muestras de voz son de todos.
    expect(sinDueno.sort()).toEqual(["/api/files/:key", "/api/voces/:voz/muestra"]);
  });
});

describe("la cuenta", () => {
  it("cada gasto es de quien lo causó, con lo cobrado de verdad, y sobrevive al borrado", async () => {
    const s = await abrir();
    const [ana, admin] = [await s.como("Ana"), await s.como()];
    const id = await s.crear(ana);
    const consulta = (await ana("/angulos", { brief, tematica: "crochet" })).cuerpo.id as string;
    await s.quieto(s.ctx.queue.get(consulta)!.groupId);
    const n = (k: string) => s.control.pedidos.filter((p) => p.kind === k).length;
    const clips = n("video"), imagenes = n("image");
    const [una, ...otras] = await s.gasto(admin);
    expect(otras).toEqual([]);
    expect(una).toMatchObject({ id: "ana", nombre: "Ana", videos: 1 });
    // Los clips dicen lo que cobraron; de las imágenes solo se sabe el precio.
    expect(una!.cobrado).toBeCloseTo(clips * 0.2);
    expect(una!.estimado).toBeCloseTo(imagenes * 0.1);
    expect(una!.usd).toBeCloseTo(una!.cobrado + una!.estimado);
    expect(una!.detalle.map((d) => [d.tipo, d.titulo]).sort()).toEqual([["consulta", "Ideas y ajustes del guion"], ["video", "Licuamás"]]);

    // Lo rehace el administrador: lo paga él, y se sabe de quién era.
    expect((await admin(`/videos/${id}/escenas/1/rehacer`, { que: "clip" })).status).toBeLessThan(300);
    await s.quieto(id);
    const despues = await s.gasto(admin);
    expect(despues.map((p) => p.id)).toEqual(["ana", ""]);
    expect(despues[0]!.usd).toBeCloseTo(una!.usd);
    expect(despues[1]!.detalle).toMatchObject([{ id, titulo: "Licuamás", de: "Ana" }]);
    expect(despues[1]!.usd).toBeGreaterThan(0);

    expect((await ana(`/videos/${id}`, undefined, "DELETE")).status).toBeLessThan(300);
    const final = await s.gasto(admin);
    expect(final[0]!.usd).toBeCloseTo(una!.usd);
    expect(final[0]!.detalle.find((d) => d.tipo === "video")).toMatchObject({ titulo: "Licuamás", borrado: true });
    // Fuera del periodo no aparece nadie.
    expect((await admin("/gasto?desde=2000-01-01T00:00:00.000Z&hasta=2000-02-01T00:00:00.000Z")).cuerpo.personas).toEqual([]);
    expect((await admin("/gasto?desde=ayer")).status).toBe(400);
  });

  it("dos personas a la vez no se mezclan", async () => {
    const s = await abrir();
    const [ana, luis, admin] = [await s.como("Ana"), await s.como("Luis"), await s.como()];
    const [a, b] = await Promise.all([s.crear(ana), s.crear(luis)]);
    const personas = await s.gasto(admin);
    expect(personas.map((p) => [p.id, p.detalle.map((d) => d.id)]).sort()).toEqual([["ana", [a]], ["luis", [b]]]);
    expect(personas[0]!.usd).toBeCloseTo(personas[1]!.usd);
  });

  it("cada invitado ve su propio uso, igual que en la cuenta del administrador y sin lo de nadie más", async () => {
    const s = await abrir();
    const [ana, luis, eva, admin] = [await s.como("Ana"), await s.como("Luis"), await s.como("Eva"), await s.como()];
    const [a] = await Promise.all([s.crear(ana), s.crear(luis), s.crear(admin)]);
    const uso = async (api: typeof ana, q = "") => (await api(`/mi-uso${q}`)).cuerpo as GastoPersona;
    const suyo = await uso(ana);
    expect(suyo).toEqual((await s.gasto(admin)).find((p) => p.id === "ana"));
    expect([suyo.detalle.map((d) => d.id), suyo.videos]).toEqual([[a], 1]);
    expect(suyo.usd).toBeGreaterThan(0);
    // No se puede pedir el de otro, y borrar un video no lo descuenta.
    expect(await uso(ana, "?persona=luis&id=luis")).toEqual(suyo);
    expect((await ana(`/videos/${a}`, undefined, "DELETE")).status).toBeLessThan(300);
    expect(await uso(ana)).toMatchObject({ usd: suyo.usd, detalle: [{ borrado: true }] });
    expect(await uso(eva)).toEqual({ id: "eva", nombre: "Eva", videos: 0, usd: 0, cobrado: 0, estimado: 0, sinPrecio: 0, detalle: [] });
    expect(await uso(ana, "?desde=2000-01-01T00:00:00.000Z&hasta=2000-02-01T00:00:00.000Z")).toMatchObject({ usd: 0, detalle: [] });
  });

  it("las muestras de voz son de todos, y las paga quien las pidió primero", async () => {
    const s = await abrir();
    const oir = async (nombre: string) => {
      const headers = { cookie: await entrarComo(s.app, nombre) };
      const r = await s.app.request("/api/voces/cercano/muestra?motor=mock", { headers }), destino = r.headers.get("location")!;
      expect(r.status).toBe(302);
      expect(destino).toMatch(/^\/api\/files\/muestra-voz-cercano-\w+\.wav$/);
      const archivo = await s.app.request(destino, { headers });
      expect([archivo.status, archivo.headers.get("content-type")]).toEqual([200, "audio/wav"]);
      return destino;
    };
    expect(await oir("Luis")).toBe(await oir("Ana"));
    // El motor que mandó un invitado no cuenta.
    expect(s.control.pedidos.filter((p) => p.kind === "voice")).toHaveLength(1);
    expect(await s.gasto(await s.como())).toMatchObject([{ id: "luis", videos: 0, detalle: [{ tipo: "muestra", titulo: "Muestras de voz" }] }]);
  });

  it("los datos de antes de los invitados abren y son del administrador", async () => {
    const dir = carpeta();
    const s = await abrir({}, dir);
    const id = await s.crear(await s.como());
    await s.cerrar();
    // La base, como la dejó la versión anterior.
    const base = execFileSync("find", [dir, "-name", "*.db"], { encoding: "utf8" }).trim().split("\n")[0]!;
    const db = new DatabaseSync(base);
    db.exec("DROP TABLE recursos; DROP TABLE personas; DROP INDEX usos_motor_externo; ALTER TABLE usos_motor DROP COLUMN persona; ALTER TABLE usos_motor DROP COLUMN cobrado; ALTER TABLE trabajos DROP COLUMN persona");
    db.close();
    const otra = await abrir({}, dir);
    const [ana, admin] = [await otra.como("Ana"), await otra.como()];
    expect((await ana(`/videos/${id}`)).status).toBe(404);
    expect((await admin(`/videos/${id}`)).cuerpo).toMatchObject({ estado: "completado" });
    const [yo] = await otra.gasto(admin);
    expect(yo).toMatchObject({ id: "", nombre: "Administrador", videos: 1, cobrado: 0, detalle: [{ id, titulo: "Licuamás" }] });
    expect(yo!.usd).toBeGreaterThan(0);
  });

  it("el mes es el de quien mira, y el CSV no ejecuta fórmulas", () => {
    const hoy = new Date(2026, 0, 15);
    expect(rango("mes", hoy)).toEqual({ desde: new Date(2026, 0, 1).toISOString() });
    expect(rango("anterior", hoy)).toEqual({ desde: new Date(2025, 11, 1).toISOString(), hasta: new Date(2026, 0, 1).toISOString() });
    expect(rango("todo", hoy)).toEqual({});
    expect([0, 0.001, 1.239].map(usd)).toEqual(["US$ 0.00", "menos de US$ 0.01", "US$ 1.24"]);
    const d = { id: "v", tipo: "video" as const, titulo: '=1+1,"x"', ultimo: "2026-01-02T00:00:00.000Z", usd: 1, cobrado: 1, estimado: 0, sinPrecio: 0 };
    expect(csv([{ id: "ana", nombre: "Ana", videos: 1, usd: 1, cobrado: 1, estimado: 0, sinPrecio: 0, detalle: [d] }]).split("\r\n")[1])
      .toBe(`Ana,Video,"'=1+1,""x""",2026-01-02T00:00:00.000Z,1,1,0,0`);
  });
});

it("un invitado cambia la llamada a la acción de su video, sin ver modelos ni tocar la de otro, y queda en su cuenta", async () => {
  const s = await abrir(), ana = await s.como("Ana"), beto = await s.como("Beto"), admin = await s.como();
  const cierre = (instrucciones: string) => ({ boton: "Aparta la tuya", instrucciones, usoImagen: "referencia" });
  const id = await s.crear(ana, { brief: { ...brief, cierre: cierre("Fondo verde") } });
  const deAna = async () => (await s.gasto(admin)).find((p) => p.nombre === "Ana")!.usd;
  const antes = await deAna(), cambio = { cierre: cierre("Una playa ilustrada") };
  expect((await beto(`/videos/${id}/cierre`, cambio, "PATCH")).status).toBe(404);
  const conCierre = await ana("/costos/videos", { ...pedido, brief: { ...brief, cierre: cambio.cierre } });
  expect(conCierre.cuerpo.calidades[1].usd.maximo).toBeCloseTo((await ana("/costos/videos", pedido)).cuerpo.calidades[1].usd.maximo + 0.1);
  expect(conCierre.cuerpo).not.toHaveProperty("desglose");
  expect(JSON.stringify(conCierre.cuerpo)).not.toMatch(/runware|gemini|banana/i);
  const estimado = await ana(`/videos/${id}/cierre?estimar=1`, cambio, "PATCH");
  expect(estimado.cuerpo.costo.motores).toMatchObject([{ nombre: "Total", usd: { maximo: 0.1 } }]);
  expect(JSON.stringify(estimado.cuerpo)).not.toMatch(/runware/i);
  expect((await ana(`/videos/${id}/cierre`, cambio, "PATCH")).status).toBe(200);
  await s.quieto(id);
  expect((await ana(`/videos/${id}`)).cuerpo).toMatchObject({ estado: "completado", pedido: { brief: { cierre: cambio.cierre } } });
  expect(await deAna()).toBeCloseTo(antes + 0.1);
});
