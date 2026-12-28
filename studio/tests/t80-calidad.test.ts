import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import type { Cotizacion } from "../src/server/costs/tipos.ts";
import { MODELOS as DE_FAL, costoDe as costoFal } from "../src/server/engines/fal/modelos.ts";
import { MODELOS, type ModeloVideo } from "../src/server/engines/runware/modelos.ts";
import { costoDe, crearTarea } from "../src/server/engines/runware/tarea.ts";
import { lienzoDe } from "../src/server/montage/lienzo.ts";
import type { CargaClip } from "../src/server/scenes/tipos.ts";
import { sinGuion } from "../src/server/costs/prever.ts";
import type { EstimacionPedido, VistaVideo } from "../src/server/v1/tipos.ts";
import { grupoDe } from "../src/server/v2/avatar/servicio.ts";
import type { Aspecto, Motor, PedidoMotor, PedidoVideo } from "../src/shared/engine.ts";
import { Calidad, CALIDADES, Guion } from "../src/shared/schemas.ts";
import esquemas from "./fixtures/runware-esquemas.json" with { type: "json" };
import { appDePrueba } from "./helpers.ts";
import { incumple } from "./json-schema.ts";
import { consejos } from "../src/web/engines/Calidad.tsx";

const brief = { marca: "Licuamás", queVende: "Licuadora portátil", publico: "Personas apuradas", dolor: "Salen sin desayunar", oferta: "Envío gratis", pais: "PE" as const };
const clip = (p: Partial<PedidoVideo> = {}): PedidoVideo => ({ kind: "video", prompt: "Un vaso", aspect: "9:16", seconds: 5, audio: false, ...p });
const videos = MODELOS.filter((m): m is ModeloVideo => m.kind === "video");

describe("Runware: cada calidad pide su resolución y cobra lo publicado", () => {
  // Por segundo, leído en la página de cada modelo: docs/runware.md
  const PRECIO: Record<string, Partial<Record<Calidad, [usd: number, resolucion: string]>>> = {
    "seedance-1-pro-fast": { "480p": [0.00972, "480p"], "720p": [0.02184, "720p"], "1080p": [0.04896, "1080p"] },
    "pixverse-v7": { "480p": [0.035, "480p"], "720p": [0.07, "720p"], "1080p": [0.14, "1080p"], "2k": [0.26, "2K"] },
    "h3-lite": { "480p": [0.025, "480p"], "720p": [0.04, "768p"] },
    "seedance-2.0-mini": { "480p": [0.03798, "480p"], "720p": [0.08168, "720p"] },
    happywan: { "480p": [0.05, "480p"], "720p": [0.1, "720p"], "1080p": [0.2, "1080p"] },
  };
  const cuadro = { role: "first_frame" as const, familia: "image" as const, url: "https://ejemplo.test/1.png" };
  it.each(videos.map((m) => [m.id, m] as const))("%s", (id, m) => {
    for (const calidad of CALIDADES) {
      const espera = PRECIO[id]![calidad], pedido = clip({ calidad });
      if (!espera) { expect(() => costoDe(m, pedido)).toThrow(`no hace videos en ${calidad}`); continue; }
      expect(costoDe(m, pedido)).toBeCloseTo(espera[0] * 5, 6);
      const tarea = (p: PedidoVideo, conCuadro: boolean) => ({ taskUUID: "7f3a2b1c-0000-4000-8000-000000000000", ...crearTarea(m, p, conCuadro ? [cuadro] : []) }) as Record<string, unknown>;
      for (const aspect of ["9:16", "16:9", "1:1", "4:5"] as Aspecto[]) for (const con of [true, false]) {
        const t = tarea(clip({ calidad, aspect }), con);
        expect(incumple((esquemas as Record<string, any>)[m.air], t)).toEqual([]);
        if (con) expect(t.resolution).toBe(espera[1]); else expect([t.resolution, typeof t.width]).toEqual([undefined, "number"]);
      }
    }
    const { calidad: _c, ...sin } = clip({ calidad: "720p" });
    expect(crearTarea(m, sin, [cuadro])).toEqual(crearTarea(m, clip({ calidad: "720p" }), [cuadro]));
  });
});

it("fal.ai: la resolución y el precio siguen a la calidad", () => {
  const m = DE_FAL.find((x) => x.id === "pixverse-v7")!, ahora = Date.parse("2027-06-01");
  expect(CALIDADES.map((calidad) => costoFal(m, clip({ calidad }), ahora))).toEqual([0.1776, 0.3552, 0.7104, 1.332]);
  if (m.kind !== "video") throw new Error("es de video");
  const pedir = (calidad?: Calidad) => m.preparar({ pedido: clip({ ...(calidad && { calidad }) }), prompt: "x", segundos: 5, referencias: [] }).entrada.resolution;
  expect([pedir("2k"), pedir()]).toEqual(["2k", "720p"]);
});

it("los pedidos viejos con «normal» o «economica» son los de siempre", () => {
  expect(["normal", "economica", "720p", "2k"].map((c) => Calidad.parse(c))).toEqual(["720p", "720p", "720p", "2k"]);
});

it("el video terminado sale a la medida de su calidad", () => {
  const ctx = (env: Record<string, string>) => ({ config: { env } }) as never;
  expect(CALIDADES.map((c) => { const { ancho, alto } = lienzoDe(ctx({}), c); return `${ancho}x${alto}`; })).toEqual(["1080x1920", "1080x1920", "1080x1920", "1440x2560"]);
  expect(lienzoDe(ctx({ VIDEO_SALIDA: "180x320" }), "2k")).toEqual({ ancho: 180, alto: 320 });
});

const suma = ({ costo: { motores } }: Pick<Cotizacion, "costo">, k: "minimo" | "maximo") => motores.reduce((n, m) => n + (m.usd?.[k] ?? 0), 0);

describe("precio antes de pagar", () => {
  // Con una clave de mentira solo se calcula: estimar no llama a nadie.
  const abrir = async () => {
    const s = await appDePrueba({ MOTOR: "modelos", RUNWARE_API_KEY: "clave-de-prueba", REVISAR_CLIPS: "1" });
    const cotizar = async (item: object, extra: object = {}, ruta = "videos") => {
      const r = await s.json(`/api/costos/${ruta}`, { brief, carrito: [{ tematica: "entrevista-callejera", clips: 3, ...item }], ...extra });
      expect(r.status).toBe(200);
      return await r.json() as EstimacionPedido;
    };
    return { ...s, cotizar };
  };

  it("el rango cubre lo que costó de verdad un video de 3 escenas con personas que hablan", async () => {
    const { cotizar } = await abrir();
    // Saldo de Runware antes y después del mismo pedido, el 2026-12-26.
    const real = 41.73354 - 40.64803, e = await cotizar({});
    expect(suma(e, "minimo")).toBeLessThanOrEqual(real);
    expect(suma(e, "minimo")).toBeGreaterThan(real * 0.9);
    // Todas las correcciones, con los clips más largos y cada texto al precio de un guion.
    expect(suma(e, "maximo")).toBeGreaterThanOrEqual(14 * 0.0495 + 9 * 0.06895 + 3 * 5 * 0.07);
  });

  it("con el guion ya escrito por la persona no se suponen frases más cortas", () => {
    const hablado = { pedido: clip({ audio: true, speech: { text: "Hola", language: "es" } }), minimo: 1, maximo: 1 };
    expect(sinGuion([hablado]).map((p) => [(p.pedido as PedidoVideo).seconds, p.minimo, p.maximo])).toEqual([[3, 1, 0], [5, 0, 1]]);
    expect(sinGuion([{ ...hablado, pedido: clip() }])).toHaveLength(1);
  });

  it("dice cuánto sería cada calidad y cambia con la duración y la cantidad", async () => {
    const { cotizar } = await abrir();
    const e = await cotizar({}), usd = (c: Calidad, x: EstimacionPedido = e) => x.calidades.find((y) => y.id === c)!.usd!;
    expect(e.calidad).toBe("720p");
    expect(e.calidades.map((c) => c.id)).toEqual([...CALIDADES]);
    expect(usd("720p").maximo).toBeCloseTo(suma(e, "maximo"), 3);
    // 3 clips de 5 s como mucho y de 3 s como poco.
    expect(usd("1080p").maximo - usd("720p").maximo).toBeCloseTo(15 * 0.07, 3);
    expect(usd("2k").minimo - usd("720p").minimo).toBeCloseTo(9 * 0.19, 3);
    const alta = await cotizar({}, { calidad: "1080p" });
    expect(suma(alta, "maximo")).toBeCloseTo(usd("1080p").maximo, 3);
    expect(usd("720p", await cotizar({ clips: 6 })).maximo).toBeGreaterThan(usd("720p").maximo * 1.7);
    expect(usd("1080p", await cotizar({ cantidad: 2 })).maximo).toBeCloseTo(2 * usd("1080p").maximo, 3);
    // El desglose nombra modelos y suma lo mismo.
    expect(e.desglose.find((f) => f.tipo === "video")).toMatchObject({ modelo: "PixVerse V7", proveedor: "Runware" });
    expect(e.desglose.reduce((n, f) => n + (f.usd?.maximo ?? 0), 0)).toBeCloseTo(suma(e, "maximo"), 3);
  });

  it("si algún estilo del pedido no llega, esa calidad no se ofrece, se dice por qué y no se puede crear", async () => {
    const s = await abrir();
    const carrito = [{ tematica: "entrevista-callejera", clips: 3 }, { tematica: "mecanismo-3d", clips: 3 }];
    const e = await s.cotizar({}, { carrito, calidad: "2k" });
    const dosK = e.calidades.find((c) => c.id === "2k")!;
    expect(dosK).toEqual({ id: "2k", usd: null, motivo: expect.stringContaining("Los clips sin voz llegan hasta 1080p") });
    // Quien no puede ver los modelos también lee el motivo.
    expect(dosK.motivo).not.toMatch(/seedance|pixverse|runware/i);
    expect(e.calidad).toBe("720p");
    const r = await s.json("/api/videos", { brief, carrito, calidad: "2k" });
    expect([r.status, ((await r.json()) as any).error]).toEqual([400, dosK.motivo]);
    expect(s.ctx.db.prepare("SELECT COUNT(*) AS n FROM videos").get()).toEqual({ n: 0 });
    expect(e.calidades.filter((c) => !c.motivo).map((c) => c.id)).toEqual(["480p", "720p", "1080p"]);
  });

  it("«Paso a paso»: el precio de un video sin crear el proyecto", async () => {
    const { cotizar, ctx } = await abrir();
    const datos = { formato: "producto-solo", brief: { marca: "-", queVende: "-", fotosProducto: [] } };
    const e = await cotizar({}, datos, "proyectos");
    expect(e.calidades.find((c) => c.id === "2k")!.motivo).toContain("1080p");
    expect(e.calidades[2]!.usd!.maximo).toBeGreaterThan(e.calidades[1]!.usd!.maximo);
    expect((await cotizar({}, { ...datos, duracion: 30 }, "proyectos")).calidades[1]!.usd!.maximo).toBeGreaterThan((await cotizar({}, { ...datos, duracion: 20 }, "proyectos")).calidades[1]!.usd!.maximo);
    // Lo que se dibuja con código no tiene clips.
    expect((await cotizar({}, { ...datos, formato: "explicado", calidad: "1080p" }, "proyectos")).calidades).toEqual([]);
    expect(ctx.db.prepare("SELECT COUNT(*) AS n FROM proyectos").get()).toEqual({ n: 0 });
  });

  it("un motor que no dice sus calidades solo ofrece la de siempre", async () => {
    const { cotizar, ctx } = await abrir();
    const { calidades: _c, ...mock } = ctx.engines.list().find((m) => m.id === "mock")!;
    ctx.engines.register({ ...mock, id: "simple" });
    const { calidades } = await cotizar({}, { motor: "simple" });
    expect(calidades.filter((c) => !c.motivo).map((c) => c.id)).toEqual(["720p"]);
    expect(calidades[0]!.motivo).toContain("solo salen en 720p");
  }, 20_000);

  it("la recomendación sale de los precios de ese pedido", () => {
    const de = (id: Calidad, minimo: number, maximo: number) => ({ id, usd: { minimo, maximo } });
    const c = [de("480p", 0.6, 0.8), de("720p", 1, 2), de("1080p", 1.7, 3.4), { id: "2k" as const, usd: null, motivo: "x" }];
    expect(consejos(c, "720p")).toEqual(["Para probar ideas, 480p: de US$ 0.40 a 1.20 menos.", "Para anuncios pagados, 1080p: de US$ 0.70 a 1.40 más."]);
    expect(consejos(c, "1080p")).toHaveLength(1);
    expect(consejos(c.map((x) => ({ ...x, usd: null })), "720p")).toEqual([]);
  });
});

/** Motor simulado que anota lo que se le pide. `hasta` limita las calidades de los clips sin voz. */
async function conEspia(env: Record<string, string> = {}, mudos: readonly Calidad[] = CALIDADES) {
  const s = await appDePrueba({ ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", MOTOR: "espia", VIDEO_SALIDA: "180x320", ...env });
  const mock = s.ctx.engines.list().find((m) => m.id === "mock")!, pedidos: PedidoMotor[] = [];
  s.ctx.engines.register({
    ...mock, id: "espia", nombre: "Espía", calidades: (p) => (p.audio ? CALIDADES : mudos),
    async start(p, signal) { pedidos.push(p); return mock.start(p, signal); },
  } satisfies Motor);
  s.start();
  const clips = () => pedidos.filter((p): p is PedidoVideo => p.kind === "video");
  const ver = async (id: string) => { await s.ctx.queue.idle(id, 100_000); return (await (await s.app.request(`/api/videos/${id}`)).json()) as VistaVideo; };
  const crear = async (item: object, calidad?: string) => {
    const r = await s.json("/api/videos", { brief, carrito: [{ clips: 3, ...item }], ...(calidad && { calidad }) });
    const cuerpo = (await r.json()) as any;
    expect(cuerpo.error).toBeUndefined();
    return cuerpo.videos[0].id as string;
  };
  return { ...s, pedidos, clips, ver, crear };
}

describe("al crear y rehacer", () => {
  it("los clips salen en la calidad elegida, también al rehacer y al cambiar una escena", async () => {
    const s = await conEspia();
    const id = await s.crear({ tematica: "mecanismo-3d" }, "1080p");
    expect(await s.ver(id)).toMatchObject({ estado: "completado", pedido: { calidad: "1080p" } });
    expect(s.clips().map((p) => p.calidad)).toEqual(["1080p", "1080p", "1080p"]);
    expect(s.pedidos.filter((p) => p.kind !== "video").some((p) => "calidad" in p)).toBe(false);
    for (const que of ["clip", "imagen"]) {
      expect((await s.json(`/api/videos/${id}/escenas/2/rehacer`, { que })).status).toBe(200);
      expect((await s.ver(id)).estado).toBe("completado");
    }
    await s.json(`/api/videos/${id}/escenas/1`, { queSeVe: "Un vaso azul sobre la mesa" }, "PATCH");
    expect(await s.ver(id)).toMatchObject({ estado: "completado", pedido: { calidad: "1080p" } });
    expect(s.clips()).toHaveLength(6);
    expect(new Set(s.clips().map((p) => p.calidad))).toEqual(new Set(["1080p"]));
  }, 60_000);

  it("sin elegir nada se pide y se guarda lo mismo que antes", async () => {
    const s = await conEspia();
    const id = await s.crear({ tematica: "mecanismo-3d" }, "economica");
    expect((await s.ver(id)).pedido).not.toHaveProperty("calidad");
    expect(s.clips().some((p) => "calidad" in p)).toBe(false);
    expect(s.ctx.queue.group(id).some((t) => JSON.stringify(t.payload).includes("calidad"))).toBe(false);
  }, 60_000);

  it("si la tabla de modelos cambió y ya no llega, el clip sale en la más parecida y lo avisa", async () => {
    const admitidas: Calidad[] = [...CALIDADES], s = await conEspia({}, admitidas);
    const id = await s.crear({ tematica: "mecanismo-3d" }, "2k");
    expect((await s.ver(id)).avisos.join()).not.toContain("salió en");
    admitidas.splice(3);
    await s.json(`/api/videos/${id}/escenas/2/rehacer`, { que: "clip" });
    const v = await s.ver(id);
    expect(v.estado).toBe("completado");
    expect(s.clips().at(-1)!.calidad).toBe("1080p");
    expect(v.avisos).toContainEqual(expect.stringContaining("Escena 2: este clip salió en 1080p y no en 2K"));
  }, 60_000);

  it("en 2K el archivo mide 1440 x 2560, con sus subtítulos y su tarjeta", async () => {
    const s = await conEspia({ VIDEO_SALIDA: "" });
    const v = await s.ver(await s.crear({ tematica: "mecanismo-3d" }, "2k"));
    expect([v.estado, v.error]).toEqual(["completado", undefined]);
    const ruta = await s.ctx.storage.local(v.videoKey!);
    const [w, h] = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", ruta], { encoding: "utf8" }).trim().split(",").map(Number);
    expect([w, h]).toEqual([1440, 2560]);
  }, 180_000);
});

it.each(["producto-solo", "ugc-sin-producto"])("«Paso a paso», %s: la calidad llega a los clips y al montaje, y se conserva al rehacer", async (formato) => {
  const s = await conEspia(), { proyectos, avatares } = s.ctx.services;
  await s.ctx.storage.put("foto.png", { path: (() => { const r = `${s.dir}/foto.png`; execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=green:s=64x64", "-frames:v", "1", r]); return r; })() }, "image/png");
  const conPersona = formato !== "producto-solo";
  const { id } = proyectos.crear({ datos: { formato, calidad: "1080p", brief: { ...brief, fotosProducto: conPersona ? [] : ["foto.png"] } } });
  const version = (paso: string) => proyectos.ver(id).pasos.find((x) => x.id === paso)!.version;
  const aprobar = (paso: string) => proyectos.aprobar(id, paso, { version: version(paso), aceptarAvisos: true });
  const idea = (x: string) => ({ id: x, texto: "Algo", supuestos: [] });
  await aprobar("datos");
  proyectos.guardar(id, "estrategia", () => ({ dolores: [idea("d")], deseos: [idea("e")], objeciones: [idea("o")], mecanismo: { problema: idea("p"), solucion: idea("s") }, supuestos: [], escrito: [] }));
  await aprobar("estrategia");
  proyectos.guardar(id, "angulos", () => ({ propuestos: [{ id: "g1", nombre: "g1", motivacion: "", gancho: "Hola", situacion: "", escrito: [] }], elegidos: ["g1"] }));
  await aprobar("angulos");
  const guion = Guion.parse({
    titulo: "t", escenas: ["¿Sales sin desayunar?", "Hasta que probé Licuamás."].map((voz, i) => ({ numero: i + 1, objetivo: "producto", tipo: conPersona ? "dialogo" : "narrador", hablante: "Ana", voz, queSeVe: "Una mesa" })),
    cierre: { titular: "Licuamás", llamado: "Compra", voz: "Te espera." }, copy: { titulo: "t", textoPrincipal: "x" },
  });
  proyectos.guardar(id, "guiones", (_, v) => ({ guiones: [{ id: "g1", version: v, guion, avisos: [], escrito: [], huella: "" }] }));
  await aprobar("guiones");
  if (conPersona) {
    const persona = await avatares.crear({ descripcion: "Mujer de 30 años", motor: "mock" });
    await s.ctx.queue.idle(grupoDe(persona.id));
    avatares.elegir(persona.id, avatares.obtener(persona.id).recomendada!);
    await s.ctx.queue.idle(grupoDe(persona.id));
    proyectos.editar(id, "avatar", { version: version("avatar"), cambio: { personas: [{ etiqueta: "A", avatarId: persona.id }] } });
    await aprobar("avatar");
  }
  const producir = async () => { proyectos.ejecutar(id, "produccion", { parametros: {} }); await s.ctx.queue.idle(id, 60_000); };
  await producir();
  const hechos = s.clips().length;
  s.ctx.services.produccion.rehacer(id, "g1", { numero: 1, que: "clip" });
  await s.ctx.queue.idle(id, 60_000);
  const [v] = s.ctx.services.produccion.ver(id).videos;
  expect([v!.estado, v!.error]).toEqual(["listo", null]);
  expect(s.clips().length).toBe(hechos + 1);
  expect(new Set(s.clips().map((p) => p.calidad))).toEqual(new Set(["1080p"]));
  const grupo = s.ctx.queue.group(id), montajes = grupo.filter((t) => t.type.endsWith(".montaje"));
  expect(montajes.length).toBeGreaterThan(1);
  for (const t of montajes) expect(t.payload).toMatchObject({ calidad: "1080p" });
  for (const t of grupo.filter((x) => x.type === "escena.clip")) expect((t.payload as CargaClip).calidad).toBe("1080p");

  // Otra calidad: clips nuevos con las mismas imágenes.
  const imagenes = s.pedidos.filter((p) => p.kind === "image").length;
  proyectos.volver(id, "datos");
  const datos = proyectos.leer(id, "datos")!;
  proyectos.editar(id, "datos", { version: version("datos"), cambio: { ...datos, calidad: "480p" } });
  for (const paso of ["datos", "estrategia", "angulos", "guiones", ...(conPersona ? ["avatar"] : [])]) await proyectos.aprobar(id, paso, { version: version(paso), aceptarAvisos: true, aceptarCambio: true });
  await producir();
  expect(s.clips().at(-1)!.calidad).toBe("480p");
  expect(s.pedidos.filter((p) => p.kind === "image")).toHaveLength(imagenes);
}, 120_000);
