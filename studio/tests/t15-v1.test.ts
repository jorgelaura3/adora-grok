import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { afterEach, describe, expect, it } from "vitest";
import { TAREA_REVISION } from "../src/server/review/imagen.ts";
import type { VistaVideo } from "../src/server/v1/tipos.ts";
import type { Motor, PedidoMotor } from "../src/shared/engine.ts";
import { appDePrueba } from "./helpers.ts";
// @ts-expect-error: script sin tipos de la app actual
import * as bot from "../../scripts/fake-studio-bot.mjs";

/** Las revisiones de imagen también son pedidos de texto; se cuentan aparte de los guiones. */
const tipoDe = (p: PedidoMotor) => (p.kind === "text" && p.prompt.startsWith(TAREA_REVISION) ? "revision" as const : p.kind);

const env = { ENGINE_POLL_MS: "10", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320" };
const brief = {
  marca: "Licuamás", queVende: "Licuadora portátil de 400 ml que se carga por USB-C", publico: "Personas que trabajan fuera de casa en Lima",
  dolor: "Salen sin desayunar porque no tienen tiempo", oferta: "Envío gratis en Lima", beneficios: ["Fácil de lavar"], pais: "PE",
};
const item = { tematica: "mecanismo-3d", clips: 3 };
const cierres: (() => void)[] = [];
afterEach(() => { for (const c of cierres.splice(0)) c(); });

type App = Awaited<ReturnType<typeof appDePrueba>>;

/** El motor simulado, contando lo que se genera y con fallos o esperas a pedido. */
function motorEspia() {
  const espia = {
    pedidos: [] as PedidoMotor[],
    fallar: (_: PedidoMotor): boolean => false,
    retener: (_: PedidoMotor): boolean => false,
    cuenta: (tipo: ReturnType<typeof tipoDe>) => espia.pedidos.filter((p) => tipoDe(p) === tipo).length,
    conectar(app: App) {
      const mock = app.ctx.engines.resolve("text", "mock");
      app.ctx.engines.register({
        ...mock, id: "espia", nombre: "Espía",
        async start(p, signal) {
          espia.pedidos.push(p);
          if (espia.fallar(p)) return { externalId: "roto" };
          return mock.start(p, signal);
        },
        async poll(id, p) {
          if (id === "roto") return { status: "failed", error: "fallo de prueba", retryable: false };
          return espia.retener(p) ? { status: "running" } : mock.poll(id, p);
        },
      } satisfies Motor);
    },
  };
  return espia;
}

async function abrir(espia?: ReturnType<typeof motorEspia>, dir?: string) {
  const app = await appDePrueba(espia ? { ...env, MOTOR: "espia" } : env, dir);
  espia?.conectar(app);
  app.start();
  return app;
}
async function crear(app: App, carrito: object[] = [item], extra: object = {}) {
  const r = await app.json("/api/videos", { brief: { ...brief, ...extra }, carrito });
  expect(r.status).toBe(201);
  return (await r.json()) as { lote: string; videos: { id: string; estado: string }[] };
}
const pedir = async (app: App, ruta: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
  const r = await app.json(`/api/videos/${ruta}`, body, method);
  return { status: r.status, body: await r.json() as any };
};
const ver = async (app: App, id: string) => (await (await app.app.request(`/api/videos/${id}`)).json()) as VistaVideo;
async function terminar(app: App, id: string) {
  await app.ctx.queue.idle(id);
  return ver(app, id);
}
const pista = (ruta: string, tipo: "v" | "a") => {
  const s = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", tipo, "-show_streams", "-of", "json", ruta], { encoding: "utf8" })).streams[0];
  return { ancho: s?.width as number, segundos: Number(s?.duration) };
};
async function comprobarVideo(app: App, key: string) {
  const ruta = await app.ctx.storage.local(key);
  const v = pista(ruta, "v"), a = pista(ruta, "a");
  expect(v.ancho).toBe(180);
  expect(Math.abs(v.segundos - a.segundos)).toBeLessThan(0.1);
  return v.segundos;
}

describe("producción", () => {
  it("dos copias en paralelo terminan con guion, texto y video, y el progreso no retrocede", async () => {
    const espia = motorEspia();
    const app = await abrir(espia);
    const { lote, videos } = await crear(app, [{ ...item, cantidad: 2 }]);
    expect(videos.map((v) => v.estado)).toEqual(["en_cola", "en_cola"]);

    const vistos: number[] = [];
    const reloj = setInterval(async () => { vistos.push((await ver(app, videos[0]!.id)).progreso); }, 15);
    const [a, b] = await Promise.all(videos.map((v) => terminar(app, v.id)));
    clearInterval(reloj);

    expect(vistos.length).toBeGreaterThan(3);
    expect(vistos).toEqual([...vistos].sort((x, y) => x - y));
    for (const v of [a!, b!]) {
      expect(v).toMatchObject({ lote, estado: "completado", progreso: 1, pedido: { brief: { marca: "Licuamás" }, item: { tematica: "mecanismo-3d" } } });
      expect(v.guion!.escenas).toHaveLength(3);
      expect(v.textoAnuncio).toContain("Licuamás");
      await comprobarVideo(app, v.videoKey!);
    }
    expect(a!.videoKey).not.toBe(b!.videoKey);
    // Cada copia recibe una consigna distinta para que no salga el mismo guion.
    const guiones = espia.pedidos.filter((p) => tipoDe(p) === "text").map((p) => p.prompt);
    expect(new Set(guiones).size).toBe(2);
    expect(guiones.some((p) => p.includes("primera versión")) && guiones.some((p) => p.includes("segunda versión"))).toBe(true);

    const del = (await (await app.app.request(`/api/videos?lote=${lote}`)).json()) as { videos: VistaVideo[] };
    expect(del.videos.map((v) => v.id)).toEqual(videos.map((v) => v.id));
    const p1 = (await (await app.app.request("/api/videos?limite=1")).json()) as any;
    expect(p1.videos[0].id).toBe(videos[1]!.id);
    const p2 = (await (await app.app.request(`/api/videos?limite=1&antes=${p1.siguiente}`)).json()) as any;
    expect(p2).toMatchObject({ videos: [{ id: videos[0]!.id }], siguiente: null });
  });

  it("la duración sale de la voz medida, y el cierre se narra", async () => {
    const espia = motorEspia();
    const app = await abrir(espia);
    const { videos: [v] } = await crear(app);
    await terminar(app, v!.id);
    const narracion = app.ctx.queue.group(v!.id).find((t) => t.type === "voz.narracion")!.result as { partes: { id: string; seconds: number }[] };
    expect(narracion.partes.map((p) => p.id)).toEqual(["1", "2", "3", "cierre"]);
    const clips = espia.pedidos.flatMap((p) => (p.kind === "video" ? [p.seconds] : [])).sort();
    expect(clips).toEqual(narracion.partes.slice(0, 3).map((p) => Math.max(3, Math.ceil(p.seconds))).sort());
    const total = await comprobarVideo(app, (await ver(app, v!.id)).videoKey!);
    expect(total).toBeCloseTo(narracion.partes.reduce((s, p) => s + p.seconds, 0), 0);
  });

  it("guion propio: respeta las palabras y la tarjeta final queda en silencio", async () => {
    const espia = motorEspia();
    const app = await abrir(espia);
    const texto = "Sales sin desayunar otra vez.\n\nLicuamás mezcla tu fruta en segundos.\n\nPide la tuya hoy mismo.";
    const { videos: [v] } = await crear(app, [{ ...item, guionPropio: texto }], { publico: "", dolor: "", oferta: "" });
    const fin = await terminar(app, v!.id);
    expect(fin).toMatchObject({ estado: "completado", guion: { cierre: { voz: "" } } });
    const voz = espia.pedidos.find((p) => p.kind === "voice")!;
    expect(voz.prompt).toBe(texto);
  });

  it("las personas hablan en su clip y las escenas mudas quedan fuera de la narración", async () => {
    const espia = motorEspia();
    const app = await abrir(espia);
    const original = app.ctx.services.guion.escribirGuion;
    app.ctx.services.guion.escribirGuion = async (...args) => {
      const r = await original(...args);
      Object.assign(r.guion.escenas[1]!, { tipo: "mudo", voz: "" });
      return r;
    };
    const { videos: [v] } = await crear(app, [{ ...item, tematica: "entrevista-callejera" }]);
    const fin = await terminar(app, v!.id);
    expect(fin.estado).toBe("completado");
    const hablados = espia.pedidos.flatMap((p) => (p.kind === "video" ? [p.speech?.text ?? null] : []));
    expect(hablados.sort()).toEqual([fin.guion!.escenas[0]!.voz, fin.guion!.escenas[2]!.voz, null].sort());
    expect(espia.pedidos.filter((p) => p.kind === "voice").map((p) => p.prompt)).toEqual([fin.guion!.cierre.voz]);
    await comprobarVideo(app, fin.videoKey!);
  });

  it("cada ángulo es un video y reemplaza a la cantidad", async () => {
    const app = await appDePrueba(env);
    const angulos = [{ nombre: "Uno", gancho: "¿Sin tiempo?" }, { nombre: "Dos", gancho: "Mira adentro" }];
    const { videos } = await crear(app, [{ ...item, cantidad: 5, angulos }]);
    expect(await Promise.all(videos.map(async (v) => (await ver(app, v.id)).pedido.item.angulos.map((a) => a.nombre)))).toEqual([["Uno"], ["Dos"]]);
  });
});

it("las copias de un ángulo, aunque vengan en varios ítems, reciben consignas distintas", async () => {
  const espia = motorEspia();
  espia.fallar = () => true;
  const app = await abrir(espia);
  const angulo = { nombre: "Uno", gancho: "¿Sin tiempo?" };
  const { videos } = await crear(app, [10, 2].map((n) => ({ ...item, angulos: Array(n).fill(angulo) })));
  expect(videos).toHaveLength(12);
  await Promise.all(videos.map((v) => terminar(app, v.id)));
  expect(new Set(espia.pedidos.map((p) => p.prompt)).size).toBe(12);
});

describe("fallos", () => {
  it("un fallo no afecta al otro video, y reintentar sigue desde lo que falló", async () => {
    const espia = motorEspia();
    espia.fallar = (p) => p.kind === "video" && p.prompt.includes("Rota");
    const app = await abrir(espia);
    const [malo, bueno] = await Promise.all([crear(app, [item], { marca: "Rota" }), crear(app)]);
    const [a, b] = await Promise.all([terminar(app, malo.videos[0]!.id), terminar(app, bueno.videos[0]!.id)]);
    expect(b!.estado).toBe("completado");
    expect(a).toMatchObject({ estado: "fallido", etapa: "clips" });
    expect(a!.error).toMatch(/^No se pudo animar la escena \d: .*fallo de prueba/);
    expect(a!.videoKey).toBeUndefined();
    expect((await pedir(app, `${a!.id}/escenas/1/rehacer`, { que: "clip" })).status).toBe(409);

    espia.fallar = () => false;
    espia.pedidos.length = 0;
    const r = await pedir(app, `${a!.id}/reintentar`, {});
    expect(r.body.estado).toBe("produciendo");
    expect(await terminar(app, a!.id)).toMatchObject({ estado: "completado", progreso: 1 });
    expect(new Set(espia.pedidos.map((p) => p.kind))).toEqual(new Set(["video"]));
  });

  it("si falla el guion lo dice y se puede reintentar", async () => {
    const espia = motorEspia();
    espia.fallar = (p) => p.kind === "text";
    const app = await abrir(espia);
    const { videos: [v] } = await crear(app);
    expect(await terminar(app, v!.id)).toMatchObject({ estado: "fallido", etapa: "guion", error: expect.stringContaining("No se pudo escribir el guion") });
    espia.fallar = () => false;
    await pedir(app, `${v!.id}/reintentar`, {});
    expect((await terminar(app, v!.id)).estado).toBe("completado");
  });
});

describe("cancelar", () => {
  it("queda cancelado aunque algo termine tarde, y reintentar conserva lo hecho", async () => {
    const espia = motorEspia();
    espia.retener = (p) => p.kind === "video";
    const app = await abrir(espia);
    const { videos: [v, otro] } = await crear(app, [{ ...item, cantidad: 2 }]);
    await expect.poll(() => espia.cuenta("video"), { timeout: 10_000 }).toBe(6);
    expect((await pedir(app, `${v!.id}/cancelar`, {})).body.estado).toBe("cancelado");
    espia.retener = () => false;
    expect(await terminar(app, v!.id)).toMatchObject({ estado: "cancelado" });
    expect((await terminar(app, otro!.id)).estado).toBe("completado");
    expect((await ver(app, v!.id)).videoKey).toBeUndefined();
    const lista = async (q: string) => (await (await app.app.request(`/api/videos?${q}`)).json()) as { videos: VistaVideo[]; siguiente: number | null };
    const ids = async (q: string) => (await lista(q)).videos.map((x) => x.id);
    expect([await ids("estado=cancelado"), await ids("estado=completado"), await ids("estado=en_curso")]).toEqual([[v!.id], [otro!.id], []]);
    // El que cumple está después de otro que no: la página lo encuentra y dice que no hay más.
    expect(await lista("estado=cancelado&limite=1")).toMatchObject({ videos: [{ id: v!.id }], siguiente: null });
    // Cancelar algo ya terminado no lo cambia.
    expect((await pedir(app, `${otro!.id}/cancelar`, {})).body.estado).toBe("completado");

    espia.pedidos.length = 0;
    await pedir(app, `${v!.id}/reintentar`, {});
    expect((await terminar(app, v!.id)).estado).toBe("completado");
    expect([espia.cuenta("text"), espia.cuenta("voice"), espia.cuenta("image")]).toEqual([0, 0, 0]);
  });

  it("antes de empezar", async () => {
    const app = await appDePrueba(env);
    const { videos: [v] } = await crear(app);
    await pedir(app, `${v!.id}/cancelar`, {});
    app.start();
    expect(await terminar(app, v!.id)).toMatchObject({ estado: "cancelado", progreso: 0 });
  });
});

it("tras un reinicio a la mitad continúa sin generar nada dos veces", async () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-t15-"));
  try {
    const espia = motorEspia();
    espia.retener = (p) => p.kind === "video";
    const a = await abrir(espia, dir);
    const { videos: [v] } = await crear(a);
    await expect.poll(() => espia.cuenta("video"), { timeout: 10_000 }).toBe(3);
    await expect.poll(async () => (await ver(a, v!.id)).etapa).toBe("clips");
    const antes = await ver(a, v!.id);
    await a.cerrar();

    espia.retener = () => false;
    const b = await abrir(espia, dir);
    expect((await ver(b, v!.id)).progreso).toBeGreaterThanOrEqual(antes.progreso);
    expect(await terminar(b, v!.id)).toMatchObject({ estado: "completado", guion: antes.guion });
    expect((["text", "voice", "image", "revision", "video"] as const).map(espia.cuenta)).toEqual([1, 1, 3, 3, 3]);
    await b.cerrar();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("rehacer una escena cambia solo esa pieza y el video anterior sigue hasta tener el nuevo", async () => {
  const espia = motorEspia();
  const app = await abrir(espia);
  const { videos: [v] } = await crear(app);
  const antes = await terminar(app, v!.id);
  espia.pedidos.length = 0;
  espia.retener = (p) => p.kind === "video";

  const r = await pedir(app, `${v!.id}/escenas/2/rehacer`, { que: "clip" });
  expect(r.body).toMatchObject({ estado: "produciendo", etapa: "clips", videoKey: antes.videoKey });
  expect(r.body.progreso).toBeLessThan(1);
  espia.retener = () => false;
  const clip = await terminar(app, v!.id);
  expect(clip.estado).toBe("completado");
  expect(clip.videoKey).not.toBe(antes.videoKey);
  expect(espia.pedidos.map((p) => p.kind)).toEqual(["video"]);
  const claves = (x: VistaVideo, k: "imagenKey" | "clipKey") => x.escenas.map((e) => e[k]);
  expect(claves(clip, "clipKey").map((k, i) => k === claves(antes, "clipKey")[i])).toEqual([true, false, true]);

  await pedir(app, `${v!.id}/escenas/3/rehacer`, { que: "ambos" });
  const ambos = await terminar(app, v!.id);
  expect(claves(ambos, "imagenKey").map((k, i) => k === claves(clip, "imagenKey")[i])).toEqual([true, true, false]);
  expect(ambos.videoKey).not.toBe(clip.videoKey);
  expect((await pedir(app, `${v!.id}/escenas/9/rehacer`, { que: "clip" })).status).toBe(404);

  // Borrar quita también sus archivos.
  expect((await pedir(app, v!.id, {}, "DELETE")).status).toBe(200);
  expect((await app.app.request(`/api/videos/${v!.id}`)).status).toBe(404);
  for (const k of [antes.videoKey!, ambos.videoKey!, ...claves(ambos, "clipKey")]) expect(await app.ctx.storage.head(k!)).toBeNull();
});

describe("un cambio que no sale", () => {
  async function conVideo() {
    const espia = motorEspia();
    const app = await abrir(espia);
    const { videos: [v] } = await crear(app);
    return { espia, app, id: v!.id, antes: await terminar(app, v!.id) };
  }

  it("deja el video anterior, dice qué pasó y permite rehacer otra escena o reintentar", async () => {
    const { espia, app, id, antes } = await conVideo();
    espia.fallar = (p) => p.kind === "video";
    await pedir(app, `${id}/escenas/2/rehacer`, { que: "clip" });
    const roto = await terminar(app, id);
    expect(roto).toMatchObject({ estado: "completado", videoKey: antes.videoKey, escenas: antes.escenas });
    expect(roto.error).toMatch(/video anterior sigue disponible.*escena 2.*fallo de prueba/);

    // La escena que no salió conserva su versión anterior y no bloquea a las demás.
    espia.fallar = () => false;
    expect((await pedir(app, `${id}/escenas/3/rehacer`, { que: "clip" })).body.estado).toBe("produciendo");
    const otra = await terminar(app, id);
    expect(otra).toMatchObject({ estado: "completado", progreso: 1 });
    expect(otra.error).toBeUndefined();
    expect(otra.escenas.map((e, i) => e.clipKey === antes.escenas[i]!.clipKey)).toEqual([true, true, false]);
    expect(otra.videoKey).not.toBe(antes.videoKey);

    await pedir(app, `${id}/escenas/2/rehacer`, { que: "clip" });
    const final = await terminar(app, id);
    expect(final.escenas[1]!.clipKey).not.toBe(antes.escenas[1]!.clipKey);
    expect(final.error).toBeUndefined();
  });

  it("al cancelarlo también, y reintentar lo termina", async () => {
    const { espia, app, id, antes } = await conVideo();
    espia.retener = (p) => p.kind === "video";
    await pedir(app, `${id}/escenas/1/rehacer`, { que: "clip" });
    expect((await pedir(app, `${id}/cancelar`, {})).body).toMatchObject({ estado: "completado", videoKey: antes.videoKey, error: expect.stringContaining("canceló") });
    espia.retener = () => false;
    await pedir(app, `${id}/reintentar`, {});
    const fin = await terminar(app, id);
    expect(fin.error).toBeUndefined();
    expect(fin.videoKey).not.toBe(antes.videoKey);
  });

  it("repetir la imagen con el clip en marcha no deja el video como fallido por el clip reemplazado", async () => {
    const espia = motorEspia();
    espia.retener = (p) => p.kind === "voice";
    const app = await abrir(espia);
    const { videos: [v] } = await crear(app);
    await expect.poll(async () => (await ver(app, v!.id)).escenas.filter((e) => e.imagenKey).length, { timeout: 10_000 }).toBe(3);
    await pedir(app, `${v!.id}/escenas/2/rehacer`, { que: "imagen" });
    espia.retener = () => false;
    const fin = await terminar(app, v!.id);
    expect(app.ctx.queue.group(v!.id).filter((t) => t.status === "fallido").map((t) => t.type)).toEqual(["escena.clip"]);
    expect(fin.error).toBeUndefined();
    expect(fin.estado).toBe("completado");
    expect(espia.cuenta("video")).toBe(3);
  });
});

it("repetir un pedido con el mismo id devuelve el lote ya creado", async () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-t15-"));
  try {
    const cuerpo = { pedidoId: "pedido-1", brief, carrito: [{ ...item, cantidad: 2 }] };
    const a = await appDePrueba(env, dir);
    const dos = await Promise.all([1, 2].map(async () => (await a.json("/api/videos", cuerpo)).json() as any));
    expect(dos[0].lote).toBe(dos[1].lote);
    await a.cerrar();
    const b = await appDePrueba(env, dir);
    const r = await b.json("/api/videos", cuerpo);
    expect(r.status).toBe(201);
    expect(((await r.json()) as any).videos.map((v: any) => v.id)).toEqual(dos[0].videos.map((v: any) => v.id));
    expect(((await (await b.app.request("/api/videos")).json()) as any).videos).toHaveLength(2);
    expect(((await (await b.json("/api/videos", { ...cuerpo, pedidoId: "pedido-2" })).json()) as any).lote).not.toBe(dos[0].lote);
    await b.cerrar();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

describe("tarjeta final", () => {
  const producir = async (extra: object, itemExtra: object = {}) => {
    const app = await abrir();
    const original = app.ctx.services.guion;
    const cambiar = (r: any) => {
      Object.assign(r.guion.cierre, { titular: "Por solo ochenta soles", oferta: "Regalo sorpresa", detalle: "Fácil de lavar", llamado: "Compra aquí" });
      return r;
    };
    app.ctx.services.guion = {
      ...original,
      escribirGuion: async (...a) => cambiar(await original.escribirGuion(...a)), guionPropio: async (...a) => cambiar(await original.guionPropio(...a)),
    };
    let tarjeta: any;
    const { montar } = app.ctx.services.montaje;
    app.ctx.services.montaje = { montar: (e, o) => { tarjeta = e.tarjeta; return montar(e, o); } };
    const { videos: [v] } = await crear(app, [{ ...item, ...itemExtra }], extra);
    const fin = await terminar(app, v!.id);
    expect(fin.estado).toBe("completado");
    return { tarjeta, fin };
  };

  it("lleva la oferta y el llamado de la ficha, y no revela un precio oculto", async () => {
    const { tarjeta, fin } = await producir({ precio: "S/ 80", destino: "whatsapp" });
    expect(tarjeta).toMatchObject({ titular: "Licuamás", oferta: "Envío gratis en Lima", detalle: "Fácil de lavar", llamado: "Escríbenos por WhatsApp" });
    expect(fin.guion!.cierre).toMatchObject({ oferta: "Envío gratis en Lima", llamado: "Escríbenos por WhatsApp" });
    expect(fin.avisos.filter((a) => a.startsWith("Cierre: dice el precio"))).toEqual([]);
  });
  it("muestra el precio si la ficha lo pide", async () => {
    expect((await producir({ precio: "S/ 80", mostrarPrecio: true })).tarjeta.titular).toBe("Por solo ochenta soles");
  });
  it("sin oferta en la ficha, un guion propio no lleva ninguna", async () => {
    expect((await producir({ oferta: "" }, { guionPropio: "Hola.\n\nEsto es nuevo.\n\nPídelo." })).tarjeta.oferta).toBe("");
  });
});

it("las copias de un guion propio piden imágenes distintas", async () => {
  const espia = motorEspia();
  const app = await abrir(espia);
  const { videos } = await crear(app, [{ ...item, cantidad: 3, guionPropio: "Hola.\n\nEsto es nuevo.\n\nPídelo." }]);
  await Promise.all(videos.map((v) => terminar(app, v.id)));
  const distintos = (k: string) => new Set(espia.pedidos.filter((p) => tipoDe(p) === k).map((p) => p.prompt)).size;
  expect([distintos("text"), distintos("image"), distintos("voice")]).toEqual([3, 9, 1]);
});

it("muestra los avisos de los clips", async () => {
  const app = await abrir();
  const { videos: [v] } = await crear(app);
  await terminar(app, v!.id);
  const clip = app.ctx.queue.group(v!.id).find((t) => t.type === "escena.clip")!;
  app.ctx.db.prepare("UPDATE trabajos SET result = ? WHERE id = ?").run(JSON.stringify({ ...(clip.result as object), avisos: ["Escena 1: el clip es corto"] }), clip.id);
  expect((await ver(app, v!.id)).avisos).toContain("Escena 1: el clip es corto");
});

it("borrar quita todo lo generado, también la narración original, y nada ajeno", async () => {
  const app = await abrir();
  const foto = "foto-mia.png", png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC", "base64");
  await app.ctx.storage.put(foto, png, "image/png");
  const { videos } = await crear(app, [{ ...item, cantidad: 2 }], { fotosProducto: [foto] });
  const [a, b] = await Promise.all(videos.map((v) => terminar(app, v.id)));
  // El segundo video usa una imagen del primero.
  const compartida = a!.escenas[0]!.imagenKey!;
  app.ctx.db.prepare("UPDATE videos SET pedido = json_set(pedido, '$.brief.fotosProducto[1]', ?) WHERE id = ?").run(compartida, b!.id);
  const archivos = () => readdirSync(join(app.dir, "files")).filter((n) => /\.(png|mp4|mp3|wav)$/.test(n)).sort();
  await pedir(app, a!.id, {}, "DELETE");
  expect(archivos()).toContain(compartida);
  expect(archivos()).toContain(foto);
  expect(await app.ctx.storage.head(b!.videoKey!)).not.toBeNull();
  await pedir(app, b!.id, {}, "DELETE");
  expect(archivos()).toEqual([compartida, foto].sort());
});

it("rechaza con un mensaje claro lo que no se puede hacer", async () => {
  const app = await appDePrueba(env);
  const motivo = async (cuerpo: object) => {
    const r = await app.json("/api/videos", { brief, carrito: [item], ...cuerpo });
    expect(r.status).toBe(400);
    return ((await r.json()) as { error: string }).error;
  };
  expect(await motivo({ carrito: [{ tematica: "no-hay" }] })).toContain("no-hay");
  expect(await motivo({ carrito: [{ tematica: "clonar" }] })).toContain("referencia");
  expect(await motivo({ brief: { ...brief, dolor: "" } })).toBe("Datos no válidos");
  expect(await motivo({ brief: { ...brief, fotosProducto: ["perdida.png"] } })).toContain("fotos");
  expect(await motivo({ carrito: [1, 2, 3, 4].map(() => ({ ...item, cantidad: 8 })) })).toMatch(/hasta 30 videos y este tiene 32/);
  expect(await motivo({ motor: "otro" })).toContain("otro");
  expect((await pedir(app, "nada")).status).toBe(404);
  expect(((await (await app.app.request("/api/videos")).json()) as any).videos).toEqual([]);
});

it("produce un video completo con Grok Bot", async () => {
  const secreto = "secreto-de-prueba";
  const enviados: string[] = [];
  const webhook = bot.createBotServer({ secret: secreto, onResult: (r: { ok: boolean; kind: string }) => { if (r.ok) enviados.push(r.kind); } }) as Server;
  await new Promise<void>((ok) => webhook.listen(0, "127.0.0.1", ok));
  let app!: App;
  const { servidor, url } = await new Promise<{ servidor: Server; url: string }>((ok) => {
    const servidor = serve({ fetch: (r) => app.app.fetch(r), port: 0, hostname: "127.0.0.1" }, (i) => ok({ servidor, url: `http://127.0.0.1:${i.port}` })) as Server;
  });
  cierres.push(...[webhook, servidor].map((s) => () => { s.closeAllConnections(); s.close(); }));
  app = await appDePrueba({
    ...env, MOTOR: "grokbot", GROK_BOT_SIGNING_SECRET: secreto, PUBLIC_URL: url,
    GROK_BOT_WEBHOOK_URL: `http://127.0.0.1:${(webhook.address() as AddressInfo).port}`,
  });
  app.start();
  const { videos: [v] } = await crear(app);
  const fin = await terminar(app, v!.id);
  expect(fin.error).toBeUndefined();
  expect(fin).toMatchObject({ estado: "completado", progreso: 1 });
  await comprobarVideo(app, fin.videoKey!);
  expect(new Set(enviados)).toEqual(new Set(["text", "voice", "image", "video"]));
});

it("un video rápido repite a la misma persona: las escenas siguientes reciben la primera imagen donde sale", async () => {
  const espia = motorEspia(), app = await abrir(espia);
  const { videos: [v] } = await crear(app, [{ ...item, clips: 6 }]);
  const { estado } = await terminar(app, v!.id);
  expect(estado).toBe("completado");
  const imagenes = espia.pedidos.filter((p) => p.kind === "image"), conPersona = imagenes.filter((p) => p.prompt.includes("- Persona "));
  const primeras = conPersona.filter((p) => !p.inputs!.some((e) => e.role === "person"));
  // Una por personaje; todas las demás lo copian.
  expect(primeras.length).toBe(new Set(conPersona.flatMap((p) => /- Persona (\w+):/.exec(p.prompt)![1])).size);
  expect(conPersona.length).toBeGreaterThan(primeras.length);
});
