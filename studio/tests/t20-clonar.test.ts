import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
// Primero las respuestas de los módulos: la última registrada es la que manda.
import "../src/server/clone/mock.ts";
import "../src/server/script/mock.ts";
import { TAREA_ANALISIS } from "../src/server/clone/analizar.ts";
import { compararGuion, limpiarAnalisis, limpiarTexto, repeticiones } from "../src/server/clone/copias.ts";
import { Analisis, type VistaReferencia } from "../src/server/clone/esquema.ts";
import { medir, momentosDe, planosDe } from "../src/server/clone/medir.ts";
import { paraProducir, planear } from "../src/server/clone/plan.ts";
import { registrarRespuestaMock, respuestaRegistrada } from "../src/server/engines/mock/respuestas.ts";
import { leerBloque } from "../src/server/script/pedir.ts";
import { TAREA } from "../src/server/script/prompts.ts";
import type { VistaVideo } from "../src/server/v1/tipos.ts";
import type { Motor, PedidoTexto } from "../src/shared/engine.ts";
import { Brief, Guion, PedidoV1 } from "../src/shared/schemas.ts";
import { armarPedido, combinar, elegidas, VACIO, type Borrador } from "../src/web/v1/borrador.ts";
import { cargarCatalogo } from "../src/server/catalog/module.ts";
import ejemplo from "./fixtures/guion-licuamas.json" with { type: "json" };
import { appDePrueba } from "./helpers.ts";

const env = { ENGINE_POLL_MS: "10", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320" };
const brief = Brief.parse({
  marca: "Licuamás", queVende: "Licuadora portátil que se carga por USB-C", publico: "Personas que trabajan fuera de casa",
  dolor: "Salen sin desayunar porque no tienen tiempo", oferta: "Envío gratis en Lima", pais: "PE",
});
const FRASES = ["Yo barría tres veces y el piso seguía igual.", "Con Trapex el polvo ya no tiene dónde esconderse."];

/** Todo lo que se señala, impida o no. */
const copiasDelGuion = (...a: Parameters<typeof compararGuion>) => { const { graves, dudas } = compararGuion(...a); return [...graves, ...dudas]; };

let dir: string;
const ff = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
const ruta = (n: string) => join(dir, n);
const COLORES = ["red", "blue", "green", "yellow", "white", "black", "purple", "orange"];
/** Un color por escena, con un tono de fondo si se pide. */
function crearVideo(nombre: string, segundos: number[], { tono = true, extra = [] as string[] } = {}) {
  const v = segundos.map((s, i) => ["-f", "lavfi", "-i", `color=${COLORES[i % COLORES.length]}:s=90x160:r=10:d=${s}`]).flat();
  const total = segundos.reduce((a, b) => a + b, 0);
  ff(...v, ...(tono ? ["-f", "lavfi", "-i", `sine=300:d=${total}`] : []), "-filter_complex", `${segundos.map((_, i) => `[${i}:v]`).join("")}concat=n=${segundos.length}:v=1[v]`,
    "-map", "[v]", ...(tono ? ["-map", `${segundos.length}:a`] : []), "-pix_fmt", "yuv420p", ...extra, ruta(nombre));
  return readFileSync(ruta(nombre));
}
let normal: Buffer;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "t20-"));
  normal = crearVideo("normal.mp4", [2, 3, 4, 3]);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const quitar: (() => void)[] = [];
afterEach(() => { for (const q of quitar.splice(0)) q(); });
/** Cambia la respuesta de una tarea y guarda los pedidos. */
function responder(tarea: string, cambiar: (json: any, n: number) => unknown = (j) => j) {
  const pedidos: PedidoTexto[] = [];
  // La respuesta normal se obtiene de la registrada por el módulo.
  let dentro = false;
  quitar.push(registrarRespuestaMock((p) => !dentro && p.prompt.startsWith(tarea), async (p) => {
    pedidos.push(p);
    dentro = true;
    try { return cambiar(structuredClone((await respuestaRegistrada(p))!.valor), pedidos.length); } finally { dentro = false; }
  }));
  return pedidos;
}

type App = Awaited<ReturnType<typeof appDePrueba>>;
async function abrir(extra: Record<string, string> = {}, carpeta?: string) {
  const app = await appDePrueba({ ...env, ...extra }, carpeta);
  app.start();
  return app;
}
async function subir(app: App, datos: Buffer) {
  const r = await app.app.request("/api/files", { method: "POST", body: new Uint8Array(datos) });
  return { status: r.status, body: await r.json() as any };
}
const pedir = async (app: App, datos: Buffer) => {
  const { body } = await subir(app, datos);
  const r = await app.json("/api/referencias", { key: body.key });
  expect(r.status).toBe(202);
  return (await r.json()) as VistaReferencia;
};
const ver = async (app: App, id: string) => (await (await app.app.request(`/api/referencias/${id}`)).json()) as VistaReferencia;
async function analizar(app: App, datos: Buffer) {
  const { id } = await pedir(app, datos);
  await app.ctx.queue.idle(`referencia-${id}`);
  return ver(app, id);
}
async function crear(app: App, r: VistaReferencia, item: object = {}) {
  const { key, plan } = r.resultado!;
  const res = await app.json("/api/videos", { brief, carrito: [{ tematica: "clonar", referencia: key, clips: plan.clips, ...item }] });
  expect(res.status).toBe(201);
  const { videos } = await res.json() as { videos: { id: string }[] };
  await app.ctx.queue.idle(videos[0]!.id);
  return (await (await app.app.request(`/api/videos/${videos[0]!.id}`)).json()) as VistaVideo;
}

describe("análisis", () => {
  it("cumple el esquema, mide los cortes y no guarda nada del original para producir", async () => {
    const pedidos = responder(TAREA_ANALISIS, (j) => ({ ...j, gancho: `Alguien de Trapex dice «${FRASES[0]}» y sorprende`, tono: "Como los anuncios de TRAPEX" }));
    const app = await abrir();
    const v = await analizar(app, normal);
    expect(v.error).toBeNull();
    const r = v.resultado!;
    expect(Analisis.parse(r.analisis)).toEqual(r.analisis);
    expect(r).toMatchObject({ cortes: 3, voz: "analizada", frases: 2 });
    expect(r.duracion).toBeCloseTo(12, 0);
    expect(r.analisis.escenas.map((e) => Math.round(e.segundos))).toEqual([2, 3, 4, 3]);
    expect(r.analisis.escenas.map((e) => Math.round(e.inicio))).toEqual([0, 2, 5, 9]);

    // Un solo pedido, con pocos cuadros y el sonido.
    expect(pedidos).toHaveLength(1);
    const tipos = await Promise.all(pedidos[0]!.inputs!.map(async (e) => { expect(e.role).toBe("media"); return e.key.split(".").at(-1); }));
    expect(tipos.filter((t) => t === "jpg").length).toBeLessThanOrEqual(8);
    expect(tipos.at(-1)).toBe("mp3");
    expect(r.cuadros).toHaveLength(tipos.length - 1);
    for (const c of r.cuadros) expect((await app.ctx.storage.head(c.key))!.contentType).toBe("image/jpeg");
    expect(await app.ctx.storage.head(pedidos[0]!.inputs!.at(-1)!.key)).toBeNull();

    const archivo = new TextDecoder().decode(await app.ctx.storage.get(r.key));
    expect(archivo).not.toMatch(/trapex|barría|esconderse/i);
    expect(r.analisis.gancho).toBe("Alguien de la marca dice y sorprende");
  });

  it("el mismo archivo no se analiza dos veces, tampoco si se sube a la vez", async () => {
    const pedidos = responder(TAREA_ANALISIS);
    const app = await abrir();
    const [a, b] = await Promise.all([pedir(app, normal), pedir(app, normal)]);
    expect(a.id).toBe(b.id);
    await app.ctx.queue.idle(`referencia-${a.id}`);
    const otra = await pedir(app, normal);
    expect(otra).toMatchObject({ id: a.id, estado: "listo" });
    expect(pedidos).toHaveLength(1);
  });

  it("tras un reinicio continúa el mismo pedido sin medir ni pedir otra vez", async () => {
    const carpeta = mkdtempSync(join(tmpdir(), "t20-app-"));
    try {
      let iniciados = 0, retener = true;
      const consultados = new Set<string>();
      const conectar = (app: App) => {
        const mock = app.ctx.engines.resolve("text", "mock");
        app.ctx.engines.register({
          ...mock, id: "espia",
          start: (p, s) => { iniciados++; return mock.start(p, s); },
          poll: async (id, p) => { consultados.add(id); return retener ? { status: "running" } : mock.poll(id, p); },
        } satisfies Motor);
      };
      const app = await appDePrueba({ ...env, MOTOR: "espia" }, carpeta);
      conectar(app); app.start();
      const { id } = await pedir(app, normal);
      await expect.poll(() => consultados.size, { timeout: 10_000 }).toBe(1);
      const antes = app.ctx.queue.group(`referencia-${id}`)[0]!.state as any;
      await app.cerrar();

      retener = false;
      const otra = await appDePrueba({ ...env, MOTOR: "espia" }, carpeta);
      conectar(otra); otra.start();
      await otra.ctx.queue.idle(`referencia-${id}`);
      const v = await ver(otra, id);
      expect(v.estado).toBe("listo");
      expect(v.resultado!.cuadros).toEqual(antes.medidas.cuadros);
      expect([iniciados, consultados.size]).toEqual([1, 1]);
      await otra.cerrar();
    } finally { rmSync(carpeta, { recursive: true, force: true }); }
  });

  it.each([
    ["sin pista de audio", () => crearVideo("mudo.mp4", [2, 3], { tono: false })],
    ["con audio en silencio", () => {
      ff("-i", ruta("normal.mp4"), "-af", "volume=0", "-c:v", "copy", ruta("callado.mp4"));
      return readFileSync(ruta("callado.mp4"));
    }],
  ])("un video %s se analiza por sus imágenes", async (_, hacer) => {
    const pedidos = responder(TAREA_ANALISIS);
    const app = await abrir();
    const v = await analizar(app, hacer());
    expect(v.resultado).toMatchObject({ voz: "sin-audio", frases: 0 });
    expect(pedidos[0]!.inputs!.every((e) => e.key.endsWith(".jpg"))).toBe(true);
    expect(pedidos[0]!.prompt).toContain("no trae sonido");
  });

  it("si el motor no puede escuchar, usa las imágenes y lo dice", async () => {
    const pedidos: PedidoTexto[] = [];
    const app = await appDePrueba({ ...env, MOTOR: "sordo" });
    const mock = app.ctx.engines.resolve("text", "mock");
    app.ctx.engines.register({
      ...mock, id: "sordo",
      async start(p, s) { pedidos.push(p as PedidoTexto); return p.inputs!.some((e) => e.key.endsWith(".mp3")) ? { externalId: "sordo" } : mock.start(p, s); },
      poll: async (id, p) => (id === "sordo" ? { status: "failed", error: "unsupported: text: cannot listen to audio", retryable: false } : mock.poll(id, p)),
    } satisfies Motor);
    app.start();
    expect((await analizar(app, normal)).resultado).toMatchObject({ voz: "no-escuchada", frases: 0 });
    expect(pedidos).toHaveLength(2);

    // También puede responder y avisar que no oyó.
    const otra = await abrir();
    responder(TAREA_ANALISIS, (j) => ({ ...j, seEscucho: false, ajeno: { ...j.ajeno, frases: [] } }));
    expect((await analizar(otra, normal)).resultado!.voz).toBe("no-escuchada");
  });

  it("un esquema mal cumplido no se confunde con un motor que no oye", async () => {
    const pedidos = responder(TAREA_ANALISIS, (j) => { delete j.seEscucho; return j; });
    const app = await abrir();
    const v = await analizar(app, normal);
    expect(v).toMatchObject({ estado: "fallido", error: expect.stringContaining("seEscucho") });
    expect(pedidos).toHaveLength(2);
    expect(pedidos.every((p) => p.inputs!.at(-1)!.key.endsWith(".mp3"))).toBe(true);
    // Lo que se sacó del video no queda guardado.
    for (const { key } of pedidos[0]!.inputs!) expect(await app.ctx.storage.head(key), key).toBeNull();
  });

  it("recorta los textos largos en vez de repetir el pedido", async () => {
    const pedidos = responder(TAREA_ANALISIS, (j) => { j.tono = "muy cercano ".repeat(60); j.escenas[0].queSeVe = "x".repeat(900); return j; });
    const { analisis } = (await analizar(await abrir(), normal)).resultado!;
    expect(pedidos).toHaveLength(1);
    expect(analisis.tono.length).toBeLessThanOrEqual(400);
    expect(analisis.tono).toMatch(/^muy cercano .*(muy|cercano)$/);
    expect(analisis.escenas[0]!.queSeVe).toHaveLength(400);
  });

  it("con el sonido dañado sigue sin él y avisa", async () => {
    const pedidos = responder(TAREA_ANALISIS);
    ff("-i", ruta("normal.mp4"), "-c", "copy", ruta("malo.mp4"));
    const datos = readFileSync(ruta("malo.mp4"));
    // Un códec que nadie conoce: la pista existe pero no se puede abrir.
    datos.write("zzzz", datos.indexOf("mp4a"));
    datos.write("zzzz", datos.indexOf("esds"));
    const { resultado: r } = await analizar(await abrir(), datos);
    expect(r).toMatchObject({ voz: "no-escuchada", avisos: [expect.stringContaining("sonido")] });
    expect(pedidos[0]!.inputs!.every((e) => e.key.endsWith(".jpg"))).toBe(true);
  });

  it("de un archivo cortado analiza lo que se ve y avisa", async () => {
    const largo = crearVideo("entero.mp4", [4, 4, 4], { extra: ["-movflags", "faststart", "-g", "5"] });
    const v = await analizar(await abrir(), largo.subarray(0, Math.floor(largo.length * 0.75)));
    expect(v.error).toBeNull();
    expect(v.resultado!.avisos).toEqual([expect.stringContaining("incompleto")]);
    expect(v.resultado!.duracion).toBeLessThan(11);
  });

  it("mide un video a la vez y saca los cuadros de uno en uno", async () => {
    const app = await abrir();
    const { storage } = app.ctx;
    // Cada medición guarda desde su propia carpeta temporal: si van por turnos, no se mezclan.
    const carpetas: string[] = [];
    const put = storage.put.bind(storage);
    const archivos = await Promise.all([normal, crearVideo("otro.mp4", [3, 3])].map(async (d) => (await subir(app, d)).body.key as string));
    storage.put = async (k, d, t) => {
      if ("path" in d && d.path.includes("studio-clon-")) carpetas.push(dirname(d.path));
      await new Promise((ok) => setTimeout(ok, 30));
      return put(k, d, t);
    };
    const ids = await Promise.all(archivos.map(async (key) => ((await (await app.json("/api/referencias", { key })).json()) as VistaReferencia).id));
    await Promise.all(ids.map((id) => app.ctx.queue.idle(`referencia-${id}`)));
    for (const id of ids) expect((await ver(app, id)).estado).toBe("listo");
    expect(carpetas.filter((c, i) => c !== carpetas[i - 1])).toHaveLength(2);

    let juntos = 0, maximo = 0, n = 0;
    const lento = { nuevaClave: (e: string) => `${n++}.${e}`, delete: async () => {}, put: async () => { maximo = Math.max(maximo, ++juntos); await new Promise((ok) => setTimeout(ok, 5)); juntos--; } };
    await medir(lento as any, ruta("normal.mp4"), new AbortController().signal);
    expect([n > 3, maximo]).toEqual([true, 1]);
  });

  it("un video de teléfono girado se ve derecho", async () => {
    ff("-display_rotation", "90", "-i", ruta("normal.mp4"), "-c", "copy", "-f", "mov", ruta("girado.mov"));
    const app = await abrir();
    const v = await analizar(app, readFileSync(ruta("girado.mov")));
    const foto = await app.ctx.storage.local(v.resultado!.cuadros[0]!.key);
    const [ancho, alto] = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", foto], { encoding: "utf8" }).trim().split(",").map(Number);
    // El original es de 90x160; con la marca de giro se ve a lo ancho.
    expect([ancho, alto]).toEqual([160, 90]);
  });

  it("acepta WebM", async () => {
    const app = await abrir();
    expect((await analizar(app, crearVideo("a.webm", [2, 3], { extra: ["-c:v", "libvpx", "-c:a", "libopus"] }))).estado).toBe("listo");
  });

  it("las correcciones se guardan con otra clave, limpias, y recalculan el video", async () => {
    const app = await abrir();
    const v = await analizar(app, normal);
    const { analisis, key } = v.resultado!;
    const cambiado = { ...analisis, tono: "Serio, como Trapex", escenas: analisis.escenas.slice(0, 2) };
    const r = await (await app.json(`/api/referencias/${v.id}`, cambiado, "PUT")).json() as VistaReferencia;
    expect(r.resultado!.key).not.toBe(key);
    expect(r.resultado!.analisis).toMatchObject({ tono: "Serio, como la marca", escenas: [{}, { inicio: 2 }] });
    expect(r.resultado!.plan).toEqual(planear(cambiado.escenas));
    // Sin cambios no se crea otra versión, y volver a subirlo conserva la corrección.
    const igual = await (await app.json(`/api/referencias/${v.id}`, r.resultado!.analisis, "PUT")).json() as VistaReferencia;
    expect(igual.resultado!.key).toBe(r.resultado!.key);
    expect((await pedir(app, normal)).resultado!.key).toBe(r.resultado!.key);
    expect(await app.ctx.storage.head(key)).not.toBeNull();
    expect((await app.json(`/api/referencias/${v.id}`, { ...analisis, escenas: [] }, "PUT")).status).toBe(400);
  });
});

describe("rechazos", () => {
  it("dice qué pasa con lo que no sirve", async () => {
    const app = await abrir();
    expect((await subir(app, Buffer.from("esto no es un video, es un texto cualquiera"))).status).toBe(415);
    ff("-f", "lavfi", "-i", "sine=300:d=5", ruta("voz.mp3"));
    const { body: audio } = await subir(app, readFileSync(ruta("voz.mp3")));
    const r = await app.json("/api/referencias", { key: audio.key });
    expect([r.status, (await r.json() as any).error]).toEqual([415, "Ese archivo no es un video. Usa MP4, MOV o WebM."]);
    expect((await app.json("/api/referencias", { key: "nada.mp4" })).status).toBe(400);
    expect((await app.app.request("/api/referencias/nada")).status).toBe(404);

    expect((await analizar(app, crearVideo("corto.mp4", [1, 1]))).error).toContain("muy corto");
    ff("-f", "lavfi", "-i", "color=red:s=32x32:r=1:d=200", "-pix_fmt", "yuv420p", ruta("largo.mp4"));
    expect((await analizar(app, readFileSync(ruta("largo.mp4")))).error).toContain("dura 3 min 20 s. Recórtalo a 3 minutos");
    const roto = Buffer.from(normal);
    roto.fill(0, 300);
    const { body } = await subir(app, roto);
    if (body.key) {
      const { id } = await (await app.json("/api/referencias", { key: body.key })).json() as VistaReferencia;
      await app.ctx.queue.idle(`referencia-${id}`);
      expect((await ver(app, id)).error).toContain("No se pudo abrir el video");
    }
  });

  it("un análisis fallido se puede repetir", async () => {
    const app = await appDePrueba({ ...env, MOTOR: "roto" });
    const mock = app.ctx.engines.resolve("text", "mock");
    let roto = true;
    app.ctx.engines.register({ ...mock, id: "roto", poll: async (id, p) => (roto ? { status: "failed", error: "refused: no", retryable: false } : mock.poll(id, p)) } satisfies Motor);
    app.start();
    const v = await analizar(app, normal);
    expect(v).toMatchObject({ estado: "fallido", error: expect.stringContaining("refused") });
    roto = false;
    await app.json("/api/referencias", { key: v.video });
    await app.ctx.queue.idle(`referencia-${v.id}`);
    expect((await ver(app, v.id)).estado).toBe("listo");
  });
});

describe("planificación", () => {
  const de = (...segundos: number[]) => planear(segundos.map((s) => ({ segundos: s })));
  it("sigue al anuncio dentro de los límites y resume los largos", () => {
    expect(de(4, 5, 4, 5, 4)).toEqual({ clips: 5, segundosPorEscena: 3.4, segundos: 22 });
    expect(de(1, 1, 1, 1, 1)).toEqual({ clips: 3, segundosPorEscena: 3, segundos: 14 });
    expect(de(30)).toEqual({ clips: 5, segundosPorEscena: 5, segundos: 30 });
    const largo = de(...Array(15).fill(12));
    expect(largo.clips).toBe(15);
    expect(largo.segundos).toBeLessThanOrEqual(61);
  });
  it("elige pocos cuadros repartidos y descarta destellos", () => {
    expect(planosDe([2, 2.1, 5, 9.9], 10)).toEqual([{ inicio: 0, fin: 2 }, { inicio: 2, fin: 5 }, { inicio: 5, fin: 10 }]);
    expect(momentosDe([{ inicio: 0, fin: 10 }]).length).toBeGreaterThan(3);
    const muchos = momentosDe(planosDe(Array.from({ length: 59 }, (_, i) => i + 1), 60));
    expect(muchos).toHaveLength(8);
    expect([muchos[0], muchos.at(-1)]).toEqual([0.5, 59.5]);
  });
  it("empieza en gancho y termina en oferta, y quien habla sale del anuncio", () => {
    const escena = { objetivo: "producto" as const, inicio: 0, segundos: 4, encuadre: "", movimiento: "", queSeVe: "" };
    const p = paraProducir({ formato: "f", gancho: "g", ritmo: "", tono: "", estiloVisual: "", voz: "personas", llamado: "comprar", escenas: [escena, escena, escena] });
    expect(p.estructura.map((e) => e.objetivo)).toEqual(["gancho", "producto", "oferta"]);
    expect(p.tipoEscena).toBe("dialogo");
  });
});

describe("copias", () => {
  const copia = (t: string, frases = FRASES, b?: Brief) => repeticiones(t, { frases }, b ? Object.values(b).flat().filter((x) => typeof x === "string") : []).map((c) => c.texto);
  it("encuentra frases repetidas aunque cambien signos, tildes o mayúsculas", () => {
    expect(copia("Mira: YO BARRIA tres veces, y el piso seguia igual…")).toEqual(["YO BARRIA tres veces, y el piso seguia igual"]);
    expect(copia("El polvo ya no tiene dónde esconderse en tu sala")).toHaveLength(1);
    // Una frase corta entera también es del anuncio.
    expect(copia("Barre, aspira y trapea.", ["Barre, aspira y trapea."])).toHaveLength(1);
  });
  it("permite expresiones comunes y las palabras de la propia ficha", () => {
    for (const t of ["Pide el tuyo hoy mismo", "Escríbenos por WhatsApp y pide el tuyo hoy", "Lo que tienes que saber"]) expect(copia(t, [`${t} mismo.`])).toEqual([]);
    expect(copia("Salen sin desayunar porque no tienen tiempo", ["Salen sin desayunar porque no tienen tiempo."])).toHaveLength(1);
    expect(copia("Salen sin desayunar porque no tienen tiempo", ["Salen sin desayunar porque no tienen tiempo."], brief)).toEqual([]);
    expect(copia("Tu licuadora mezcla la fruta en la oficina")).toEqual([]);
  });
  it("quita marcas y nombres sin tocar palabras comunes", () => {
    const ajeno = { marcas: ["Sol", "Trapex Pro"], personas: ["Ana Ruiz", "una mujer joven"], frases: [], lemas: [] };
    expect(limpiarTexto("Ana Ruiz, una mujer joven, usa Trapex Pro bajo la luz del sol junto a un cartel de Sol", ajeno))
      .toBe("la persona, una mujer joven, usa la marca bajo la luz del sol junto a un cartel de la marca");
  });
  it("señala frases, marca y personas en cualquier parte del guion", () => {
    const g = Guion.parse(structuredClone(ejemplo));
    const ajeno = { marcas: ["Trapex", "WhatsApp"], personas: ["Ana", "@anaruiz"], frases: FRASES, lemas: [] };
    const propio = Brief.parse({ ...brief, marca: g.titulo });
    expect(copiasDelGuion(g, ajeno, propio)).toEqual([]);
    g.escenas[1]!.queSeVe += " Un cartel de Trapex.";
    g.copy.textoPrincipal += ` ${FRASES[1]}`;
    g.escenas[0]!.voz = "Yo barría tres veces"; g.escenas[1]!.voz = "y el piso seguía igual";
    const avisos = copiasDelGuion(g, ajeno, propio).join("\n");
    expect(avisos).toContain("Texto del anuncio: repite");
    expect(avisos).toContain("Imagen 2: nombra a «Trapex»");
    // Clonar un anuncio propio: la marca es de quien pide.
    expect(copiasDelGuion(g, { ...ajeno, frases: [] }, Brief.parse({ ...brief, marca: "Trapex" }))).toEqual([]);
  });
  it("detecta una frase repartida entre dos escenas", () => {
    const g = Guion.parse(structuredClone(ejemplo));
    g.escenas[0]!.voz = "El polvo ya no"; g.escenas[1]!.voz = "tiene dónde esconderse";
    expect(copiasDelGuion(g, { marcas: [], personas: [], frases: FRASES, lemas: [] }, brief)[0]).toMatch(/^Escenas seguidas: repite/);
  });
  it("deja pasar las frases de venta de cualquier anuncio", () => {
    for (const t of ["Haz tu pedido por WhatsApp hoy mismo.", "Paga al recibir en la puerta de tu casa.", "Envío gratis a todo el Perú y pagas al recibir.", "Últimas unidades disponibles.",
      "¡Stock limitado, no te quedes sin el tuyo!", "Mándanos un mensaje y te asesoramos.", "Haz clic en el enlace de abajo y pide el tuyo.", "Aprovecha el cincuenta por ciento de descuento.",
      "Fácil, rápido y seguro.", "Fácil de usar y fácil de limpiar.", "¿Te pasa que nunca tienes tiempo para nada?", "Escríbenos y te lo llevamos a tu casa.", "Pide el tuyo antes de que se acabe.",
      "Compra dos y llévate el tercero gratis.", "Calidad garantizada al mejor precio.", "Te cambia la vida, en serio.", "Síguenos en Instagram para más.", "Hecho en Perú con amor.",
      "Llega a tu casa en veinticuatro horas.", "Se carga por USB y la llevas a todas partes.", "Visita nuestra tienda del centro."]) expect(copia(`Hola. ${t} Gracias.`, [t]), t).toEqual([]);
  });
  it("reconoce lemas y frases con una o dos palabras cambiadas", () => {
    const con = (t: string, original: string, lemas: string[] = []) => repeticiones(`Hola. ${t}`, { frases: [original], lemas });
    for (const t of ["Porque tú lo vales.", "Piensa diferente.", "Te lo mereces todo.", "Destapa la felicidad."]) {
      expect(con(t, t), t).toMatchObject([{ clara: false }]);
      expect(con(t, t, [t]), t).toMatchObject([{ clara: true }]);
    }
    for (const t of ["Yo barría cuatro veces y el suelo seguía igual.", "Yo barría 3 veces y el piso estaba igual."]) expect(con(t, FRASES[0]!), t).toMatchObject([{ clara: true }]);
    expect(con("Con Licuamás el polvo ya no tiene dónde esconderse.", FRASES[1]!)).toHaveLength(1);
    expect(con("Dejé de comer afuera en treinta días.", "Dejé de comer afuera en 30 días.")).toHaveLength(1);
  });
  it("reconoce la marca sin tilde, unida, en un enlace o con #, y no la confunde con palabras corrientes", () => {
    const limpiar = (marca: string, t: string) => limpiarTexto(t, { marcas: [marca], personas: [], frases: [], lemas: [] });
    for (const [marca, t, limpio] of [
      ["Nescafé", "toma Nescafe frío", "toma la marca frío"], ["Trapex", "visita www.trapex.com/oferta hoy", "visita www.la marca hoy"], ["Trapex", "usa #trapex", "usa la marca"],
      ["Trapex", "un frasco trapex", "un frasco la marca"], ["Coca-Cola", "una Coca Cola y una CocaCola", "una la marca y una la marca"], ["Coca Cola", "una coca-cola", "una la marca"],
    ] as const) {
      expect(limpiar(marca, t)).toBe(limpio);
      const g = Guion.parse(structuredClone(ejemplo));
      g.copy.textoPrincipal += ` ${t}`;
      expect(compararGuion(g, { marcas: [marca], personas: [], frases: [], lemas: [] }, brief).graves, t).toHaveLength(1);
    }
    expect(limpiar("Vida", "cambia tu vida")).toBe("cambia tu vida");
    expect(limpiar("Trapex", "un trapecista")).toBe("un trapecista");
  });
  it("lo que escribió la persona es suyo, pero prohibir una marca no la permite", () => {
    const g = Guion.parse(structuredClone(ejemplo));
    g.escenas[0]!.voz = FRASES[0]!;
    const ajeno = { marcas: ["Trapex"], personas: [], frases: FRASES, lemas: [] };
    expect(compararGuion(g, ajeno, brief).graves).toHaveLength(1);
    expect(compararGuion(g, ajeno, brief, [FRASES[0]!])).toEqual({ graves: [], dudas: [] });
    g.escenas[0]!.voz = "Mejor que Trapex.";
    expect(compararGuion(g, ajeno, { ...brief, prohibido: "Trapex" }, ["No menciones a Trapex."]).graves).toHaveLength(1);
  });
  it("busca frases en las imágenes, la oferta y los textos del anuncio", () => {
    const ajeno = { marcas: [], personas: [], frases: FRASES, lemas: [] };
    for (const poner of [(g: Guion) => { g.escenas[1]!.queSeVe = `Un cartel dice «${FRASES[0]}»`; }, (g: Guion) => { g.cierre.oferta = FRASES[0]!; }, (g: Guion) => { g.copy.mensajePrecargado = FRASES[0]!; }]) {
      const g = Guion.parse(structuredClone(ejemplo));
      poner(g);
      expect(compararGuion(g, ajeno, brief).graves).toHaveLength(1);
    }
  });
  it("limpiar un análisis conserva su forma", () => {
    const a = { formato: "", gancho: FRASES[0]!, ritmo: "", tono: "", estiloVisual: "", voz: "narrador" as const, llamado: "comprar" as const,
      escenas: [{ objetivo: "gancho" as const, inicio: 0, segundos: 3, encuadre: "", movimiento: "", queSeVe: "Trapex" }] };
    expect(Analisis.parse(limpiarAnalisis(a, { marcas: ["Trapex"], personas: [], frases: FRASES, lemas: [] })).escenas[0]!.queSeVe).toBe("la marca");
  });
});

describe("producción", () => {
  it("del anuncio al video terminado, con su estructura y sin sus frases", async () => {
    const guiones = responder(TAREA.guion);
    const app = await abrir();
    const r = await analizar(app, normal);
    const v = await crear(app, r);
    expect(v).toMatchObject({ estado: "completado", avisos: [] });
    expect(v.guion!.escenas).toHaveLength(r.resultado!.plan.clips);
    expect((await app.ctx.storage.head(v.videoKey!))!.contentType).toBe("video/mp4");
    const { prompt } = guiones[0]!;
    expect(prompt).not.toMatch(/trapex|barría|esconderse/i);
    expect(leerBloque<any[]>(prompt, "escenas")![0].instruccion).toContain("primer plano a la altura de los ojos");
    expect(leerBloque<any>(prompt, "referencia").tono).toBe(r.resultado!.analisis.tono);
    expect(prompt).toContain(`Cada escena dura ${String(r.resultado!.plan.segundosPorEscena).replace(".", ",")} s`);
    // Borrar el video no borra el análisis.
    await app.app.request(`/api/videos/${v.id}`, { method: "DELETE" });
    expect(await app.ctx.storage.head(r.resultado!.key)).not.toBeNull();
  });

  it("si el guion repite una frase se corrige", async () => {
    const guiones = responder(TAREA.guion, (g, n) => { if (n === 1) g.escenas[0].voz = FRASES[0]; return g; });
    const app = await abrir();
    const v = await crear(app, await analizar(app, normal));
    expect(guiones).toHaveLength(2);
    expect(guiones[1]!.prompt).toContain("Escena 1: repite «Yo barría tres veces y el piso seguía igual»");
    expect(v.estado).toBe("completado");
    expect(JSON.stringify(v.guion)).not.toContain("barría");
  });

  it("si insiste en copiar, no se produce", async () => {
    const guiones = responder(TAREA.guion, (g) => { g.escenas[0].voz = FRASES[0]; return g; });
    const app = await abrir();
    const v = await crear(app, await analizar(app, normal));
    expect(guiones).toHaveLength(2);
    expect(v).toMatchObject({ estado: "fallido", etapa: "guion", error: expect.stringContaining("anuncio de referencia") });
  });

  it("un parecido dudoso queda como aviso y el gancho elegido no cuenta", async () => {
    responder(TAREA_ANALISIS, (j) => { j.ajeno.frases.push("Piensa diferente."); return j; });
    const guiones = responder(TAREA.guion, (g) => { g.escenas[0].voz = "Piensa diferente. " + g.escenas[0].voz; return g; });
    const app = await abrir();
    const r = await analizar(app, normal);
    const v = await crear(app, r);
    expect(v.estado).toBe("completado");
    expect(v.avisos.join()).toContain("repite «Piensa diferente»");
    expect(guiones).toHaveLength(2);
    const propio = await crear(app, r, { angulos: [{ nombre: "Otro", gancho: "Piensa diferente." }] });
    expect(propio.avisos.join()).not.toContain("Piensa diferente");
  });

  it("con guion propio también sigue los planos del anuncio", async () => {
    const guiones = responder(TAREA.propio);
    const app = await abrir();
    const v = await crear(app, await analizar(app, normal), { guionPropio: "Sales sin desayunar.\n\nLicuamás mezcla en segundos.\n\nPide la tuya." });
    expect(v.estado).toBe("completado");
    expect(guiones[0]!.prompt).toContain("primer plano a la altura de los ojos");
  });

  it("un archivo que no es un análisis falla con un motivo claro", async () => {
    const app = await abrir();
    const { body } = await subir(app, normal);
    const res = await app.json("/api/videos", { brief, carrito: [{ tematica: "clonar", referencia: body.key }] });
    const { videos: [v] } = await res.json() as any;
    await app.ctx.queue.idle(v.id);
    expect((await (await app.app.request(`/api/videos/${v.id}`)).json() as VistaVideo).error).toContain("no es el análisis de un anuncio");
  });
});

it("el asistente pide con la referencia y olvida la temática si no la hay", () => {
  const cat = cargarCatalogo();
  const b: Borrador = {
    ...VACIO, ...brief, beneficios: "", tematicas: ["clonar", "crochet"], referencia: { id: "r", key: "a.json", nombre: "Demostración", clips: 7, segundos: 33 },
    angulos: [{ id: "a", elegido: true, nombre: "A", gancho: "G", motivacion: "", situacion: "" }],
  };
  const { carrito } = PedidoV1.parse(armarPedido(combinar(JSON.parse(JSON.stringify(b))), cat));
  expect(carrito.find((i) => i.tematica === "clonar")).toMatchObject({ referencia: "a.json", clips: 7 });
  expect(carrito.find((i) => i.tematica === "crochet")!.referencia).toBeUndefined();
  expect(elegidas({ ...b, referencia: null }, cat).map((t) => t.id)).toEqual(["crochet"]);
});
