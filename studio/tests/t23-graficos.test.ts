import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ffmpeg } from "../src/server/montage/ffmpeg.ts";
import { dibujarPuntos } from "../src/server/montage/dibujo.ts";
import { TAREA_REVISION } from "../src/server/review/imagen.ts";
import { grupoDe } from "../src/server/v2/avatar/servicio.ts";
import { conLimite } from "../src/server/v2/graphics/archivos.ts";
import { conGrabacion } from "../src/server/v2/graphics/app.ts";
import { clipDeCelular, leerGrabacion, medidasCelular, repartirGrabacion } from "../src/server/v2/graphics/celular.ts";
import { dibujarExplicado } from "../src/server/v2/graphics/explicado.ts";
import { ICONOS } from "../src/server/v2/graphics/figuras.ts";
import { prepararFoto } from "../src/server/v2/graphics/foto.ts";
import { dibujarHistoria } from "../src/server/v2/graphics/historia.ts";
import { ALTO, ANCHO, ESCENARIO, FRANJA } from "../src/server/v2/graphics/lienzo.ts";
import { completar, conservar, COMPOSICIONES, momentos, MOMENTOS, rotulo, TEMAS, type EscenaDibujo } from "../src/server/v2/graphics/plan.ts";
import type { EstimacionProyecto, VistaProduccion } from "../src/server/v2/production/tipos.ts";
import type { Motor, PedidoImagen, PedidoMotor, PedidoVideo } from "../src/shared/engine.ts";
import { Brief, Guion } from "../src/shared/schemas.ts";
import { appDePrueba } from "./helpers.ts";

// Carpeta temporal propia: así se ve que ningún trabajo deja restos.
const TMP = process.env.TMPDIR;
let raiz = "";
beforeAll(() => { raiz = mkdtempSync(join(tmpdir(), "t23-")); process.env.TMPDIR = raiz; });
afterAll(() => {
  if (TMP === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = TMP;
  const restos = readdirSync(raiz).filter((d) => /^(dibujo|pantalla|celular|montaje)-/.test(d));
  rmSync(raiz, { recursive: true, force: true });
  expect(restos).toEqual([]);
});

const senal = () => new AbortController().signal;
const ff = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
const sonda = (ruta: string) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", ruta], { encoding: "utf8" })).streams as { codec_type: string; width: number; height: number; duration: string }[];
/** Color medio de una zona, en fracciones del cuadro. */
function color(ruta: string, segundo: number, [x, y]: [number, number], lado = 0.04): number[] {
  return [...execFileSync("ffmpeg", ["-v", "error", "-ss", String(segundo), "-i", ruta, "-frames:v", "1", "-vf", `crop=iw*${lado}:iw*${lado}:iw*${x}-iw*${lado / 2}:ih*${y}-iw*${lado / 2},scale=1:1`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])];
}
const cerca = (a: number[], b: number[], margen = 45) => a.every((v, i) => Math.abs(v - b[i]!) < margen);

const VOCES = ["¿Otra mañana sin desayunar?", "El tiempo nunca te alcanza.", "Con Licuamás mezclas en segundos.", "Y desayunas donde quieras."];
const guion = Guion.parse({
  titulo: "Desayuno al paso", angulo: "Desayunar no debería ser una carrera",
  escenas: (["gancho", "problema", "producto", "resultado"] as const).map((objetivo, i) => ({
    numero: i + 1, objetivo, tipo: "narrador", voz: VOCES[i], queSeVe: ["Un reloj de arena gigante sobre la mesa", "La arena cae cada vez más rápido", "La pantalla del celular muestra el pedido", "El reloj florece"][i],
  })),
  cierre: { titular: "Licuamás", oferta: "Compra dos y paga uno", detalle: "Hoy a mitad de precio: S/ 15", llamado: "Compra ya", voz: "Pide la tuya hoy." },
  copy: { titulo: "Licuamás", textoPrincipal: "Desayuna donde quieras" },
});
const ficha = { marca: "Licuamás", queVende: "Licuadora portátil", oferta: "Envío gratis en Lima", pais: "PE" as const };

const env = { ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320", MOTOR: "espia" };
async function montar(dir?: string) {
  const s = await appDePrueba(env, dir), { ctx } = s;
  const mock = ctx.engines.list().find((m) => m.id === "mock")!;
  const pedidos: PedidoMotor[] = [];
  const espia = { fallar: (_: PedidoMotor) => false, /** La revisión rechaza todas las imágenes y las voces llegan sin tiempos. */ exigente: false };
  ctx.engines.register({
    ...mock, id: "espia", nombre: "Espía",
    async start(p, signal) { pedidos.push(p); return espia.fallar(p) ? { externalId: "roto" } : mock.start(p, signal); },
    async poll(id, p) {
      if (id === "roto") return { status: "failed", error: "fallo de prueba", retryable: false };
      const r = await mock.poll(id, p);
      if (!espia.exigente || r.status !== "done") return r;
      if (p.kind === "voice") return { ...r, result: { ...r.result, words: undefined } };
      return p.kind === "text" && p.prompt.startsWith(TAREA_REVISION) ? { ...r, result: { ...r.result, json: { problemas: [], motivo: "Está oscura", puntaje: 2 } } } : r;
    },
  } satisfies Motor);
  const { proyectos, avatares } = ctx.services;
  const de = <K extends PedidoMotor["kind"]>(kind: K) => pedidos.filter((p) => p.kind === kind) as Extract<PedidoMotor, { kind: K }>[];

  const guardar = async (nombre: string, ...args: string[]) => {
    const ruta = join(raiz, nombre);
    ff(...args, ruta);
    await ctx.storage.put(nombre, { path: ruta }, nombre.endsWith("mp4") ? "video/mp4" : "image/png");
    rmSync(ruta);
    return nombre;
  };
  const http = async (path: string, body?: unknown) => {
    const r = body === undefined ? await s.app.request(`/api/proyectos/${path}`) : await s.json(`/api/proyectos/${path}`, body);
    return { status: r.status, cuerpo: await r.json() as any };
  };
  const version = (id: string, paso: string) => proyectos.ver(id).pasos.find((x) => x.id === paso)!.version;
  const aprobar = (id: string, paso: string) => proyectos.aprobar(id, paso, { version: version(id, paso), aceptarAvisos: true });
  const persona = async () => {
    const { id } = await avatares.crear({ descripcion: "Mujer de 30 años", motor: "mock" });
    await ctx.queue.idle(grupoDe(id));
    avatares.elegir(id, avatares.obtener(id).recomendada!);
    await ctx.queue.idle(grupoDe(id));
    return id;
  };
  /** Un proyecto con todo aprobado menos los videos. */
  const preparar = async (formato: string, o: { opciones?: Record<string, string>; fotos?: string[]; video?: string; avatar?: string; voz?: "energico"; guion?: Guion } = {}) => {
    const { id } = proyectos.crear({ datos: { formato, brief: { ...ficha, fotosProducto: o.fotos ?? [] }, opciones: o.opciones ?? {}, ...(o.video && { video: o.video }) } });
    const idea = (x: string) => ({ id: x, texto: "Algo", supuestos: [] });
    await aprobar(id, "datos");
    proyectos.guardar(id, "estrategia", () => ({ dolores: [idea("d")], deseos: [idea("e")], objeciones: [idea("o")], mecanismo: { problema: idea("p"), solucion: idea("s") }, supuestos: [], escrito: [] }));
    await aprobar(id, "estrategia");
    proyectos.guardar(id, "angulos", () => ({ propuestos: [{ id: "g1", nombre: "g1", motivacion: "", gancho: "Hola", situacion: "", escrito: [] }], elegidos: ["g1"] }));
    await aprobar(id, "angulos");
    proyectos.guardar(id, "guiones", (_, version) => ({ guiones: [{ id: "g1", version, guion: o.guion ?? guion, avisos: [], escrito: [], huella: "" }] }));
    await aprobar(id, "guiones");
    if (o.avatar) {
      proyectos.editar(id, "avatar", { version: version(id, "avatar"), cambio: { personas: [{ etiqueta: "A", avatarId: o.avatar, ...(o.voz && { voz: o.voz }) }] } });
      await aprobar(id, "avatar");
    }
    return id;
  };
  const cambiarGuion = async (id: string, cambiar: (g: Guion) => void) => {
    proyectos.guardar(id, "guiones", (a, version) => ({ guiones: a!.guiones.map((g) => { const nuevo = structuredClone(g.guion); cambiar(nuevo); return { ...g, version, guion: nuevo }; }) }));
    await aprobar(id, "guiones");
    if (proyectos.leer(id, "avatar")) await aprobar(id, "avatar");
  };
  const estimar = async (id: string) => ((await http(`${id}/produccion/estimacion`)).cuerpo as EstimacionProyecto).videos[0]!.estimacion!;
  const producir = async (id: string) => { const r = await http(`${id}/pasos/produccion/ejecutar`, {}); expect(r.cuerpo.error).toBeUndefined(); };
  const rehacer = (id: string, numero: number, que: string) => http(`${id}/produccion/g1/escenas/${numero}/rehacer`, { que });
  const ver = async (id: string) => ((await http(`${id}/produccion`)).cuerpo as VistaProduccion).videos[0]!;
  const terminar = async (id: string) => {
    await ctx.queue.idle(id, 60_000);
    const v = await ver(id);
    expect([v.estado, v.error]).toEqual(["listo", null]);
    const versiones = await Promise.all(proyectos.leer(id, "produccion")!.videos[0]!.versiones.map(async (r) => {
      const ruta = await ctx.storage.local(r.key);
      const [video, a] = ["video", "audio"].map((tipo) => sonda(ruta).find((x) => x.codec_type === tipo)!);
      expect([video!.width, video!.height]).toEqual([180, 320]);
      expect(Math.abs(Number(video!.duration) - Number(a!.duration))).toBeLessThan(0.1);
      expect(Number(video!.duration)).toBeCloseTo(r.seconds, 1);
      expect(r.entrada!.escenas.length).toBe(v.escenas.length);
      return { ...r, ruta };
    }));
    return { ...v, versiones };
  };
  const clipDe = async (id: string, numero: number) => ctx.storage.local((await ver(id)).escenas.find((e) => e.numero === numero)!.clipKey!);
  return { ...s, pedidos, espia, de, guardar, http, persona, preparar, cambiarGuion, estimar, producir, rehacer, ver, terminar, clipDe };
}
type S = Awaited<ReturnType<typeof montar>>;
const foto = (s: S, nombre = "producto.png") => s.guardar(nombre, "-f", "lavfi", "-i", "color=0xff8800:s=120x160", "-frames:v", "1");
/** Verde al principio y azul al final, con sonido, más corta que lo que se narra encima. */
const grabacion = (s: S) => s.guardar("grabacion.mp4", "-f", "lavfi", "-i", "color=0x00c000:s=90x196:r=24:d=1,format=yuv420p", "-f", "lavfi", "-i", "color=0x0000d0:s=90x196:r=24:d=1,format=yuv420p",
  "-f", "lavfi", "-i", "sine=f=900:d=2", "-filter_complex", "[0][1]concat=n=2[v]", "-map", "[v]", "-map", "2:a");
const FORMATOS = ["historia-simple", "explicado", "animados", "producto-solo", "app"];
const listo = async (s: S, formato: string, opciones?: Record<string, string>) =>
  s.preparar(formato, { opciones, ...(formato === "app" ? { video: await grabacion(s), avatar: await s.persona() } : { fotos: [await foto(s)] }) });

describe("formatos dibujados", () => {
  it.each(["historia-simple", "explicado"])("%s: video válido con una voz y un texto, sin imágenes ni videos del motor", async (formato) => {
    const s = await montar();
    s.start();
    const id = await listo(s, formato);
    expect(s.pedidos).toEqual([]);
    await s.producir(id);
    const v = await s.terminar(id);
    expect([s.de("voice").length, s.de("text").length, s.de("image").length, s.de("video").length]).toEqual([1, 1, 0, 0]);
    expect(v.versiones.map((x) => [x.nombre, x.avisos])).toEqual([["Video", []]]);
    expect(v.escenas.map((e) => e.numero)).toEqual([1, 2, 3, 4]);
    // La foto naranja se ve en la escena del producto.
    if (formato === "historia-simple") expect(cerca(color(await s.clipDe(id, 3), 1.2, [745 / 1080, 760 / 1920]), [255, 136, 0])).toBe(true);
    // El cierre lleva la oferta de la ficha, no la que inventó el guion.
    expect(v.versiones[0]!.entrada!.tarjeta).toMatchObject({ oferta: "Envío gratis en Lima", detalle: "", llamado: "Escríbenos por WhatsApp" });
    expect((await s.rehacer(id, 1, "clip")).status).toBe(409);
  });

  it("sin la IA de texto el video sale igual, y tras un reinicio no se vuelve a pedir la voz", async () => {
    const dir = mkdtempSync(join(raiz, "datos-"));
    const a = await montar(dir);
    a.espia.fallar = (p) => p.kind === "text";
    const id = await a.preparar("explicado", { opciones: { estiloGrafico: "neon" } });
    await a.producir(id);
    a.start();
    await expect.poll(() => a.ctx.queue.group(id).some((t) => t.type === "grafico.dibujo" && t.status !== "pendiente"), { interval: 5, timeout: 15_000 }).toBe(true);
    await a.cerrar();

    const b = await montar(dir);
    b.start();
    const v = await b.terminar(id);
    expect(b.pedidos).toEqual([]);
    expect(v.versiones[0]!.avisos).toEqual([expect.stringContaining("según las palabras del guion")]);
  });

  it("al cambiar una frase se graba solo esa y las demás escenas conservan su dibujo", async () => {
    const s = await montar();
    s.start();
    const id = await listo(s, "explicado");
    await s.producir(id);
    const antes = await s.terminar(id);
    s.pedidos.length = 0;
    await s.cambiarGuion(id, (g) => { g.escenas[1]!.voz = "Siempre sales corriendo."; });
    await s.producir(id);
    const v = await s.terminar(id);
    expect(s.pedidos.map((p) => p.kind).sort()).toEqual(["text", "voice"]);
    expect(s.de("voice")[0]!.prompt).toBe("Siempre sales corriendo.");
    expect(v.escenas.map((e, i) => e.clipKey === antes.escenas[i]!.clipKey)).toEqual([true, false, true, true]);

    const e = (numero: number, foto?: number): EscenaDibujo => ({ numero, texto: `${numero}`, iconos: ["sol"], composicion: foto === undefined ? "icono" : "captura", puntos: [], ...(foto !== undefined && { foto }) });
    const p = (...escenas: EscenaDibujo[]) => ({ protagonista: { pelo: "mono", piel: "media" } as const, escenas });
    expect(conservar(p(e(1, 0), e(2), e(3, 1)), p(e(1), e(2, 0), e(3, 1)), [2]).escenas.map((x) => x.foto)).toEqual([undefined, 0, 1]);
  });

  it("el plan cuenta situación, problema, cambio y resultado, y descarta lo que la IA inventa", () => {
    expect(momentos(guion.escenas)).toEqual([...MOMENTOS]);
    const seis = (o: string[]) => o.map((objetivo, i) => ({ ...guion.escenas[0]!, numero: i + 1, objetivo: objetivo as "gancho" }));
    expect(new Set(momentos(seis(["producto", "gancho", "producto", "problema", "oferta", "oferta"])))).toEqual(new Set(MOMENTOS));
    expect(rotulo("¿Cansado de esperar? Hay otra forma de hacerlo")).toBe("Cansado de esperar");
    expect(rotulo("Llega a la oficina con el desayuno que te gusta de")).toBe("Llega a la oficina");

    const brief = Brief.parse({ ...ficha, fotosProducto: ["a.png", "b.png", "c.png"] });
    const entrada = { formato: "explicado" as const, guion, brief, fuentes: [] };
    const respuesta: Parameters<typeof completar>[1] = { protagonista: { pelo: "mono", piel: "oscura" }, escenas: [
      { numero: 1, texto: "Ahorra 70 % hoy", iconos: ["reloj"], composicion: "icono", puntos: [] },
      { numero: 2, texto: "Sin tiempo", iconos: ["reloj", "taza"], composicion: "lista", puntos: ["Solo un punto"] },
      { numero: 3, texto: "Mezclar en segundos", iconos: ["rayo"], composicion: "pasos", puntos: ["Con Licuamás mezclas", "Garantía de 20 años", "Envío gratis"] },
    ] };
    const plan = completar(entrada, respuesta, 1);
    expect(plan.protagonista).toEqual({ pelo: "mono", piel: "oscura" });
    expect(plan.escenas.map((e) => e.texto)).toEqual(["Otra mañana sin desayunar", "Sin tiempo", "Mezclar en segundos", "Y desayunas donde quieras"]);
    expect(completar({ ...entrada, brief: { ...brief, fotosProducto: [] } }, respuesta, 1).escenas[2]!.puntos).toEqual(["Con Licuamás mezclas", "Envío gratis"]);
    expect(plan.escenas[1]!.iconos[0]).not.toBe("reloj");
    // Las tres fotos se ven, cada una en su escena.
    expect(plan.escenas.flatMap((e) => e.foto ?? []).sort()).toEqual([0, 1, 2]);
    for (const formato of ["historia-simple", "explicado"] as const)
      for (const e of completar({ ...entrada, formato }, null, 7).escenas) { expect(e.texto).not.toBe(""); expect(ICONOS).toContain(e.iconos[0]); }
  });

  it("un rótulo no parte cifras, precios ni unidades", () => {
    const casos: [string, string][] = [
      ["Cuesta solo S/ 1,299.90 hoy.", "Cuesta solo S/ 1,299.90 hoy"], ["Baja a 5,5 kilos rápido", "Baja a 5,5 kilos rápido"],
      ["Atendemos desde las 10:30 a 8.", "Atendemos desde las 10:30 a 8"], ["Hoy la puedes llevar por S/ 99.90 nomás", ""],
      ["Llévala desde hoy por S/. 99.90 al mes.", ""], ["Hoy a noventa y nueve con noventa soles nada más", ""],
      ["Ahora con descuento de hasta 30 por ciento en todo", ""], ["Tres de cada cuatro mamás en Lima la eligen", ""],
      ["Llévatela hoy. Está a solo noventa y nueve soles con noventa", "Llévatela hoy"],
    ];
    for (const [voz, texto] of casos) expect([voz, rotulo(voz)]).toEqual([voz, texto]);
  });

  it("lo que propone la IA solo se muestra si lo dice la voz o una línea de la ficha", () => {
    const brief = Brief.parse({ ...ficha, beneficios: ["1 año de garantía", "Se carga en 10 min"], precio: "S/ 99.90", mostrarPrecio: true });
    const texto = (texto: string, voz = "Pide la tuya") => completar({ formato: "explicado", brief, fuentes: ["30 soles en 5 días"], guion: { ...guion, escenas: [{ ...guion.escenas[0]!, voz }] } },
      { protagonista: { pelo: "mono", piel: "media" }, escenas: [{ numero: 1, texto, iconos: ["sol"], composicion: "icono", puntos: [] }] }, 1).escenas[0]!.texto;
    for (const [t, voz] of [["Garantía de 1 año"], ["Envío gratis"], ["Solo mezclar", "Solo mezclas y listo."], ["Sin tiempo", "El tiempo nunca te alcanza"], ["S/ 99.90"]] as const) expect(texto(t, voz)).toBe(t);
    for (const [t, voz] of [["Certificado por DIGESA"], ["Aprobado por médicos"], ["Mitad de precio"], ["Dos por uno"], ["Envío en 10 min"], ["Solo S/ 99"], ["El más vendido", "Se vende en Lima"],
      ["Compra comprobada", "Compra ya"], ["30 días", "30 soles en 5 días"], ["Funciona", "No funciona siempre"]] as const) expect(texto(t, voz)).toBe(rotulo(voz ?? "Pide la tuya"));
  });

  const LARGO = "Reorganización electrónica: ¡añádela según tu pingüino más ágil!";
  const PUNTOS = ["Autogestión clínica rapidísima", "¿Qué? Ñandú", "Extraordinariamente configurable"];
  const protagonista = { pelo: "mono", piel: "media" } as const;
  /** Lo que ocupa el texto, sin nada más dibujado. */
  const cajaDeTexto = (cuerpo: string) => {
    const solo = cuerpo.replace(/<clipPath.*?<\/clipPath>|<(linear|radial)Gradient.*?<\/\1Gradient>/g, "").replace(/<(rect|circle|ellipse|path|image)\b[^>]*\/>/g, "");
    const b = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="${ANCHO}" height="${ALTO}">${solo}</svg>`, { font: { loadSystemFonts: false, defaultFontFamily: "Montserrat", fontFiles: ["500Medium", "800ExtraBold"].map((f) => join(import.meta.dirname, `../src/server/montage/fuentes/Montserrat_${f}.ttf`)) } }).getBBox()!;
    return { izquierda: b.x, derecha: b.x + b.width, arriba: b.y, abajo: b.y + b.height };
  };
  const FILAS = [Math.ceil(320 * FRANJA.desde), Math.floor(320 * FRANJA.hasta)] as const;
  const franja = async (cuerpo: string) => Buffer.from(await dibujarPuntos(180, 320, `0 0 ${ANCHO} ${ALTO}`, cuerpo)).subarray(FILAS[0] * 180 * 4, FILAS[1] * 180 * 4);

  it("textos largos y con tildes caben, y ninguna figura baja a los subtítulos", async () => {
    const f = await prepararFoto(await (async () => { const r = join(raiz, "f.png"); ff("-f", "lavfi", "-i", "color=red:s=90x160", "-frames:v", "1", r); return r; })(), raiz, senal());
    const revisar = (nombre: string, cuerpo: string) => {
      const c = cajaDeTexto(cuerpo);
      expect(c.izquierda, nombre).toBeGreaterThanOrEqual(ESCENARIO.izquierda - 20);
      expect(c.derecha, nombre).toBeLessThanOrEqual(ESCENARIO.derecha + 20);
      expect(c.arriba, nombre).toBeGreaterThanOrEqual(ESCENARIO.arriba - 5);
      expect(c.abajo, nombre).toBeLessThanOrEqual(ESCENARIO.abajo);
    };
    for (const tema of TEMAS) {
      const cuadro = (composicion: EscenaDibujo["composicion"]) => dibujarExplicado({
        escena: { numero: 1, texto: LARGO, iconos: ["reloj", "taza", "camion"], composicion, puntos: PUNTOS }, indice: 1, tema, protagonista, hayAnterior: true, foto: f,
      })(3);
      for (const c of COMPOSICIONES) revisar(`${tema} ${c}`, cuadro(c));
      // Las tarjetas y el personaje quedan fuera de la franja: allí solo se ve el fondo, igual en todas.
      const [base, ...otras] = await Promise.all((["lista", "pasos", "comparacion", "personaje", "captura"] as const).map((c) => franja(cuadro(c))));
      for (const o of otras) expect(o.equals(base!), tema).toBe(true);
    }
    for (const momento of MOMENTOS) {
      const cuadro = (repeticion: number, foto?: typeof f) => dibujarHistoria({ escena: { numero: 2, texto: LARGO, iconos: ["reloj", "taza"], momento, puntos: [] }, protagonista, repeticion, anterior: momento, foto })(3);
      revisar(momento, cuadro(0));
      const [a, b] = await Promise.all([franja(cuadro(0)), franja(cuadro(1, f))]);
      expect(a!.equals(b!), momento).toBe(true);
    }
  });

  it("todos los cuadros se pueden dibujar, también en escenas muy cortas o largas", async () => {
    const t = [0, 0.04, 0.3, 0.6, 1.1, 7.3, 31];
    const escena = { numero: 2, texto: "", iconos: ["sol" as const], puntos: ["Uno", "Dos"] };
    const cuadros = [
      ...MOMENTOS.map((momento, i) => dibujarHistoria({ escena: { ...escena, momento }, protagonista, repeticion: i % 2, anterior: i ? MOMENTOS[i - 1] : undefined })),
      ...TEMAS.flatMap((tema, k) => (["icono", "personaje", "lista", "pasos", "comparacion"] as const).map((composicion) =>
        dibujarExplicado({ escena: { ...escena, composicion }, indice: k, tema, protagonista, hayAnterior: k > 0 }))),
    ];
    for (const cuadro of cuadros) for (const s of t) expect((await dibujarPuntos(72, 128, `0 0 ${ANCHO} ${ALTO}`, cuadro(s))).length).toBe(72 * 128 * 4);
  });
});

describe("formatos filmados", () => {
  it("animados: un solo estilo y una metáfora en todas las escenas, sin personas; una escena que no se pudo rehacer no estorba", async () => {
    const s = await montar();
    s.start();
    const id = await s.preparar("animados", { opciones: { estiloAnimacion: "claymation" } });
    await s.producir(id);
    const antes = await s.terminar(id);
    const visuales = [...s.de("image"), ...s.de("video")] as (PedidoImagen | PedidoVideo)[];
    expect([s.de("voice").length, s.de("image").length, s.de("video").length]).toEqual([1, 4, 4]);
    expect(new Set(visuales.map((p) => /^ESTILO: (.*)$/m.exec(p.prompt)![1])).size).toBe(1);
    for (const p of visuales) {
      expect(p.prompt).toContain("plastilina");
      expect(p.prompt).toContain("Un reloj de arena gigante sobre la mesa");
      expect(p.inputs!.some((i) => i.role === "person")).toBe(false);
    }

    s.pedidos.length = 0;
    s.espia.fallar = (p) => p.kind === "video";
    expect((await s.rehacer(id, 2, "clip")).status).toBe(202);
    await s.ctx.queue.idle(id);
    expect(await s.ver(id)).toMatchObject({ estado: "fallido", versiones: [{ key: antes.versiones[0]!.key }] });
    s.espia.fallar = () => false;
    expect((await s.rehacer(id, 3, "imagen")).status).toBe(202);
    const despues = await s.terminar(id);
    expect(despues.versiones[0]!.key).not.toBe(antes.versiones[0]!.key);
    expect(despues.escenas.map((e, i) => e.clipKey === antes.escenas[i]!.clipKey)).toEqual([true, true, false, true]);
    expect([s.de("voice").length, s.de("image").length, s.de("video").length]).toEqual([0, 1, 2]);

    // Al cambiar una frase se graba y se anima esa escena, con la imagen que ya tenía.
    s.pedidos.length = 0;
    await s.cambiarGuion(id, (g) => { g.escenas[1]!.voz = "Siempre sales corriendo."; });
    await s.producir(id);
    const v = await s.terminar(id);
    expect(s.pedidos.map((p) => p.kind)).toEqual(["voice", "video"]);
    expect(v.escenas.map((e, i) => [e.clipKey === despues.escenas[i]!.clipKey, e.imagenKey === despues.escenas[i]!.imagenKey])).toEqual([[true, true], [false, true], [true, true], [true, true]]);
    // Sin foto, las escenas copian el producto de una de ellas; una imagen nueva también.
    s.pedidos.length = 0;
    await s.cambiarGuion(id, (g) => { g.escenas[1]!.queSeVe = "La arena se derrama"; });
    await s.producir(id);
    await s.terminar(id);
    expect(s.de("image").map((p) => p.inputs)).toEqual([[{ role: "product", key: antes.escenas[2]!.imagenKey }]]);
  }, 30_000);

  it("producto-solo: exige la foto, la usa en cada plano y la imagen pasa por el revisor", async () => {
    const s = await montar();
    s.start();
    await expect(s.preparar("producto-solo")).rejects.toThrow("Falta");
    const id = await s.preparar("producto-solo", { fotos: [await foto(s), await foto(s, "lado.png")] });
    await s.producir(id);
    await s.terminar(id);
    const imagenes = s.de("image");
    for (const p of imagenes) {
      expect(p.inputs!.map((i) => [i.role, i.key])).toEqual([["product", "producto.png"], ["product", "lado.png"]]);
      expect(p.prompt).toMatch(/luz principal suave[\s\S]*Sin personas/);
    }
    expect(new Set(imagenes.map((p) => /^ESCENA: ([^;]*);/m.exec(p.prompt)![1])).size).toBe(4);
    expect(s.de("text").filter((p) => p.prompt.startsWith(TAREA_REVISION)).length).toBe(imagenes.length);
  });
});

describe("todos los formatos", () => {
  it.each(FORMATOS)("%s: lo estimado es lo que se pide, y cambiar un texto del cierre solo vuelve a montar", async (formato) => {
    const s = await montar();
    s.start();
    const id = await listo(s, formato, formato === "app" ? { modoVoz: "fija" } : {});
    const e = await s.estimar(id);
    await s.producir(id);
    const antes = await s.terminar(id);
    expect([s.pedidos.length, s.de("image").length, s.de("video").length, s.de("voice").length]).toEqual([e.minimo, e.imagenes, e.clips, e.voces]);

    s.pedidos.length = 0;
    await s.cambiarGuion(id, (g) => { g.cierre.titular = "Tu desayuno listo"; });
    await s.producir(id);
    const v = await s.terminar(id);
    expect(s.pedidos).toEqual([]);
    expect(v.versiones[0]!.key).not.toBe(antes.versiones[0]!.key);
    expect(v.versiones[0]!.entrada!.tarjeta.titular).toBe("Tu desayuno listo");
    expect(v.escenas.map((x) => x.clipKey)).toEqual(antes.escenas.map((x) => x.clipKey));
  }, 30_000);

  it.each(FORMATOS)("%s: el máximo cubre las imágenes corregidas y la voz por partes", async (formato) => {
    const s = await montar();
    s.start();
    s.espia.exigente = true;
    const id = await listo(s, formato, formato === "app" ? { modoVoz: "fija" } : {});
    const { minimo, maximo } = await s.estimar(id);
    await s.producir(id);
    await s.terminar(id);
    expect(maximo).toBeGreaterThan(minimo);
    expect(s.pedidos.length).toBe(maximo);
  }, 30_000);

  it("un archivo que falta o no sirve se detecta antes de pedir nada al motor", async () => {
    const s = await montar();
    s.start();
    const avatar = await s.persona(), video = await grabacion(s);
    const sonido = join(raiz, "sonido.mp4");
    ff("-f", "lavfi", "-i", "sine=d=3", sonido);
    const corta = await s.guardar("corta.mp4", "-f", "lavfi", "-i", "color=red:s=90x196:r=30:d=0.3,format=yuv420p");
    await s.ctx.storage.put("sonido.mp4", { path: sonido }, "video/mp4");
    await s.ctx.storage.put("rota.png", Buffer.from("esto no es una foto"), "image/png");
    const casos: [string, Parameters<S["preparar"]>[1], string, string?][] = [
      ["app", { video, avatar }, "No se encontró tu grabación", video], ["app", { video: "sonido.mp4", avatar }, "no tiene imagen"],
      ["app", { video: corta, avatar }, "al menos 1 segundo"], ["producto-solo", { fotos: ["rota.png"] }, "La foto 1 no se puede leer"], ["explicado", { fotos: ["rota.png"] }, "La foto 1 no se puede leer"],
    ];
    for (const [formato, o, mensaje, borrar] of casos) {
      if (!borrar) {
        // Se rechaza al aprobar los datos, sin el texto de FFmpeg.
        const e: Error = await s.preparar(formato, o).then(() => { throw new Error("se aprobó"); }, (e) => e);
        expect(e.message).toContain(mensaje);
        expect(e.message).not.toMatch(/ffmpeg|Invalid|\/|clip/i);
        continue;
      }
      const id = await s.preparar(formato, o);
      await s.ctx.storage.delete(borrar);
      await s.producir(id);
      await s.ctx.queue.idle(id);
      expect(await s.ver(id)).toMatchObject({ estado: "fallido", error: expect.stringContaining(mensaje) });
    }
    expect(s.pedidos).toEqual([]);

    // Al cambiar el archivo, lo que esperaba a la revisión anterior se pide de nuevo.
    for (const formato of ["producto-solo", "explicado"]) {
      const { proyectos } = s.ctx.services, fragil = await foto(s, `fragil-${formato}.png`), id = await s.preparar(formato, { fotos: [fragil] });
      await s.ctx.storage.put(fragil, Buffer.from("se dañó después de aprobarla"), "image/png");
      await s.producir(id);
      await s.ctx.queue.idle(id);
      expect(await s.ver(id)).toMatchObject({ estado: "fallido", error: "La foto 1 no se puede leer. Sube otra." });
      const { datos } = proyectos.proyecto(id);
      proyectos.volver(id, "datos");
      proyectos.editar(id, "datos", { version: proyectos.ver(id).pasos[0]!.version, cambio: { ...datos, brief: { ...datos.brief, fotosProducto: [await foto(s, "buena.png")] } } });
      for (const paso of ["datos", "estrategia", "angulos", "guiones"] as const) await proyectos.aprobar(id, paso, { version: proyectos.ver(id).pasos.find((x) => x.id === paso)!.version, aceptarAvisos: true });
      await s.producir(id);
      await s.terminar(id);
    }
  });
});

describe("app", () => {
  it("sin grabación, o con una voz que no existe, no se produce", async () => {
    const s = await montar();
    s.start();
    const avatar = await s.persona();
    await expect(s.preparar("app", { avatar })).rejects.toThrow("grabación");
    const id = await s.preparar("app", { avatar, video: await grabacion(s), opciones: { modoVoz: "clonada" } });
    expect(await s.http(`${id}/pasos/produccion/ejecutar`, {})).toMatchObject({ status: 409, cuerpo: { error: expect.stringContaining("Usar tu propia voz todavía no está disponible") } });
    expect(s.pedidos).toEqual([]);
  });

  it("alterna a la persona con la grabación muda en un celular, con la voz elegida, y con voz fija entrega dos versiones", async () => {
    const s = await montar();
    s.start();
    const id = await s.preparar("app", { video: await grabacion(s), avatar: await s.persona(), voz: "energico", opciones: { modoVoz: "fija" } });
    await s.producir(id);
    const v = await s.terminar(id), [original, fija] = v.versiones;
    expect(v.versiones.map((x) => x.nombre)).toEqual(["Voz original", "Voz fija"]);
    expect(original!.key).not.toBe(fija!.key);
    expect(original!.avisos).toEqual([expect.stringContaining("Tu grabación dura 2.0 s")]);
    expect(original!.entrada!.escenas.map((e) => !!e.usarAudioClip)).toEqual([false, true, false, true]);
    expect(fija!.entrada!.escenas.every((e) => e.vozKey && !e.usarAudioClip)).toBe(true);

    // Las escenas 1 y 3 muestran la grabación (la 3 presenta el producto); en la 2 y la 4 habla la persona.
    expect(v.escenas.map((e) => !!e.imagenKey)).toEqual([false, true, false, true]);
    expect([s.de("voice").length, s.de("image").length, s.de("video").length]).toEqual([1, 2, 2]);
    expect(s.de("video").map((p) => p.speech?.text).sort()).toEqual([VOCES[1], VOCES[3]].sort());
    for (const p of s.de("video")) {
      expect(p.speech).toMatchObject({ voice: "energico", speaker: "A" });
      expect(p.prompt).toMatch(/Su voz: .*Español peruano/);
    }
    expect(s.de("voice")[0]).toMatchObject({ voice: "energico", style: expect.stringMatching(/peruano.*Es la voz de esta persona: \S/) });
    for (const p of s.de("image")) {
      expect(p.inputs!.length).toBeGreaterThan(0);
      expect(p.inputs!.every((i) => i.role === "person" && i.label === "A")).toBe(true);
      expect(p.prompt).toContain("No se ve ninguna pantalla");
    }
    const [primera, tercera] = await Promise.all([s.clipDe(id, 1), s.clipDe(id, 3)]);
    expect(sonda(primera).map((x) => x.codec_type)).toEqual(["video"]);
    expect(cerca(color(primera, 1, [0.5, 0.36]), [0, 192, 0])).toBe(true);
    expect(cerca(color(tercera, 1.9, [0.5, 0.36]), [0, 0, 208])).toBe(true);
    expect(await s.rehacer(id, 1, "clip")).toMatchObject({ status: 409, cuerpo: { error: expect.stringContaining("tu grabación") } });

    s.pedidos.length = 0;
    expect((await s.rehacer(id, 2, "clip")).status).toBe(202);
    const w = await s.terminar(id);
    expect(s.pedidos.map((p) => p.kind)).toEqual(["video"]);
    expect(w.versiones.map((x, i) => x.key === v.versiones[i]!.key)).toEqual([false, false]);
  }, 30_000);

  it("con una sola escena entrega una versión, y una frase más larga que un clip se parte", async () => {
    const s = await montar();
    s.start();
    const video = await grabacion(s), avatar = await s.persona(), opciones = { modoVoz: "fija" };
    const una = await s.preparar("app", { video, avatar, opciones, guion: { ...guion, escenas: guion.escenas.slice(0, 1) } });
    await s.producir(una);
    expect((await s.terminar(una)).versiones.map((x) => x.nombre)).toEqual(["Narración"]);
    expect(s.pedidos.map((p) => p.kind)).toEqual(["voice"]);

    const largo = structuredClone(guion);
    largo.escenas = largo.escenas.slice(0, 1);
    largo.escenas[0]!.voz = "Yo salía cada mañana sin desayunar y con mucho sueño, llegaba cansada al trabajo, y no rendía nada hasta la hora del almuerzo.";
    const dos = await s.preparar("app", { video, avatar, guion: largo });
    s.pedidos.length = 0;
    await s.producir(dos);
    expect((await s.terminar(dos)).escenas.map((e) => e.nombre)).toEqual([undefined, "Escena 1, parte 2"]);
    expect(s.de("video").every((p) => p.seconds <= 8)).toBe(true);
  }, 30_000);

  it("una grabación con la pantalla quieta muestra lo que se veía en cada momento y no se cuelga", async () => {
    const lienzo = { ancho: 180, alto: 320 }, ROJO = [208, 0, 0], AZUL = [0, 0, 208], VERDE = [0, 192, 0];
    const tira = (color: string, d: number) => ["-f", "lavfi", "-i", `color=${color}:s=90x196:r=30:d=${d},format=yuv420p`];
    // El último cuadro, azul, dura hasta el final aunque no haya más.
    const base = join(raiz, "base.mp4"), final = join(raiz, "final.mp4"), medio = join(raiz, "medio.mp4");
    ff(...tira("0xd00000", 1), ...tira("0x0000d0", 0.034), "-filter_complex", "[0][1]concat=n=2", "-frames:v", "31", "-bf", "0", base);
    ff("-i", base, "-c", "copy", "-bsf:v", "setts=duration='if(eq(N\\,30)\\,11*DURATION*30\\,DURATION)'", final);
    ff(...tira("0xd00000", 1), ...tira("0x0000d0", 8), ...tira("0x00c000", 3), "-filter_complex", "[0][1][2]concat=n=3,select='lt(t,1)+eq(n,30)+gte(t,9)'", "-fps_mode", "vfr", medio);
    for (const [ruta, esperado] of [[final, [ROJO, AZUL, AZUL, AZUL]], [medio, [ROJO, AZUL, AZUL, VERDE]]] as const) {
      const { forma, duracion } = await leerGrabacion(ruta, senal());
      expect(duracion).toBeCloseTo(12, 0);
      for (const [i, inicio] of [0, 3, 6, 9.5].entries()) {
        const salida = join(raiz, "quieta.mp4");
        await clipDeCelular({ ruta, forma, trozo: { inicio, dura: 0.9, velocidad: 1 }, segundos: 1, lienzo, salida, signal: senal() });
        expect(Number(sonda(salida)[0]!.duration)).toBeCloseTo(1, 2);
        expect(cerca(color(salida, 0.8, [0.5, 0.36]), esperado[i]!), `${ruta} ${inicio}`).toBe(true);
      }
    }
  }, 30_000);

  it("un FFmpeg que no termina se detiene con un mensaje, y cancelar conserva su motivo", async () => {
    const eterno = (s: AbortSignal) => ffmpeg(["-f", "lavfi", "-i", "color=red", "-f", "null", "-"], s);
    await expect(conLimite(senal(), 0.3, "Leer", eterno)).rejects.toThrow("Leer tardó más de 0.3 s");
    await expect(conLimite(AbortSignal.abort(new Error("cancelado")), 5, "Leer", eterno)).rejects.toThrow("cancelado");
  });

  it("admite grabaciones horizontales, giradas, cuadradas y de ritmo variable", async () => {
    const lienzo = { ancho: 180, alto: 320 };
    const probar = async (nombre: string, ...args: string[]) => {
      const ruta = join(raiz, `${nombre}.mp4`), salida = join(raiz, `${nombre}-salida.mp4`);
      ff("-f", "lavfi", ...args, ruta);
      const { forma, duracion } = await leerGrabacion(ruta, senal());
      await clipDeCelular({ ruta, forma, trozo: repartirGrabacion(duracion, [1.5])[0]!, segundos: 1.5, lienzo, salida, signal: senal() });
      const [v] = sonda(salida);
      expect([v!.width, v!.height, Number(v!.duration)], nombre).toEqual([180, 320, 1.5]);
      expect(cerca(color(salida, 1.3, [0.5, 0.36]), [208, 0, 0]), nombre).toBe(true);
      return { forma, salida };
    };
    const rojo = (t: string, d = 1) => `color=0xd00000:s=${t}:r=30:d=${d},format=yuv420p`;
    const horizontal = await probar("horizontal", "-i", rojo("320x148"));
    expect(horizontal.forma).toBeGreaterThan(2);
    // Un celular acostado deja ver el fondo arriba; uno vertical, no.
    expect(cerca(color(horizontal.salida, 1.3, [0.5, 0.15]), [208, 0, 0])).toBe(false);
    const vertical = await probar("variable", "-i", rojo("148x320", 3), "-vf", "select='not(mod(n,7))+lt(n,20)'", "-fps_mode", "vfr");
    expect(cerca(color(vertical.salida, 1.3, [0.5, 0.15]), [208, 0, 0])).toBe(true);
    await probar("cuadrada", "-i", rojo("200x200"));
    const base = join(raiz, "horizontal.mp4"), girada = join(raiz, "girada.mp4");
    ff("-display_rotation", "90", "-i", base, "-c", "copy", girada);
    expect((await leerGrabacion(girada, senal())).forma).toBeCloseTo(1 / horizontal.forma, 2);
  });

  it("el celular cabe sobre los subtítulos, y los trozos avanzan en orden sin salirse de la grabación", () => {
    for (const forma of [0.3, 9 / 19.5, 9 / 16, 3 / 4, 1, 4 / 3, 16 / 9, 2.4]) {
      const { x, y, w, h, borde } = medidasCelular(forma);
      expect(x - borde).toBeGreaterThanOrEqual(50);
      expect(y - borde).toBeGreaterThanOrEqual(100);
      expect(y + h + borde).toBeLessThan(ALTO * FRANJA.desde);
      expect(w / h).toBeGreaterThan(0.4);
    }
    for (const total of [0.4, 6, 9, 60]) {
      const trozos = repartirGrabacion(total, [3, 2, 4]);
      trozos.forEach((t, i) => {
        expect(t.inicio).toBeGreaterThanOrEqual(i ? trozos[i - 1]!.inicio : 0);
        expect(t.inicio + t.dura).toBeLessThanOrEqual(total + 1e-9);
      });
    }
    expect(repartirGrabacion(9, [3, 2, 4]).map((t) => [t.inicio, t.dura, t.velocidad])).toEqual([[0, 3, 1], [3, 2, 1], [5, 4, 1]]);
    const escenas = guion.escenas.map((e) => ({ ...e, queSeVe: "Habla en la cocina", objetivo: "gancho" as const }));
    expect([...conGrabacion(escenas)]).toEqual([2, 4]);
  });
});
