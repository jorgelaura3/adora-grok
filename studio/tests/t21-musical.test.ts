import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Onda } from "../src/server/audio/sonido.ts";
import { analizar } from "../src/server/audio/sonido.ts";
import { medir } from "../src/server/montage/audio.ts";
import { ffmpeg, sondear } from "../src/server/montage/ffmpeg.ts";
import type { EntradaMontaje } from "../src/server/montage/montar.ts";
import { comparar, type Cantada } from "../src/server/music/letra.ts";
import { estimarCanto } from "../src/server/music/estimar.ts";
import { TIPO_CANCION, type ResultadoCancion } from "../src/server/music/module.ts";
import { generoDe, versos } from "../src/server/music/pedido.ts";
import { ESCENA, repartir, TARJETA } from "../src/server/music/tramos.ts";
import type { VistaVideo } from "../src/server/v1/tipos.ts";
import type { Motor, PedidoMotor, PedidoMusica, ResultadoMotor, TipoMotor } from "../src/shared/engine.ts";
import type { Palabra } from "../src/shared/schemas.ts";
import { appDePrueba } from "./helpers.ts";
import { TAREA_REVISION } from "../src/server/review/imagen.ts";

/** Las revisiones de imagen también son pedidos de texto; no cuentan como guiones. */
const esRevision = (p: { kind: string; prompt: string }) => p.kind === "text" && p.prompt.startsWith(TAREA_REVISION);

const suma = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
const texto = (ws: { text: string }[]) => ws.map((w) => w.text).join(" ");

const LETRA = [
  { id: "1", texto: "Sales de casa sin desayunar," },
  { id: "2", texto: "Licuamás, Licuamás, va contigo a trabajar.", coro: true },
  { id: "3", texto: "Hoy tu fruta viaja y vuelves a sonreír." },
  { id: "cierre", texto: "Escríbenos ya por WhatsApp." },
];
/** Canta cada texto a dos palabras por segundo, con una pausa entre uno y otro. */
function cantar(lineas: string[], desde = 2): Palabra[] {
  let t = desde;
  return lineas.flatMap((l) => {
    const ws = l.split(" ").map((text) => ({ text, start: t, end: (t += 0.5) }));
    t += 0.5;
    return ws;
  });
}
const ondaDe = (ws: Palabra[], cola = 2): Onda => {
  const duracion = ws.at(-1)!.end + cola;
  return { duracion, habla: { inicio: 0, fin: duracion }, silencios: [] };
};
const contra = (lineas: string[]) => { const ws = cantar(lineas); return comparar(LETRA, ws, ondaDe(ws)); };
const [v1, v2, v3, v4] = LETRA.map((s) => s.texto) as [string, string, string, string];

describe("letra", () => {
  it("con la letra exacta usa sus tiempos, y tolera deslices de transcripción", () => {
    const igual = contra([v1, v2, v3, v4]);
    expect(igual).toMatchObject({ similitud: 1, defecto: null });
    expect(texto(igual.palabras!)).toBe(texto(LETRA.map((s) => ({ text: s.texto }))));

    const oida = contra(["sales de caza sin desayunar oh oh", "licúa más licúa más va con tigo a trabajar", "oy tu fruta viaja y vuelve a sonreír", "escríbenos ya por guasap"]);
    expect(oida.defecto).toBeNull();
    // Se lee la letra escrita, no lo que se transcribió.
    expect(texto(oida.palabras!)).toContain("Sales de casa sin desayunar,");
    expect(texto(oida.palabras!)).toContain("contigo a trabajar.");
    expect(texto(oida.palabras!)).not.toMatch(/oh|caza|guasap/);
  });

  it("si repite el coro, los subtítulos también", () => {
    const r = contra([v1, v2, v3, v2, v4]);
    expect(r.defecto).toBeNull();
    expect(texto(r.palabras!)).toBe([v1, v2, v3, v2, v4].join(" "));
    expect(r.palabras!.map((p) => p.start)).toEqual([...r.palabras!.map((p) => p.start)].sort((a, b) => a - b));
  });

  it.each([
    ["otra canción", ["Bajo la luna canta el mar", "las olas vienen y se van", "mi corazón no sabe esperar", "dime si vas a regresar"]],
    ["falta un verso", [v1, v2, v4]],
    ["un verso inventado", [v1, v2, v3, "y además cura la gripe en tres días con garantía total", v4]],
  ])("rechaza %s", (_, lineas) => { expect(contra(lineas).defecto).toBeTruthy(); });

  it("no se fía de tiempos imposibles, aunque la letra sea correcta", () => {
    const ws = cantar([v1, v2, v3, v4]);
    const juntas = ws.map((w, i) => ({ ...w, start: i * 0.05, end: (i + 1) * 0.05 }));
    expect(comparar(LETRA, juntas, ondaDe(ws))).toEqual({ similitud: 1, defecto: null, palabras: null });
    const enSilencio: Onda = { ...ondaDe(ws), silencios: [{ inicio: 2, fin: 12 }] };
    expect(comparar(LETRA, ws, enSilencio).palabras).toBeNull();
  });
});

describe("reparto", () => {
  const cantadas = (inicios: number[], dura = 2): Cantada[] => inicios.flatMap((t, seccion) =>
    [0, 1, 2, 3].map((k) => ({ text: `s${seccion}p${k}`, start: t + (k * dura) / 4, end: t + ((k + 1) * dura) / 4, seccion })));
  const revisar = (palabras: Cantada[], n: number, fin: number) => {
    const r = repartir(palabras, n, fin);
    expect(suma(r.tramos.map((t) => t.seconds))).toBeCloseTo(r.total, 2);
    expect(r.total).toBeGreaterThanOrEqual(fin);
    let desde = 0;
    const vistas = r.tramos.flatMap((t) => { const ws = t.words.map((w) => ({ ...w, start: w.start + desde })); for (const w of t.words) expect(w.end).toBeLessThanOrEqual(t.seconds); desde += t.seconds; return ws; });
    // Ninguna palabra se pierde ni cambia de momento.
    expect(vistas.map((w) => w.text)).toEqual(palabras.map((p) => p.text));
    vistas.forEach((w, i) => expect(w.start).toBeCloseTo(palabras[i]!.start, 2));
    return r;
  };

  it("cubre la canción con su entrada y su final, y cada escena empieza con su verso", () => {
    const r = revisar(cantadas([2, 5, 8, 11]), 4, 15);
    expect(r.total).toBe(15);
    expect(r.tramos.map((t) => t.seconds)).toEqual([4.7, 3, 3, 4.3]);
    expect(r.tramos.map((t) => t.words[0]!.text)).toEqual(["s0p0", "s1p0", "s2p0", "s3p0"]);
  });

  it("una entrada o un final largos se reparten sin descuadrar los subtítulos", () => {
    const r = revisar(cantadas([12, 15, 18, 21]), 4, 34);
    for (const t of r.tramos.slice(0, -1)) expect(t.seconds).toBeLessThanOrEqual(ESCENA.max + 0.01);
    expect(r.tramos.at(-1)!.seconds).toBeLessThanOrEqual(TARJETA.max + 0.01);
  });

  it("sin cierre cantado, la tarjeta espera al último verso y se puede leer", () => {
    const r = revisar(cantadas([1, 4, 7]), 4, 9.2);
    expect(r.tramos.at(-1)).toMatchObject({ words: [] });
    expect(r.tramos.at(-1)!.seconds).toBeGreaterThanOrEqual(TARJETA.min - 0.01);
  });

  it("una escena sin letra también tiene su tiempo", () => {
    const palabras = cantadas([1, 4, 12, 15]).map((p) => ({ ...p, seccion: [0, 1, 3, 4][p.seccion]! }));
    for (const t of revisar(palabras, 5, 20).tramos) expect(t.seconds).toBeGreaterThanOrEqual(ESCENA.min);
  });
});

it("sin tiempos, ubica los versos donde suena la voz", async () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-t21-"));
  try {
    const ruta = join(dir, "c.wav");
    const versos = [[4, 7], [8, 11], [12, 15], [16, 18]] as const;
    await ffmpeg(["-f", "lavfi", "-i", `aevalsrc='0.02*sin(2*PI*110*t)+0.03*sin(2*PI*600*t)+0.3*sin(2*PI*500*t)*(${versos.map(([a, b]) => `between(t,${a},${b})`).join("+")})':s=16000:d=22`, ruta]);
    const ws = await estimarCanto(ruta, LETRA, await analizar(ruta));
    expect(texto(ws)).toBe(LETRA.map((s) => s.texto).join(" "));
    versos.forEach(([inicio], s) => expect(Math.abs(ws.find((w) => w.seccion === s)!.start - inicio)).toBeLessThan(0.8));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("del pedido del vendedor solo pasa el género, y los versos no cambian la letra", () => {
  expect(generoDe("Una cumbia al estilo de Fulanita")).toBe("cumbia");
  expect(generoDe("Sin reguetón, mejor una balada")).toBe("balada");
  expect(generoDe("Algo tranquilo")).toBeUndefined();
  expect(versos("Hoy, sales de casa, sin desayunar. ¡Ya!")).toBe("Hoy, sales de casa,\nsin desayunar. ¡Ya!");
});

const env = { ENGINE_POLL_MS: "10", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320", MOTOR: "cantor" };
const brief = {
  marca: "Licuamás", queVende: "Licuadora portátil de 400 ml", publico: "Personas que trabajan fuera de casa",
  dolor: "Salen sin desayunar", oferta: "Envío gratis en Lima", pais: "PE", indicaciones: "Que sea una cumbia como las de Fulanita",
};
type App = Awaited<ReturnType<typeof appDePrueba>>;

/** El motor simulado, con la canción a medida. */
function motorCantor() {
  const m = {
    pedidos: [] as PedidoMotor[],
    kinds: ["text", "image", "video", "voice", "music"] as TipoMotor[],
    fallo: null as string | null,
    retener: (_: PedidoMotor): boolean => false,
    escala: 1,
    cambiar: (r: ResultadoMotor): ResultadoMotor => r,
    cuenta: (kind: TipoMotor) => m.pedidos.filter((p) => p.kind === kind && !esRevision(p)).length,
    musica: () => m.pedidos.find((p): p is PedidoMusica => p.kind === "music")!,
    async abrir(dir?: string) {
      const app = await appDePrueba(env, dir);
      const mock = app.ctx.engines.resolve("text", "mock");
      app.ctx.engines.register({
        ...mock, id: "cantor", nombre: "Cantor", kinds: m.kinds,
        async start(p, signal) {
          m.pedidos.push(p);
          if (p.kind !== "music") return mock.start(p, signal);
          if (m.fallo) return { externalId: "no" };
          return mock.start({ ...p, seconds: p.seconds * m.escala }, signal);
        },
        async poll(id, p) {
          if (id === "no") return { status: "failed", error: m.fallo!, retryable: false };
          if (m.retener(p)) return { status: "running" };
          const e = await mock.poll(id, p);
          return p.kind === "music" && e.status === "done" ? { ...e, result: m.cambiar(e.result) } : e;
        },
      } satisfies Motor);
      app.start();
      return app;
    },
  };
  return m;
}
const pedir = (app: App, item: object = {}, extra: object = {}) =>
  app.json("/api/videos", { brief: { ...brief, ...extra }, carrito: [{ tematica: "musical", clips: 3, ...item }] });
async function crear(app: App, item?: object, extra?: object) {
  const r = await pedir(app, item, extra);
  expect(r.status).toBe(201);
  return ((await r.json()) as { videos: { id: string }[] }).videos[0]!.id;
}
async function terminar(app: App, id: string) {
  await app.ctx.queue.idle(id);
  return (await (await app.app.request(`/api/videos/${id}`)).json()) as VistaVideo;
}
const cancionDe = (app: App, id: string) => app.ctx.queue.group(id).find((t) => t.type === TIPO_CANCION)!.result as ResultadoCancion;
function espiarMontaje(app: App) {
  const entradas: EntradaMontaje[] = [], { montar } = app.ctx.services.montaje;
  app.ctx.services.montaje.montar = (e, o) => { entradas.push(e); return montar(e, o); };
  return entradas;
}

describe("video cantado", () => {
  it("se produce completo con una sola canción, sin narrador ni música de fondo", async () => {
    const m = motorCantor(), app = await m.abrir(), montajes = espiarMontaje(app);
    const id = await crear(app, { clips: 5 });
    const v = await terminar(app, id);
    expect(v).toMatchObject({ estado: "completado", progreso: 1 });
    expect(v.avisos.filter((a) => a.startsWith("Canción"))).toEqual([]);
    expect([m.cuenta("music"), m.cuenta("voice"), m.cuenta("image"), m.cuenta("video")]).toEqual([1, 0, 5, 5]);

    const { lyrics, prompt } = m.musica();
    const guion = v.guion!;
    expect(lyrics!.split("\n\n").map((b) => b.replaceAll("\n", " "))).toEqual([...guion.escenas.map((e) => e.voz), guion.cierre.voz]);
    expect(guion.escenas.every((e) => e.tipo === "cancion")).toBe(true);
    expect(prompt).toMatch(/bloques 3 y 5 son el coro/);
    expect(prompt).toContain("cumbia");
    expect(prompt).toContain("No imites");
    expect(prompt).not.toContain("Fulanita");
    expect(m.pedidos.every((p) => p.kind !== "video" || (!p.audio && !p.speech))).toBe(true);

    // Las escenas y la tarjeta cubren la canción completa, y los subtítulos siguen la letra.
    const cancion = cancionDe(app, id);
    const [entrada] = montajes;
    expect(entrada!.musicaKey).toBeUndefined();
    expect(suma([...entrada!.escenas.map((e) => e.seconds!), entrada!.tarjeta.seconds!])).toBeCloseTo(cancion.seconds, 1);
    expect(entrada!.escenas.map((e) => e.texto)).toEqual(guion.escenas.map((e) => e.voz));

    const ruta = await app.ctx.storage.local(v.videoKey!);
    const total = (await sondear(ruta, "video")).duracion;
    expect(total).toBeCloseTo(cancion.seconds, 1);
    const { lufs, pico } = await medir(ruta);
    expect(Math.abs(lufs + 14)).toBeLessThan(0.6);
    expect(pico).toBeLessThanOrEqual(-0.9);
    // La canción se apaga al final, y no la baja nada en medio.
    const nivel = async (desde: number, dura: number) => Number(/mean_volume: (\S+) dB/.exec((await ffmpeg(["-ss", String(desde), "-t", String(dura), "-i", ruta, "-map", "0:a", "-af", "volumedetect", "-f", "null", "-"])).stderr)![1]);
    expect(await nivel(total - 0.15, 0.15)).toBeLessThan(await nivel(total / 2 - 2, 4) - 25);

    expect((await app.app.request(`/api/videos/${id}`, { method: "DELETE" })).status).toBe(200);
    expect(await app.ctx.storage.head(cancion.key)).toBeNull();
  });

  it.each([["más larga", 1.6], ["más corta", 0.6]])("una canción %s de lo pedido ajusta las escenas", async (_, escala) => {
    const m = motorCantor();
    m.escala = escala;
    const app = await m.abrir();
    const id = await crear(app);
    const v = await terminar(app, id);
    expect(v.estado).toBe("completado");
    expect(m.cuenta("music")).toBe(1);
    const cancion = cancionDe(app, id);
    expect(cancion.seconds).toBeCloseTo(m.musica().seconds * escala, 0);
    expect(suma(cancion.partes.map((p) => p.seconds))).toBeGreaterThanOrEqual(cancion.seconds - 0.01);
    expect(texto(cancion.partes.flatMap((p) => p.words))).toBe([...v.guion!.escenas.map((e) => e.voz), v.guion!.cierre.voz].join(" "));
    expect((await sondear(await app.ctx.storage.local(v.videoKey!), "video")).duracion).toBeCloseTo(suma(cancion.partes.map((p) => p.seconds)), 1);
  });

  it("guion propio: canta esas palabras y la tarjeta queda con música", async () => {
    const m = motorCantor(), app = await m.abrir();
    const propio = "Sales sin desayunar otra vez.\n\nLicuamás mezcla tu fruta.\n\nPide la tuya hoy mismo.";
    const id = await crear(app, { tematica: "historia-musical", guionPropio: propio });
    expect((await terminar(app, id)).estado).toBe("completado");
    expect(m.musica().lyrics).toBe(propio);
    expect(m.musica().prompt).not.toContain("coro");
    expect(cancionDe(app, id).partes.at(-1)).toMatchObject({ id: "cierre", words: [] });
  });

  it("sin palabras del motor avisa que no se pudo comprobar", async () => {
    const m = motorCantor();
    m.cambiar = ({ words: _, ...r }) => r;
    const app = await m.abrir();
    const id = await crear(app);
    const v = await terminar(app, id);
    expect(v.estado).toBe("completado");
    expect(v.avisos).toEqual(expect.arrayContaining([expect.stringContaining("no se pudo comprobar"), expect.stringContaining("aproximados")]));
    expect(cancionDe(app, id).partes.slice(0, 3).map((p) => texto(p.words))).toEqual(v.guion!.escenas.map((e) => e.voz));
  });
});

describe("la canción no se repite sin motivo", () => {
  it("al rehacer una escena", async () => {
    const m = motorCantor(), app = await m.abrir(), montajes = espiarMontaje(app);
    const id = await crear(app);
    const antes = await terminar(app, id);
    m.pedidos.length = 0;
    await app.json(`/api/videos/${id}/escenas/2/rehacer`, { que: "ambos" });
    const v = await terminar(app, id);
    expect(v.estado).toBe("completado");
    expect(v.videoKey).not.toBe(antes.videoKey);
    expect(m.pedidos.filter((p) => !esRevision(p)).map((p) => p.kind)).toEqual(["image", "video"]);
    expect(montajes[1]!.cancion).toEqual(montajes[0]!.cancion);
    expect(montajes[1]!.escenas.map((e) => e.seconds)).toEqual(montajes[0]!.escenas.map((e) => e.seconds));
  });

  it("al cancelar y reintentar", async () => {
    const m = motorCantor();
    m.retener = (p) => p.kind === "video";
    const app = await m.abrir();
    const id = await crear(app);
    await expect.poll(() => m.cuenta("video"), { timeout: 10_000 }).toBe(3);
    await app.json(`/api/videos/${id}/cancelar`, {});
    m.retener = () => false;
    expect((await terminar(app, id)).estado).toBe("cancelado");
    await app.json(`/api/videos/${id}/reintentar`, {});
    expect((await terminar(app, id)).estado).toBe("completado");
    expect(m.cuenta("music")).toBe(1);
  });

  it("al reiniciar mientras se crea", async () => {
    const dir = mkdtempSync(join(tmpdir(), "studio-t21-"));
    try {
      const m = motorCantor();
      m.retener = (p) => p.kind === "music";
      const a = await m.abrir(dir);
      const id = await crear(a);
      await expect.poll(() => m.cuenta("music"), { timeout: 10_000 }).toBe(1);
      await expect.poll(async () => ((await (await a.app.request(`/api/videos/${id}`)).json()) as VistaVideo).etiqueta).toBe("Creando la canción");
      // Hasta tener la canción no se gasta en imágenes.
      expect(m.cuenta("image")).toBe(0);
      await a.cerrar();
      m.retener = () => false;
      const b = await m.abrir(dir);
      expect((await terminar(b, id)).estado).toBe("completado");
      expect([m.cuenta("text"), m.cuenta("music"), m.cuenta("video")]).toEqual([1, 1, 3]);
      await b.cerrar();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("canciones que no sirven", () => {
  it("con otra letra se pide de nuevo; si no sale, falla sin gastar en imágenes y se puede reintentar", async () => {
    const m = motorCantor();
    m.cambiar = (r) => ({ ...r, words: r.words!.map((w, i) => ({ ...w, text: ["luna", "noche", "corazón", "distante", "silencio"][i % 5]! })) });
    const app = await m.abrir();
    const id = await crear(app);
    const v = await terminar(app, id);
    expect(v).toMatchObject({ estado: "fallido", etapa: "voz" });
    expect(v.error).toMatch(/^No se pudo crear la canción: .*no canta la letra pedida/);
    expect([m.cuenta("music"), m.cuenta("image")]).toEqual([3, 0]);
    m.cambiar = (r) => r;
    await app.json(`/api/videos/${id}/reintentar`, {});
    expect((await terminar(app, id)).estado).toBe("completado");
    expect([m.cuenta("text"), m.cuenta("music")]).toEqual([1, 4]);
  });

  it("una duración inutilizable se rechaza", async () => {
    const m = motorCantor();
    m.escala = 0.2;
    const app = await m.abrir();
    expect((await terminar(app, await crear(app))).error).toMatch(/dura \d+ s y se pidieron unos \d+ s/);
  });
});

describe("motor que no canta", () => {
  const error = async (r: Response) => { expect(r.status).toBe(400); return ((await r.json()) as { error: string }).error; };

  it("sin música se bloquea antes de empezar, y las demás temáticas siguen", async () => {
    const m = motorCantor();
    m.kinds = ["text", "image", "video", "voice"];
    const app = await m.abrir();
    expect(await error(await pedir(app))).toMatch(/«Anuncio con coro» necesita una canción\. .*Cantor no genera música/);
    expect(m.pedidos).toEqual([]);
    expect((await pedir(app, { tematica: "crochet" })).status).toBe(201);
  });

  it("no hace falta que tenga voz", async () => {
    const m = motorCantor();
    m.kinds = ["text", "image", "video", "music"];
    const app = await m.abrir();
    expect((await terminar(app, await crear(app))).estado).toBe("completado");
    expect(await error(await pedir(app, { tematica: "crochet" }))).toContain("voz");
  });

  it("si responde que no puede, se recuerda y se puede volver a probar", async () => {
    const m = motorCantor();
    m.fallo = "unsupported: music: no singing tool";
    const app = await m.abrir();
    const id = await crear(app);
    const v = await terminar(app, id);
    expect(v.error).toMatch(/Cantor respondió que no puede crear canciones.*no singing tool/);
    expect([m.cuenta("music"), m.cuenta("image")]).toEqual([1, 0]);

    m.pedidos.length = 0;
    expect(await error(await pedir(app))).toMatch(/no puede crear canciones.*Reintentar/);
    expect(m.pedidos).toEqual([]);

    // Reintentar prueba otra vez; si ya puede, los pedidos nuevos vuelven a entrar.
    m.fallo = null;
    await app.json(`/api/videos/${id}/reintentar`, {});
    expect((await terminar(app, id)).estado).toBe("completado");
    expect((await pedir(app)).status).toBe(201);
  });

  it("el bloqueo caduca solo", async () => {
    const m = motorCantor(), app = await m.abrir();
    const anotar = (at: number) => app.ctx.db.prepare("INSERT OR REPLACE INTO motores_sin_canto VALUES ('cantor', ?)").run(at);
    anotar(Date.now() - 3_600_000);
    await error(await pedir(app));
    anotar(Date.now() - 25 * 3_600_000);
    expect((await pedir(app)).status).toBe(201);
  });
});
