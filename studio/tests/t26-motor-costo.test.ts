import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ErrorDefinitivo } from "../src/server/contracts.ts";
import type { Costo, Uso } from "../src/server/costs/tipos.ts";
import { costoDe, MODELOS } from "../src/server/engines/fal/modelos.ts";
import { TAREA_REVISION } from "../src/server/review/imagen.ts";
import type { CargaClip } from "../src/server/scenes/tipos.ts";
import type { Estimacion, EstimacionPedido, VistaVideo } from "../src/server/v1/tipos.ts";
import type { EstimacionProyecto } from "../src/server/v2/production/tipos.ts";
import type { EstadoMotor, Motor, PedidoMotor, TipoMotor } from "../src/shared/engine.ts";
import { Guion } from "../src/shared/schemas.ts";
import { appDePrueba } from "./helpers.ts";

const brief = { marca: "Licuamás", queVende: "Licuadora portátil", publico: "Personas apuradas", dolor: "Salen sin desayunar", oferta: "Envío gratis", pais: "PE" };
const env = { ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320", MOTOR: "base" };
const POR_IMAGEN = 0.1, POR_SEGUNDO = 0.05;

const carpetas: string[] = [];
afterAll(() => { for (const d of carpetas) rmSync(d, { recursive: true, force: true }); });
const carpeta = () => { const d = mkdtempSync(join(tmpdir(), "t26-")); carpetas.push(d); return d; };

/** «base» hace de Grok Bot (todo, sin precio) y «pago» de fal.ai (imágenes y clips, con precio). Ninguno sale de aquí. */
async function abrir(extra: Record<string, string> = {}, dir?: string) {
  const s = await appDePrueba({ ...env, ...extra }, dir);
  const mock = s.ctx.engines.list().find((m) => m.id === "mock")!;
  const pedidos: { motor: string; p: PedidoMotor }[] = [];
  const control = { clave: true, exigente: false, responder: (_p: PedidoMotor, _motor: string, _id: string): EstadoMotor | null => null };
  const espia = (id: string, parte: Partial<Motor>): Motor => ({
    ...mock, id, nombre: id.toUpperCase(), costo: undefined,
    async start(p, signal) { pedidos.push({ motor: id, p }); return mock.start(p, signal); },
    async poll(x, p) {
      const propia = control.responder(p, id, x);
      if (propia) return propia;
      const r = await mock.poll(x, p);
      return control.exigente && r.status === "done" && p.kind === "text" && p.prompt.startsWith(TAREA_REVISION)
        ? { ...r, result: { ...r.result, json: { problemas: [], motivo: "Está oscura", puntaje: 2 } } } : r;
    },
    ...parte,
  });
  s.ctx.engines.register(espia("base", {}));
  s.ctx.engines.register(espia("pago", {
    kinds: ["image", "video"], falta: () => (control.clave ? null : "falta configurar PAGO_KEY"),
    costo: (p) => (p.kind === "video" ? p.seconds * POR_SEGUNDO : POR_IMAGEN),
  }));
  s.start();
  const pedir = async (ruta: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
    const r = body === undefined ? await s.app.request(`/api${ruta}`, { method }) : await s.json(`/api${ruta}`, body, method);
    return { status: r.status, cuerpo: (await r.json()) as any };
  };
  const crear = async (item: object = {}, motor: string | undefined = "pago") => {
    const pedido = { brief, carrito: [{ tematica: "mecanismo-3d", clips: 3, ...item }], ...(motor && { motor }) };
    const { cuerpo: estimado } = await pedir("/costos/videos", pedido);
    const { status, cuerpo } = await pedir("/videos", pedido);
    expect([status, cuerpo.error]).toEqual([201, undefined]);
    return { id: cuerpo.videos[0].id as string, estimado: estimado as EstimacionPedido };
  };
  const terminar = async (id: string) => { await s.ctx.queue.idle(id, 40_000); return (await pedir(`/videos/${id}`)).cuerpo as VistaVideo; };
  const listo = async (id: string) => { const v = await terminar(id); expect([v.estado, v.error]).toEqual(["completado", undefined]); return v; };
  const uso = async (grupo: string) => (await pedir(`/usos/${grupo}`)).cuerpo as Uso;
  const tipos = (motor: string) => [...new Set(pedidos.filter((x) => x.motor === motor).map((x) => x.p.kind))].sort();
  return { ...s, pedidos, control, pedir, crear, terminar, listo, uso, tipos };
}
const de = <T extends { motor: string }>(ms: T[], motor: string) => ms.find((m) => m.motor === motor);
const total = (u: Uso, motor: string) => Object.values(de(u.motores, motor)?.pedidos ?? {}).reduce((a, b) => a + b, 0);
/** Lo hecho cabe en lo estimado, motor por motor y en dinero. */
function cabe(u: Uso, { motores }: Costo) {
  expect(u.motores.map((m) => m.motor).sort()).toEqual(motores.map((m) => m.motor).sort());
  for (const m of motores) {
    expect(total(u, m.motor)).toBeGreaterThanOrEqual(m.pedidos.minimo);
    expect(total(u, m.motor)).toBeLessThanOrEqual(m.pedidos.maximo);
    expect(de(u.motores, m.motor)!.usd === null).toBe(m.usd === null);
  }
}

describe("el motor elegido en la V1", () => {
  it("recibe las imágenes y los clips, y el de por defecto lo demás; se pide y se paga lo estimado", async () => {
    const s = await abrir();
    const { id, estimado } = await s.crear();
    expect(s.pedidos).toEqual([]);
    // Guion, narración y tres revisiones; el guion se puede corregir y la narración repetir en sus cuatro partes.
    expect(estimado).toMatchObject({ videos: 1, costo: { motores: [
      { motor: "pago", pedidos: { minimo: 6, maximo: 12 } }, { motor: "base", usd: null, pedidos: { minimo: 5, maximo: 16 } },
    ] } });
    const v = await s.listo(id);
    expect(v.motor).toEqual({ id: "pago", nombre: "PAGO" });
    expect([s.tipos("pago"), s.tipos("base")]).toEqual([["image", "video"], ["text", "voice"]]);
    const u = await s.uso(id);
    cabe(u, estimado.costo);
    const pago = de(u.motores, "pago")!;
    expect(pago.pedidos).toEqual({ image: 3, video: 3 });
    const segundos = s.pedidos.reduce((n, { p }) => n + (p.kind === "video" ? p.seconds : 0), 0);
    expect(pago.usd).toBeCloseTo(3 * POR_IMAGEN + segundos * POR_SEGUNDO);
  });

  it.each<[string, object, TipoMotor[]]>([
    ["personas que hablan", { tematica: "entrevista-callejera" }, ["text", "voice"]],
    ["una canción", { tematica: "musical" }, ["music", "text"]],
    ["un guion propio", { guionPropio: "Sales sin desayunar otra vez.\n\nCon Licuamás mezclas en segundos.\n\nY desayunas donde quieras.\n\nPídela hoy." }, ["text", "voice"]],
  ])("con %s también acierta los pedidos", async (_n, item, resto) => {
    const s = await abrir();
    const { id, estimado } = await s.crear(item);
    await s.listo(id);
    const u = await s.uso(id);
    cabe(u, estimado.costo);
    expect(total(u, "pago")).toBe(de(estimado.costo.motores, "pago")!.pedidos.minimo);
    expect(s.tipos("base")).toEqual(resto);
  });

  it("el máximo es lo que se paga cuando la revisión rechaza todas las imágenes", async () => {
    const s = await abrir();
    s.control.exigente = true;
    const { id, estimado } = await s.crear();
    await s.listo(id);
    const u = await s.uso(id);
    cabe(u, estimado.costo);
    expect(total(u, "pago")).toBe(de(estimado.costo.motores, "pago")!.pedidos.maximo);
  });

  it("cantidades y ángulos multiplican", async () => {
    const s = await abrir();
    const estimar = async (...carrito: object[]) => (await s.pedir("/costos/videos", { brief, carrito, motor: "pago" })).cuerpo as EstimacionPedido;
    const uno = await estimar({ tematica: "crochet", clips: 4 });
    const angulo = { nombre: "a", gancho: "Hola" };
    const varios = await estimar({ tematica: "crochet", clips: 4, cantidad: 2 }, { tematica: "crochet", clips: 4, angulos: [angulo, angulo, angulo] });
    expect(varios.videos).toBe(5);
    for (const [i, m] of varios.costo.motores.entries()) {
      expect(m.pedidos.maximo).toBe(5 * uno.costo.motores[i]!.pedidos.maximo);
      if (m.usd) expect(m.usd.minimo).toBeCloseTo(5 * uno.costo.motores[i]!.usd!.minimo);
    }
    expect(s.ctx.db.prepare("SELECT (SELECT COUNT(*) FROM videos) + (SELECT COUNT(*) FROM trabajos) AS n").get()).toEqual({ n: 0 });
  });

  it("rehacer, editar y reintentar siguen con él, y cada cambio pide lo estimado", async () => {
    const s = await abrir();
    const { id } = await s.crear();
    await s.listo(id);
    const cambiar = async (ruta: string, body: object, method = "POST") => {
      const { cuerpo: { costo } } = (await s.pedir(`/videos/${id}/escenas/${ruta}?estimar=1`, body, method)) as { cuerpo: Estimacion };
      s.pedidos.length = 0;
      expect((await s.pedir(`/videos/${id}/escenas/${ruta}`, body, method)).status).toBe(200);
      const v = await s.terminar(id);
      const hechos = (motor: string) => s.pedidos.filter((x) => x.motor === motor).length;
      for (const motor of ["pago", "base"]) {
        const { minimo, maximo } = de(costo.motores, motor)?.pedidos ?? { minimo: 0, maximo: 0 };
        expect(hechos(motor)).toBeGreaterThanOrEqual(minimo);
        expect(hechos(motor)).toBeLessThanOrEqual(maximo);
      }
      return { costo, v };
    };
    const clip = await cambiar("1/rehacer", { que: "clip" });
    const { p } = s.pedidos[0]!;
    expect(clip.costo.motores).toEqual([{ motor: "pago", nombre: "PAGO", pedidos: { minimo: 1, maximo: 1 }, usd: expect.anything() }]);
    expect(clip.costo.motores[0]!.usd!.minimo).toBeCloseTo(p.kind === "video" ? p.seconds * POR_SEGUNDO : NaN);
    await cambiar("2/rehacer", { que: "imagen" });
    expect([s.tipos("pago"), s.tipos("base")]).toEqual([["image", "video"], ["text"]]);
    await cambiar("3", { voz: "Prepara tu batido en la oficina, lava el vaso en segundos y sigue con tu día sin perder tiempo en la cocina" }, "PATCH");
    expect([s.tipos("pago"), s.tipos("base")]).toEqual([["video"], ["voice"]]);

    s.control.responder = (p, m) => (m === "pago" && p.kind === "image" ? { status: "failed", error: "roto", retryable: false } : null);
    await s.pedir(`/videos/${id}/escenas/1/rehacer`, { que: "imagen" });
    expect((await s.terminar(id)).error).toMatch(/PAGO: roto/);
    s.control.responder = () => null;
    s.pedidos.length = 0;
    await s.pedir(`/videos/${id}/reintentar`, {});
    await s.listo(id);
    expect(s.tipos("pago")).toEqual(["image", "video"]);
  });

  it("los intentos fallidos también cuentan, y borrar el video no borra su cuenta", async () => {
    const s = await abrir();
    const rotos = new Set<string>();
    s.control.responder = (p, _m, x) => (p.kind === "video" && (rotos.has(x) || rotos.size < 2) && rotos.add(x) ? { status: "failed", error: "se cayó" } : null);
    const { id } = await s.crear();
    await s.listo(id);
    expect(de((await s.uso(id)).motores, "pago")!.pedidos).toEqual({ image: 3, video: 5 });
    const antes = await s.uso(id);
    await s.pedir(`/videos/${id}`, undefined, "DELETE");
    expect(await s.uso(id)).toEqual(antes);
  });

  it("sin clave no se elige ni se gasta nada", async () => {
    const s = await abrir();
    s.control.clave = false;
    const lista = (await s.pedir("/engines")).cuerpo as { id: string }[];
    expect(lista.find((m) => m.id === "pago")).toMatchObject({ disponible: false, falta: "falta configurar PAGO_KEY", completa: { nombre: "BASE", falta: null } });
    const pedido = { brief, carrito: [{ tematica: "crochet", clips: 3 }], motor: "pago" };
    for (const ruta of ["/costos/videos", "/videos"]) expect(await s.pedir(ruta, pedido)).toMatchObject({ status: 400, cuerpo: { error: expect.stringContaining("PAGO_KEY") } });
    expect(s.pedidos).toEqual([]);
  });

  it("solo con el de por defecto no hay dinero, y un video sin motor guardado sigue funcionando", async () => {
    const s = await abrir();
    const { id, estimado } = await s.crear({}, "");
    expect(estimado.costo.motores).toMatchObject([{ motor: "base", usd: null }]);
    expect((await s.listo(id)).motor).toEqual({ id: "base", nombre: "BASE" });
    s.ctx.db.prepare("UPDATE videos SET pedido = json_remove(pedido, '$.motor') WHERE id = ?").run(id);
    expect((await s.terminar(id)).motor).toBeUndefined();
    s.pedidos.length = 0;
    expect((await s.pedir(`/videos/${id}/escenas/1/rehacer`, { que: "clip" })).status).toBe(200);
    await s.listo(id);
    expect(s.tipos("base")).toEqual(["video"]);
  });
});

describe("precios documentados", () => {
  const pedido = { brief, carrito: [{ tematica: "mecanismo-3d", clips: 3, cantidad: 2 }] };
  // Tres frases de 9 palabras: 3,75 s cada una, que se piden como clips de 4 s.
  it.each([
    ["fal", { FAL_KEY: "no-se-usa" }, 0.08, costoDe(MODELOS.find((m) => m.id === "happywan")! as any, { kind: "video", prompt: "x", aspect: "9:16", seconds: 10, audio: false }) / 10],
    ["fal", { FAL_KEY: "no-se-usa", FAL_MODEL_VIDEO: "pixverse-v7", FAL_MODEL_IMAGE: "seedream-4.5" }, 0.04, 0.07104],
    ["replicate", { REPLICATE_API_TOKEN: "no-se-usa" }, 0.067, 0.07112],
  ] as [string, Record<string, string>, number, number][])("%s %o", async (motor, claves, imagen, segundo) => {
    const s = await abrir(claves);
    const { costo } = (await s.pedir("/costos/videos", { ...pedido, motor })).cuerpo as EstimacionPedido;
    const { usd, pedidos } = de(costo.motores, motor)!;
    expect(pedidos).toEqual({ minimo: 12, maximo: 24 });
    expect(usd!.minimo).toBeCloseTo(2 * 3 * (imagen + 4 * segundo), 3);
    expect(usd!.maximo).toBeCloseTo(2 * 3 * (3 * imagen + 4 * segundo), 3);
  });
});

describe("la V2", () => {
  const guion = Guion.parse({
    titulo: "Desayuno", angulo: "",
    escenas: ["¿Otra mañana sin desayunar?", "El tiempo nunca te alcanza para cocinar algo bueno antes de salir.", "Con Licuamás mezclas en segundos."].map((voz, i) => ({
      numero: i + 1, objetivo: "producto", tipo: "narrador", hablante: "Ana", voz, queSeVe: `Escena ${i + 1}`,
    })),
    cierre: { titular: "Licuamás", llamado: "Compra", voz: "Pide la tuya hoy." }, copy: { titulo: "t", textoPrincipal: "x" },
  });
  async function proyecto(s: Awaited<ReturnType<typeof abrir>>, formato: string) {
    const { proyectos } = s.ctx.services;
    const { status, cuerpo } = await s.pedir("/proyectos", { formato, brief: { ...brief, fotosProducto: [] }, motor: "pago" });
    expect([status, cuerpo.motor]).toEqual([201, { id: "pago", nombre: "PAGO" }]);
    const id = cuerpo.id as string;
    const aprobar = (paso: string) => proyectos.aprobar(id, paso, { version: proyectos.ver(id).pasos.find((x) => x.id === paso)!.version, aceptarAvisos: true });
    const idea = (x: string) => ({ id: x, texto: "Algo", supuestos: [] });
    await aprobar("datos");
    proyectos.guardar(id, "estrategia", () => ({ dolores: [idea("d")], deseos: [idea("e")], objeciones: [idea("o")], mecanismo: { problema: idea("p"), solucion: idea("s") }, supuestos: [], escrito: [] }));
    await aprobar("estrategia");
    proyectos.guardar(id, "angulos", () => ({ propuestos: [{ id: "g1", nombre: "g1", motivacion: "", gancho: "Hola", situacion: "", escrito: [] }], elegidos: ["g1"] }));
    await aprobar("angulos");
    proyectos.guardar(id, "guiones", (_, version) => ({ guiones: [{ id: "g1", version, guion, avisos: [], escrito: [], huella: "" }] }));
    await aprobar("guiones");
    const estimar = async () => (await s.pedir(`/proyectos/${id}/produccion/estimacion`)).cuerpo as EstimacionProyecto;
    const producir = async () => { expect((await s.pedir(`/proyectos/${id}/pasos/produccion/ejecutar`, {})).cuerpo.error).toBeUndefined(); await s.ctx.queue.idle(id, 40_000); };
    return { id, aprobar, estimar, producir };
  }

  it("animados: el motor del proyecto hace todos sus clips, también al rehacer, y se paga lo estimado", async () => {
    const s = await abrir();
    const p = await proyecto(s, "animados");
    const e = await p.estimar();
    await p.producir();
    const u = await s.uso(p.id);
    cabe(u, e.costo);
    const { pedidos, usd } = de(e.costo.motores, "pago")!;
    expect(total(u, "pago")).toBe(pedidos.minimo);
    expect(e.costo.motores.reduce((n, m) => n + m.pedidos.minimo, 0)).toBe(e.minimo);
    expect(e.costo.motores.reduce((n, m) => n + m.pedidos.maximo, 0)).toBe(e.maximo);
    expect(de(u.motores, "pago")!.usd).toBeCloseTo(usd!.minimo);
    s.pedidos.length = 0;
    expect((await s.pedir(`/proyectos/${p.id}/produccion/g1/escenas/2/rehacer`, { que: "imagen" })).status).toBe(202);
    await s.ctx.queue.idle(p.id, 40_000);
    expect([s.tipos("pago"), s.tipos("base")]).toEqual([["image", "video"], ["text"]]);
    const antes = await s.uso(p.id);
    await s.ctx.services.proyectos.borrar(p.id);
    expect(await s.uso(p.id)).toEqual(antes);
  });

  it("con personas: el precio usa lo que dura cada clip, antes de elegir a nadie", async () => {
    const s = await abrir();
    const p = await proyecto(s, "ugc-sin-producto");
    const e = await p.estimar();
    const persona = (await s.pedir(`/proyectos/${p.id}/personas`, { descripcion: "Mujer de 35 años", nombre: "Rosa" })).cuerpo;
    const avatarId = persona.pasos.find((x: any) => x.id === "avatar").datos.personas[0].avatarId as string, grupo = `avatar-${avatarId}`;
    await s.ctx.queue.idle(grupo, 20_000);
    s.ctx.services.avatares.elegir(avatarId, s.ctx.services.avatares.obtener(avatarId).recomendada!);
    await s.ctx.queue.idle(grupo, 20_000);
    expect(de((await s.uso(grupo)).motores, "pago")!.pedidos.image).toBeGreaterThan(4);
    await p.aprobar("avatar");
    await p.producir();
    const u = await s.uso(p.id);
    cabe(u, e.costo);
    expect(de(u.motores, "pago")!.usd).toBeCloseTo(de(e.costo.motores, "pago")!.usd!.minimo);
  });

  it("dibujados: ni un pedido de pago", async () => {
    const s = await abrir();
    const { costo } = await (await proyecto(s, "explicado")).estimar();
    expect(costo.motores.map((m) => m.motor)).toEqual(["base"]);
  });
});

it("una persona cuyas imágenes agotan el tiempo las recoge al reintentar, sin pagar otras", async () => {
  const s = await abrir({ ENGINE_TIMEOUT_MS: "60" });
  const pago = s.ctx.engines.list().find((m) => m.id === "pago")!;
  // No se deja anular: si la imagen simulada tardara en crearse, se cortaría de verdad y pedir otra sería lo correcto.
  pago.cancel = async () => {};
  const enviados = new Map<string, PedidoMotor>();
  s.control.responder = (p, m, x) => (m === "pago" ? (enviados.set(x, p), { status: "running" }) : null);
  const { avatares } = s.ctx.services;
  const { id } = await avatares.crear({ descripcion: "Mujer de 35 años", motor: "pago" });
  const grupo = `avatar-${id}`;
  await s.ctx.queue.idle(grupo, 20_000);
  expect(avatares.obtener(id).estado).toBe("fallido");
  s.control.responder = () => null;
  expect(enviados.size).toBe(4);
  for (const [x, p] of enviados) await expect.poll(async () => (await pago.poll(x, p)).status, { timeout: 20_000 }).toBe("done");
  for (const t of s.ctx.queue.group(grupo)) s.ctx.queue.retry(t.id);
  await s.ctx.queue.idle(grupo, 20_000);
  expect(avatares.obtener(id).rondas.flatMap((r) => r.opciones).length).toBeGreaterThan(0);
  expect(de((await s.uso(grupo)).motores, "pago")).toMatchObject({ pedidos: { image: 4 }, usd: 0.4 });
});

it("lo que dura un clip sale de la voz ya grabada", async () => {
  const s = await abrir();
  const { id } = await s.crear();
  await s.listo(id);
  const { costos } = s.ctx.services;
  for (const t of s.ctx.queue.group(id).filter((x) => x.type === "escena.clip")) {
    const { pedido } = costos.prever([t])[0]!;
    const hecho = s.pedidos.find(({ p }) => p.kind === "video" && p.prompt === pedido.prompt)!.p;
    expect(pedido).toMatchObject({ kind: "video", seconds: (hecho as typeof hecho & { seconds: number }).seconds });
    expect((t.payload as CargaClip).escena.vozJobId).toBeTruthy();
  }
});

describe("antes de gastar", () => {
  const animados = { formato: "animados", brief: { ...brief, fotosProducto: [] }, motor: "pago" };
  const video = (tematica: string, motor = "pago") => ({ brief, carrito: [{ tematica, clips: 3 }], motor });
  const vacio = (s: Awaited<ReturnType<typeof abrir>>) => {
    expect(s.pedidos).toEqual([]);
    expect(s.ctx.db.prepare("SELECT (SELECT COUNT(*) FROM videos) + (SELECT COUNT(*) FROM proyectos) + (SELECT COUNT(*) FROM trabajos) AS n").get()).toEqual({ n: 0 });
  };

  it("un proyecto con un motor que no está listo no se crea, y dice qué le falta", async () => {
    const s = await abrir();
    s.control.clave = false;
    for (const formato of ["animados", "explicado"])
      expect(await s.pedir("/proyectos", { ...animados, formato })).toMatchObject({ status: 400, cuerpo: { error: expect.stringMatching(/PAGO no está listo: falta configurar PAGO_KEY/) } });
    vacio(s);
  });

  it("el simulado no completa a uno de pago: se avisa de lo que falta", async () => {
    const s = await abrir({ MOTOR: "mock" });
    for (const [ruta, cuerpo] of [["/costos/videos", video("crochet")], ["/videos", video("crochet")], ["/proyectos", animados]] as const)
      expect(await s.pedir(ruta, cuerpo)).toMatchObject({ status: 400, cuerpo: { error: expect.stringMatching(/PAGO no genera texto y Grok Bot, que lo haría, no está listo: falta/) } });
    vacio(s);
    expect((await s.pedir("/costos/videos", { ...video("crochet"), motor: undefined })).status).toBe(200);
  });

  it.each<[string, () => number | null, RegExp]>([
    ["sin precio conocido", () => null, /No se sabe cuánto cobra PAGO por cada/],
    ["que no se admite", () => { throw new ErrorDefinitivo("PAGO: unsupported: no hace esto."); }, /^PAGO: no hace esto\.$/],
  ])("un pedido %s se rechaza al estimar, al crear y al rehacer", async (_n, precio, motivo) => {
    const s = await abrir();
    const { id } = await s.crear();
    await s.listo(id);
    const p = s.ctx.engines.list().find((m) => m.id === "pago")!, { costo } = p;
    const contar = () => s.ctx.db.prepare("SELECT (SELECT COUNT(*) FROM videos) + (SELECT COUNT(*) FROM proyectos) + (SELECT COUNT(*) FROM trabajos) AS n").get();
    const antes = contar();
    s.pedidos.length = 0;
    p.costo = precio;
    for (const [ruta, cuerpo] of [["/costos/videos", video("crochet")], ["/videos", video("crochet")], ["/proyectos", animados], ["/avatares", { descripcion: "Mujer de 35 años", motor: "pago" }]] as const)
      expect([ruta, await s.pedir(ruta, cuerpo)]).toMatchObject([ruta, { status: 400, cuerpo: { error: expect.stringMatching(motivo) } }]);
    for (const q of ["", "?estimar=1"]) expect(await s.pedir(`/videos/${id}/escenas/1/rehacer${q}`, { que: "imagen" })).toMatchObject({ status: 409, cuerpo: { error: expect.stringMatching(motivo) } });
    expect([contar(), s.pedidos]).toEqual([antes, []]);
    p.costo = costo;
    expect((await s.pedir(`/videos/${id}`)).cuerpo.estado).toBe("completado");
  });

  it("Replicate: un modelo sin sonido no acepta personas que hablan", async () => {
    const mudo = { REPLICATE_API_TOKEN: "no-se-usa", REPLICATE_MODEL_VIDEO: "minimax/h3-lite" };
    const s = await abrir(mudo);
    const con = (ruta: string, cuerpo: object) => s.pedir(ruta, { ...cuerpo, motor: "replicate" });
    expect((await con("/costos/videos", video("crochet"))).status).toBe(200);
    for (const [ruta, cuerpo] of [["/costos/videos", video("entrevista-callejera")], ["/videos", video("entrevista-callejera")], ["/proyectos", { ...animados, formato: "ugc-sin-producto" }]] as const)
      expect(await con(ruta, cuerpo)).toMatchObject({ status: 400, cuerpo: { error: expect.stringMatching(/minimax\/h3-lite no genera sonido/) } });
    vacio(s);
  });
});

it.each([
  { clips: 3 }, { clips: 6 },
  { clips: 4, guionPropio: "Hoy amanece y no hay desayuno listo.\n\nCorres sin parar.\n\nLicuamás llega y todo cambia en un momento.\n\nPídela ya." },
])("canción %o: los clips estimados cubren la entrada y la salida, como los que se piden", async (item) => {
  const s = await abrir({ REVISION_MAX_INTENTOS: "0" });
  const { id, estimado } = await s.crear({ tematica: "musical", ...item });
  await s.listo(id);
  const { minimo, maximo } = de(estimado.costo.motores, "pago")!.usd!;
  const clips = s.pedidos.flatMap(({ p }) => (p.kind === "video" ? [p.seconds] : []));
  const hecho = clips.length * POR_IMAGEN + clips.reduce((a, b) => a + b, 0) * POR_SEGUNDO;
  expect(de((await s.uso(id)).motores, "pago")!.usd).toBeCloseTo(hecho);
  expect(hecho).toBeGreaterThanOrEqual(minimo - 1e-9);
  // Entre lo mínimo y lo máximo solo hay un segundo arriba o abajo por clip.
  expect(hecho).toBeLessThanOrEqual(maximo + 1e-9);
  expect(maximo - minimo).toBeLessThanOrEqual(clips.length * 2 * POR_SEGUNDO + 1e-9);
});

it("una caída en el último intento conserva el pedido: reintentar lo recoge sin pagar otro", async () => {
  const dir = carpeta(), s = await abrir({}, dir);
  const parado = (x: typeof s, si: boolean) => { x.control.responder = (p, m) => (si && m === "pago" && p.kind === "video" ? { status: "running" } : null); };
  parado(s, true);
  const { id } = await s.crear();
  await expect.poll(() => s.ctx.queue.group(id).filter((t) => t.type === "escena.clip" && t.state).length, { timeout: 30_000 }).toBe(3);
  await s.cerrar();
  const db = new DatabaseSync(join(dir, "studio.db"));
  db.exec("UPDATE trabajos SET status = 'corriendo', attempts = max_attempts WHERE type = 'escena.clip'");
  const ids = db.prepare("SELECT state FROM trabajos WHERE type = 'escena.clip' ORDER BY seq").all().map((f) => JSON.parse(f.state as string).externalId);
  db.close();

  const b = await abrir({}, dir);
  expect((await b.terminar(id)).estado).toBe("fallido");
  expect(b.ctx.queue.group(id).filter((t) => t.type === "escena.clip").map((t) => (t.state as { externalId: string }).externalId)).toEqual(ids);
  // Lo ya enviado se recoge: puede no hacer falta ningún pedido.
  const { costo } = (await b.pedir(`/videos/${id}/reintentar?estimar=1`, {})).cuerpo as Estimacion;
  expect(de(costo.motores, "pago")!.pedidos).toEqual({ minimo: 0, maximo: 3 });
  const vistos: string[] = [];
  b.control.responder = (p, m, x) => {
    if (m !== "pago" || p.kind !== "video") return null;
    vistos.push(x);
    return ids.includes(x) ? { status: "failed", error: "se cayó", retryable: false } : null;
  };
  await b.pedir(`/videos/${id}/reintentar`, {});
  await b.terminar(id);
  expect(new Set(vistos)).toEqual(new Set(ids));
  expect(b.tipos("pago")).toEqual([]);
});

it("tras cancelar, el primer «Continuar» pide otra vez lo que quedó anulado", async () => {
  const s = await abrir();
  const anulados = new Set<string>();
  const pago = s.ctx.engines.list().find((m) => m.id === "pago")!;
  pago.cancel = async (x) => { anulados.add(x); };
  let parar = true;
  s.control.responder = (p, m, x) => {
    if (m !== "pago" || p.kind !== "video") return null;
    return anulados.has(x) ? { status: "failed", error: "cancelado", retryable: false, anulado: true } : parar ? { status: "running" } : null;
  };
  const { id } = await s.crear();
  await expect.poll(() => s.ctx.queue.group(id).filter((t) => t.type === "escena.clip" && t.state).length, { timeout: 30_000 }).toBe(3);
  await s.pedir(`/videos/${id}/cancelar`, {});
  await s.ctx.queue.idle(id, 20_000);
  expect(anulados.size).toBe(3);
  parar = false;
  await s.pedir(`/videos/${id}/reintentar`, {});
  await s.listo(id);
  expect(de((await s.uso(id)).motores, "pago")!.pedidos.video).toBe(6);
});

describe("lo creado antes de guardar el motor", () => {
  /** Un video y un proyecto hechos con el simulado, sin motor guardado, abiertos otra vez con otro por defecto. */
  async function reabrir(MOTOR: string, sql: string) {
    const dir = carpeta(), a = await appDePrueba({ ...env, MOTOR: "mock" }, dir);
    a.start();
    const { videos: [{ id }] } = await (await a.json("/api/videos", { brief, carrito: [{ tematica: "crochet", clips: 3 }] })).json() as any;
    await a.ctx.queue.idle(id, 40_000);
    const { id: proyecto } = await (await a.json("/api/proyectos", { formato: "explicado", brief: { ...brief, fotosProducto: [] } })).json() as any;
    await a.cerrar();
    const db = new DatabaseSync(join(dir, "studio.db"));
    db.exec(`UPDATE videos SET pedido = json_remove(pedido, '$.motor'); UPDATE proyectos SET motor = NULL; ${sql}`);
    db.close();
    const s = await appDePrueba({ ...env, MOTOR, FAL_KEY: "no-se-usa" }, dir);
    s.start();
    const leer = async (ruta: string) => (await (await s.app.request(`/api${ruta}`)).json()) as any;
    return { s, id, motores: [(await leer(`/videos/${id}`)).motor, (await leer(`/proyectos/${proyecto}`)).motor], leer };
  }
  const GROK = { id: "grokbot", nombre: "Grok Bot" };

  it.each([
    ["sus gastos", "UPDATE trabajos SET payload = json_remove(payload, '$.motor')"],
    ["sus trabajos", "DELETE FROM usos_motor"],
    ["sus archivos", "DELETE FROM usos_motor; UPDATE trabajos SET payload = json_remove(payload, '$.motor')"],
  ])("sigue con el que lo hizo, conocido por %s, y no pasa al de pago por defecto", async (_n, sql) => {
    const { s, id, motores, leer } = await reabrir("fal", sql);
    expect(motores).toEqual([{ id: "mock", nombre: "Simulado", deducido: true }, GROK]);
    const { costo } = await (await s.json(`/api/videos/${id}/escenas/1/rehacer?estimar=1`, { que: "imagen" })).json() as Estimacion;
    expect(costo.motores.map((m) => [m.motor, m.usd])).toEqual([["mock", null]]);
    expect((await s.json(`/api/videos/${id}/escenas/1/rehacer`, { que: "imagen" })).status).toBe(200);
    await s.ctx.queue.idle(id, 40_000);
    expect(await leer(`/videos/${id}`)).toMatchObject({ estado: "completado", motor: { id: "mock" } });
    expect((await leer(`/usos/${id}`)).motores.map((m: any) => m.motor)).toEqual(["mock"]);
  });

  it("si no se sabe con cuál se hizo, sigue con Grok Bot", async () => {
    expect((await reabrir("fal", "DELETE FROM usos_motor; DELETE FROM trabajos")).motores).toEqual([{ ...GROK, deducido: true }, GROK]);
  });

  it("uno hecho con un motor de pago lo conserva aunque el de por defecto sea otro", async () => {
    expect((await reabrir("mock", "UPDATE usos_motor SET motor = 'fal' WHERE tipo IN ('image', 'video')")).motores)
      .toEqual([{ id: "fal", nombre: "fal.ai", deducido: true }, undefined]);
  });
});

it("reintentar dice antes lo que va a pedir, también si aún no había guion", async () => {
  const s = await abrir();
  s.control.responder = (p, m) => (m === "base" && p.kind === "text" ? { status: "failed", error: "roto", retryable: false } : null);
  const { id, estimado } = await s.crear();
  expect((await s.terminar(id)).estado).toBe("fallido");
  const estimar = async () => ((await s.pedir(`/videos/${id}/reintentar?estimar=1`, {})).cuerpo as Estimacion).costo;
  const gasto = await s.uso(id);
  const pagoDe = (c: Costo) => de(c.motores, "pago");
  expect(pagoDe(await estimar())).toEqual(pagoDe(estimado.costo));
  expect([(await s.pedir(`/videos/${id}`)).cuerpo.estado, await s.uso(id)]).toEqual(["fallido", gasto]);

  // Con guion: solo lo que falta. Las tres imágenes ya están.
  s.control.responder = (p, m) => (m === "pago" && p.kind === "video" ? { status: "failed", error: "roto", retryable: false } : null);
  await s.pedir(`/videos/${id}/reintentar`, {});
  expect((await s.terminar(id)).estado).toBe("fallido");
  const costo = await estimar();
  s.control.responder = () => null;
  s.pedidos.length = 0;
  await s.pedir(`/videos/${id}/reintentar`, {});
  await s.listo(id);
  expect(s.tipos("base")).toEqual([]);
  expect(s.tipos("pago")).toEqual(["video"]);
  expect(s.pedidos.length).toBeLessThanOrEqual(pagoDe(costo)!.pedidos.maximo);
  expect(s.pedidos.length).toBeGreaterThanOrEqual(pagoDe(costo)!.pedidos.minimo);
});
