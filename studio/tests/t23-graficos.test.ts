import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dibujarPuntos } from "../src/server/montage/dibujo.ts";
import { TAREA_REVISION } from "../src/server/review/imagen.ts";
import { grupoDe } from "../src/server/v2/avatar/servicio.ts";
import { conGrabacion } from "../src/server/v2/graphics/app.ts";
import { clipDeCelular, leerGrabacion, medidasCelular, repartirGrabacion } from "../src/server/v2/graphics/celular.ts";
import { dibujarExplicado } from "../src/server/v2/graphics/explicado.ts";
import { ICONOS } from "../src/server/v2/graphics/figuras.ts";
import { prepararFoto } from "../src/server/v2/graphics/foto.ts";
import { dibujarHistoria } from "../src/server/v2/graphics/historia.ts";
import { ALTO, ANCHO, ESCENARIO, FRANJA } from "../src/server/v2/graphics/lienzo.ts";
import graficos, { productores } from "../src/server/v2/graphics/module.ts";
import { completar, COMPOSICIONES, momentos, MOMENTOS, rotulo, TEMAS, type EscenaDibujo } from "../src/server/v2/graphics/plan.ts";
import type { PedidoProduccion, PlanProduccion, ProductorFormato, VideoTerminado } from "../src/server/v2/production/tipos.ts";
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
  const espia = { fallar: (_: PedidoMotor) => false };
  ctx.engines.register({
    ...mock, id: "espia", nombre: "Espía",
    async start(p, signal) { pedidos.push(p); return espia.fallar(p) ? { externalId: "roto" } : mock.start(p, signal); },
    poll: async (id, p) => (id === "roto" ? { status: "failed", error: "fallo de prueba", retryable: false } : mock.poll(id, p)),
  } satisfies Motor);
  // Registro mínimo: el de verdad vive en la carpeta de producción.
  const registro = new Map<string, ProductorFormato>();
  for (const p of productores(ctx)) for (const f of p.formatos) registro.set(f, p);
  const de = <K extends PedidoMotor["kind"]>(kind: K) => pedidos.filter((p) => p.kind === kind) as Extract<PedidoMotor, { kind: K }>[];

  const guardar = async (nombre: string, ...args: string[]) => {
    const ruta = join(raiz, nombre);
    ff(...args, ruta);
    await ctx.storage.put(nombre, { path: ruta }, nombre.endsWith("mp4") ? "video/mp4" : "image/png");
    rmSync(ruta);
    return nombre;
  };
  const preparar = (formato: string, o: { opciones?: Record<string, string>; fotos?: string[]; video?: string; avatares?: string[]; guion?: Guion } = {}) => {
    const { id } = ctx.services.proyectos.crear({ datos: { formato, brief: { ...ficha, fotosProducto: o.fotos ?? [] }, opciones: o.opciones ?? {}, ...(o.video && { video: o.video }) } });
    const proyecto = ctx.services.proyectos.proyecto(id);
    const pedido: PedidoProduccion = {
      proyecto, guionId: "a1", guion: o.guion ?? guion, avatares: o.avatares ?? [], prefijo: `${id}-a1`,
      encolar: (t) => ctx.queue.enqueue({ ...t, groupId: id }).id,
    };
    return { proyecto, pedido, productor: registro.get(formato)! };
  };
  const terminar = async (p: PedidoProduccion, plan: PlanProduccion) => {
    const trabajos = await ctx.queue.idle(p.proyecto.id);
    expect(trabajos.filter((t) => t.status === "fallido").map((t) => `${t.type}: ${t.error}`)).toEqual([]);
    return Promise.all(plan.versiones.map(async ({ jobId }) => {
      const r = ctx.queue.get(jobId)!.result as VideoTerminado, ruta = await ctx.storage.local(r.key);
      const [v, a] = ["video", "audio"].map((tipo) => sonda(ruta).find((x) => x.codec_type === tipo)!);
      expect([v!.width, v!.height]).toEqual([180, 320]);
      expect(Math.abs(Number(v!.duration) - Number(a!.duration))).toBeLessThan(0.1);
      expect(Number(v!.duration)).toBeCloseTo(r.seconds, 1);
      return { ...r, ruta };
    }));
  };
  return { ...s, pedidos, espia, registro, de, guardar, preparar, terminar };
}
type S = Awaited<ReturnType<typeof montar>>;
const foto = (s: S, nombre = "producto.png") => s.guardar(nombre, "-f", "lavfi", "-i", "color=0xff8800:s=120x160", "-frames:v", "1");
const clipDe = async (s: S, plan: PlanProduccion, numero: number) =>
  s.ctx.storage.local((s.ctx.queue.get(plan.escenas.find((e) => e.numero === numero)!.clipJobId!)!.result as { key: string }).key);

describe("formatos dibujados", () => {
  it.each(["historia-simple", "explicado"])("%s: video válido con una voz y un texto, sin imágenes ni videos del motor", async (formato) => {
    const s = await montar();
    s.start();
    const { productor, pedido } = s.preparar(formato, { fotos: [await foto(s)] });
    const plan = productor.producir(pedido);
    expect(productor.producir(pedido)).toEqual(plan);
    const [video] = await s.terminar(pedido, plan);
    expect([s.de("voice").length, s.de("text").length, s.de("image").length, s.de("video").length]).toEqual([1, 1, 0, 0]);
    expect(video!.avisos).toEqual([]);
    expect(plan.escenas.map((e) => e.numero)).toEqual([1, 2, 3, 4]);
    // La foto naranja se ve en la escena del producto.
    if (formato === "historia-simple") expect(cerca(color(await clipDe(s, plan, 3), 1.2, [745 / 1080, 760 / 1920]), [255, 136, 0])).toBe(true);
    // El cierre lleva la oferta de la ficha, no la que inventó el guion.
    expect(s.ctx.queue.get(plan.versiones[0]!.jobId)!.payload).toMatchObject({ tarjeta: { oferta: "Envío gratis en Lima", detalle: "", llamado: "Escríbenos por WhatsApp" } });
  });

  it("sin la IA de texto el video sale igual, y tras un reinicio no se vuelve a pedir la voz", async () => {
    const dir = mkdtempSync(join(raiz, "datos-"));
    const a = await montar(dir);
    a.espia.fallar = (p) => p.kind === "text";
    const { productor, pedido } = a.preparar("explicado", { opciones: { estiloGrafico: "neon" } });
    const plan = productor.producir(pedido);
    a.start();
    await expect.poll(() => a.ctx.queue.group(pedido.proyecto.id).some((t) => t.type === "grafico.dibujo" && t.status !== "pendiente"), { interval: 5, timeout: 15_000 }).toBe(true);
    await a.cerrar();

    const b = await montar(dir);
    b.start();
    const [video] = await b.terminar(pedido, plan);
    expect(b.pedidos).toEqual([]);
    expect(video!.avisos).toEqual([expect.stringContaining("según las palabras del guion")]);
  });

  it("el plan cuenta situación, problema, cambio y resultado, y descarta lo que la IA inventa", () => {
    expect(momentos(guion.escenas)).toEqual([...MOMENTOS]);
    const seis = (o: string[]) => o.map((objetivo, i) => ({ ...guion.escenas[0]!, numero: i + 1, objetivo: objetivo as "gancho" }));
    expect(new Set(momentos(seis(["producto", "gancho", "producto", "problema", "oferta", "oferta"])))).toEqual(new Set(MOMENTOS));
    expect(rotulo("¿Cansado de esperar? Hay otra forma de hacerlo")).toBe("Cansado de esperar");
    expect(rotulo("Llega a la oficina con el desayuno que te gusta de")).toBe("Llega a la oficina");

    const brief = Brief.parse({ ...ficha, fotosProducto: ["a.png", "b.png", "c.png"] });
    const entrada = { formato: "explicado" as const, guion, brief, fuentes: [] };
    const plan = completar(entrada, { protagonista: { pelo: "mono", piel: "oscura" }, escenas: [
      { numero: 1, texto: "Ahorra 70 % hoy", iconos: ["reloj"], composicion: "icono", puntos: [] },
      { numero: 2, texto: "Sin tiempo", iconos: ["reloj", "taza"], composicion: "lista", puntos: ["Solo un punto"] },
      { numero: 3, texto: "Así funciona", iconos: ["rayo"], composicion: "pasos", puntos: ["Pon la fruta", "Garantía de 20 años", "Mezcla"] },
    ] }, 1);
    expect(plan.protagonista).toEqual({ pelo: "mono", piel: "oscura" });
    expect(plan.escenas.map((e) => e.texto)).toEqual(["Otra mañana sin desayunar", "Sin tiempo", "Así funciona", "Y desayunas donde quieras"]);
    expect(plan.escenas[1]!.iconos[0]).not.toBe("reloj");
    // Las tres fotos se ven, cada una en su escena.
    expect(plan.escenas.flatMap((e) => e.foto ?? []).sort()).toEqual([0, 1, 2]);
    for (const formato of ["historia-simple", "explicado"] as const)
      for (const e of completar({ ...entrada, formato }, null, 7).escenas) { expect(e.texto).not.toBe(""); expect(ICONOS).toContain(e.iconos[0]); }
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
  it("animados: un solo estilo y una metáfora en todas las escenas, sin personas; rehacer pide solo esa escena", async () => {
    const s = await montar();
    s.start();
    const { productor, pedido } = s.preparar("animados", { opciones: { estiloAnimacion: "claymation" } });
    const plan = productor.producir(pedido);
    const [antes] = await s.terminar(pedido, plan);
    const visuales = [...s.de("image"), ...s.de("video")] as (PedidoImagen | PedidoVideo)[];
    expect([s.de("voice").length, s.de("image").length, s.de("video").length]).toEqual([1, 4, 4]);
    expect(new Set(visuales.map((p) => /^ESTILO: (.*)$/m.exec(p.prompt)![1])).size).toBe(1);
    for (const p of visuales) {
      expect(p.prompt).toContain("plastilina");
      expect(p.prompt).toContain("Un reloj de arena gigante sobre la mesa");
      expect(p.inputs!.some((i) => i.role === "person")).toBe(false);
    }

    const nuevo = productor.rehacer!(pedido, plan, { numero: 2, que: "imagen" });
    expect(nuevo.escenas.map((e, i) => e.clipJobId === plan.escenas[i]!.clipJobId)).toEqual([true, false, true, true]);
    const [despues] = await s.terminar(pedido, nuevo);
    expect(despues!.key).not.toBe(antes!.key);
    expect([s.de("voice").length, s.de("image").length, s.de("video").length]).toEqual([1, 5, 5]);
  });

  it("producto-solo: exige la foto, la usa en cada plano y la imagen pasa por el revisor", async () => {
    const s = await montar();
    s.start();
    expect(s.registro.get("producto-solo")!.faltan!(s.preparar("producto-solo").proyecto)).toHaveLength(1);
    const { productor, pedido, proyecto } = s.preparar("producto-solo", { fotos: [await foto(s), await foto(s, "lado.png")] });
    expect(productor.faltan!(proyecto)).toEqual([]);
    await s.terminar(pedido, productor.producir(pedido));
    const imagenes = s.de("image");
    for (const p of imagenes) {
      expect(p.inputs!.map((i) => [i.role, i.key])).toEqual([["product", "producto.png"], ["product", "lado.png"]]);
      expect(p.prompt).toMatch(/luz principal suave[\s\S]*Sin personas/);
    }
    expect(new Set(imagenes.map((p) => /^ESCENA: ([^;]*);/m.exec(p.prompt)![1])).size).toBe(4);
    expect(s.de("text").filter((p) => p.prompt.startsWith(TAREA_REVISION)).length).toBe(imagenes.length);
  });
});

describe("app", () => {
  it("sin grabación no se produce", async () => {
    const s = await montar();
    const { productor, pedido, proyecto } = s.preparar("app", { avatares: ["x"] });
    expect(productor.faltan!(proyecto)).toEqual([expect.stringContaining("grabación")]);
    expect(() => productor.producir(pedido)).toThrow("grabación");
    expect(s.ctx.queue.group(proyecto.id)).toEqual([]);
  });

  it("alterna a la persona con la grabación muda en un celular, y con voz fija entrega dos versiones", async () => {
    const s = await montar();
    s.start();
    const { id } = await s.ctx.services.avatares.crear({ descripcion: "Mujer de 30 años", motor: "mock" });
    await s.ctx.queue.idle(grupoDe(id));
    s.ctx.services.avatares.elegir(id, s.ctx.services.avatares.obtener(id).recomendada!);
    await s.ctx.queue.idle(grupoDe(id));
    // Verde al principio y azul al final, con sonido, más corta que lo que se narra encima.
    const video = await s.guardar("grabacion.mp4", "-f", "lavfi", "-i", "color=0x00c000:s=90x196:r=24:d=1,format=yuv420p", "-f", "lavfi", "-i", "color=0x0000d0:s=90x196:r=24:d=1,format=yuv420p",
      "-f", "lavfi", "-i", "sine=f=900:d=2", "-filter_complex", "[0][1]concat=n=2[v]", "-map", "[v]", "-map", "2:a");
    const { productor, pedido } = s.preparar("app", { video, avatares: [id], opciones: { modoVoz: "fija" } });
    const plan = productor.producir(pedido);
    const [original, fija] = await s.terminar(pedido, plan);
    expect(plan.versiones.map((v) => v.nombre)).toEqual(["Voz original", "Voz fija"]);
    expect(original!.key).not.toBe(fija!.key);
    expect(original!.avisos).toEqual([expect.stringContaining("Tu grabación dura 2.0 s")]);

    // Las escenas 1 y 3 muestran la grabación (la 3 presenta el producto); en la 2 y la 4 habla la persona.
    expect(plan.escenas.map((e) => !!e.imagenJobId)).toEqual([false, true, false, true]);
    expect([s.de("voice").length, s.de("image").length, s.de("video").length]).toEqual([1, 2, 2]);
    expect(s.de("video").map((p) => p.speech?.text).sort()).toEqual([VOCES[1], VOCES[3]].sort());
    for (const p of s.de("image")) {
      expect(p.inputs!.length).toBeGreaterThan(0);
      expect(p.inputs!.every((i) => i.role === "person" && i.label === "A")).toBe(true);
      expect(p.prompt).toContain("No se ve ninguna pantalla");
    }
    const [primera, tercera] = await Promise.all([clipDe(s, plan, 1), clipDe(s, plan, 3)]);
    expect(sonda(primera).map((x) => x.codec_type)).toEqual(["video"]);
    expect(cerca(color(primera, 1, [0.5, 0.36]), [0, 192, 0])).toBe(true);
    expect(cerca(color(tercera, 1.9, [0.5, 0.36]), [0, 0, 208])).toBe(true);
    expect(() => productor.rehacer!(pedido, plan, { numero: 1, que: "clip" })).toThrow("tu grabación");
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

it("se registra en producción cuando existe, un productor por formato", async () => {
  const s = await montar();
  const formatos: string[] = [];
  graficos.setup({ ...s.ctx, queue: { ...s.ctx.queue, register: () => {} }, services: { ...s.ctx.services, produccion: { registrar: (p: ProductorFormato) => { formatos.push(...p.formatos); } } } } as unknown as S["ctx"]);
  expect(formatos.sort()).toEqual(["animados", "app", "explicado", "historia-simple", "producto-solo"]);
});
