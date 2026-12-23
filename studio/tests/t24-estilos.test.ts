import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dibujarPuntos } from "../src/server/montage/dibujo.ts";
import type { EntradaMontaje } from "../src/server/montage/montar.ts";
import { clasico, type Estilo } from "../src/server/montage/styles/base.ts";
import { ESTILOS } from "../src/server/montage/styles/index.ts";
import { agrupar, colocar, elegirClave, repartirTexto } from "../src/server/montage/subtitulos.ts";
import { dibujarTarjeta } from "../src/server/montage/tarjeta.ts";
import { grupoDe } from "../src/server/v2/avatar/servicio.ts";
import type { VistaEdicion } from "../src/server/v2/styles/servicio.ts";
import type { Motor, PedidoMotor } from "../src/shared/engine.ts";
import { Guion } from "../src/shared/schemas.ts";
import { appDePrueba } from "./helpers.ts";

const lienzo = { ancho: 180, alto: 320 };
const NUEVOS = Object.entries(ESTILOS).filter(([id]) => id !== "clasico");
let raiz = "";
const TMP = process.env.TMPDIR;
const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
beforeAll(() => {
  raiz = mkdtempSync(join(tmpdir(), "t24-"));
  process.env.TMPDIR = raiz;
  ff("-f", "lavfi", "-i", "color=0x406080:s=180x320:r=30:d=2", "-pix_fmt", "yuv420p", join(raiz, "clip.mp4"));
  ff("-f", "lavfi", "-i", "color=0xff8800:s=64x64", "-frames:v", "1", join(raiz, "foto.png"));
});
afterAll(() => {
  if (TMP === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = TMP;
  rmSync(raiz, { recursive: true, force: true });
});
const cuadro = (ruta: string, seg: number) =>
  execFileSync("ffmpeg", ["-v", "error", "-ss", String(seg), "-i", ruta, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1e8 });
const diferencia = (a: Uint8Array, b: Uint8Array) => a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0) / a.length;
const tarjeta = { titular: "Desayuna donde estés", oferta: "Envío gratis", detalle: "", llamado: "Escríbenos por WhatsApp", marca: "Licuamás", destino: "whatsapp" as const };

describe("estilos", () => {
  const TEXTOS = [
    "¿Mañana, señor Muñoz? ¡Pingüino!", "Ñandú", "Ángel", "electroencefalografistas internacionalización", "Supercalifragilisticoespialidosamenteinolvidable",
    "Solo S/ 1,299.90 hoy 🍓🔥", "Baja -50 % & <más>", "a la y", "Ya",
  ];
  /** Bordes de lo dibujado, en fracciones del cuadro completo. */
  async function bordes(e: Estilo["subtitulos"], palabras: string[], activa: number, avance: number) {
    const cuerpo = e.dibujar(colocar(palabras, e, lienzo), activa, { avance, escena: 0.5, lienzo });
    const px = await dibujarPuntos(180, 320, "0 0 180 320", cuerpo);
    const xs: number[] = [], ys: number[] = [];
    for (let y = 0; y < 320; y++) for (let x = 0; x < 180; x++) if (px[(y * 180 + x) * 4 + 3]! > 40) { xs.push(x / 180); ys.push(y / 320); }
    return { n: xs.length, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  }

  it.each(NUEVOS)("%s: con textos difíciles nada se sale de la zona segura ni de su franja", async (_, { subtitulos: base }) => {
    for (const franja of [base.franja, { desde: 0.67, hasta: 0.8 }]) {
      const e = { ...base, franja };
      for (const t of TEXTOS) for (const b of agrupar(repartirTexto(t, 3), 3, e)) {
        const ps = b.palabras.map((p) => p.text);
        for (const avance of [0.3, 1]) {
          const r = await bordes(e, ps, ps.length - 1, avance);
          expect(r.n, t).toBeGreaterThan(0);
          expect(r.x0, t).toBeGreaterThan(0.06);
          expect(r.x1, t).toBeLessThan(0.94);
          expect(r.y0, t).toBeGreaterThanOrEqual(franja.desde - 0.004);
          expect(r.y1, t).toBeLessThan(franja.hasta + 0.004);
        }
      }
    }
  });

  it("las placas de Bloques no cortan la tilde de la Ñ ni la diéresis, en ninguna fila", async () => {
    const e = ESTILOS.collado2!.subtitulos, L = { ancho: 540, alto: 960 };
    for (const [ps, con, sin] of [[["MAÑANA"], "Ñ", "N"], [["PINGÜINO"], "Ü", "U"], [["Ó", "QUIERAS"], "Ó", "O"]] as const) {
      const alto = async (textos: string[]) => {
        // Solo las letras: se quita el color de las placas.
        const svg = e.dibujar(colocar(textos, e, L), textos.length - 1, { avance: 1, escena: 0, lienzo: L }).replace(/(<rect [^>]*?) fill="[^"]*"\/>(?!<\/clipPath>)/g, '$1 fill="none"/>');
        const px = await dibujarPuntos(540, 960, "0 0 540 960", svg);
        return px.findIndex((_, i) => i % 4 === 3 && px[i]! > 128) / 4 / 540;
      };
      const { palabras } = colocar([...ps], e, L), t = palabras[0]!.tam!;
      const acento = (await alto(ps.map((p) => p.replace(con, sin)))) - (await alto([...ps]));
      expect(acento / t, con).toBeGreaterThan(con === "Ü" ? 0.12 : 0.16);
    }
  });

  it("Contraste no subraya una línea que sigue vacía", () => {
    const e = ESTILOS.metal!.subtitulos, bloque = colocar(["DONDE", "QUIERAS"], e, lienzo);
    expect(new Set(bloque.palabras.map((p) => p.y)).size).toBe(2);
    const raya = (activa: number) => e.dibujar(bloque, activa, { avance: 1, escena: 0, lienzo }).includes("<path");
    expect([raya(0), raya(1)]).toEqual([false, true]);
  });

  it("cada moneda va junto a su cifra", () => {
    const e = ESTILOS.casa!.subtitulos;
    const de = (t: string) => agrupar(t.split(" ").map((text, i) => ({ text, start: i * 0.4, end: i * 0.4 + 0.4 })), 6, e).flatMap((b) => b.palabras.map((p) => p.text));
    for (const precio of ["$ 99", "US$ 99", "Bs 99", "Bs. 99", "€ 99", "₡ 900", "S/ 99", "PEN 99"]) {
      expect(de(`solo ${precio} hoy`)).toEqual(["solo", precio, "hoy"]);
      expect(de(`${precio} hoy`)).toEqual([precio, "hoy"]);
    }
    expect(de("solo 99 $ 2 cuotas")).toEqual(["solo", "99 $", "2", "cuotas"]);
  });

  it("no se pierde ninguna palabra, y el precio va entero y es lo que destaca", () => {
    const e = ESTILOS.casa!.subtitulos, bloques = agrupar(repartirTexto("Con Licuamás solo S/ 99 al mes 😀", 4), 4, e);
    const palabras = bloques.flatMap((b) => b.palabras.map((p) => p.text));
    expect(palabras).toEqual(["Con", "Licuamás", "solo", "S/ 99", "al", "mes"]);
    const suyo = bloques.find((b) => b.palabras.some((p) => p.text === "S/ 99"))!.palabras.map((p) => p.text);
    expect(suyo[elegirClave(suyo)]).toBe("S/ 99");
    // El estilo de siempre no cambia.
    expect(agrupar(repartirTexto("solo S/ 99 hoy", 2), 2, clasico.subtitulos).flatMap((b) => b.palabras)).toHaveLength(4);
    expect(colocar(["Año", "S/ 99"], ESTILOS.minusculas!.subtitulos, lienzo).palabras.map((p) => p.texto)).toEqual(["año", "S/ 99"]);
  });

  it.each(Object.entries(ESTILOS))("%s: los textos de la tarjeta se leen sobre su color", (_, { tarjeta: t }) => {
    const luz = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0);
    const contraste = (a: string, b: string) => { const [x, y] = [luz(a), luz(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
    for (const f of t.fondo) { expect(contraste(t.texto, f)).toBeGreaterThan(4.5); expect(contraste(t.acento, f)).toBeGreaterThan(4.5); }
    for (const [a, b] of [[t.sobreAcento, t.acento], [t.sobreBoton, t.boton], [t.sobreBoton, t.botonWhatsapp]]) expect(contraste(a!, b!)).toBeGreaterThan(4.5);
  });

  it("cada estilo da un video válido y distinto, y la tarjeta final queda limpia", async () => {
    const { ctx } = await appDePrueba();
    for (const f of ["clip.mp4", "foto.png"]) await ctx.storage.put(f, { path: join(raiz, f) }, "application/octet-stream");
    const entrada: EntradaMontaje = {
      escenas: ["¿Otra mañana sin desayunar?", "Con Licuamás solo S/ 99"].map((texto) => ({ clipKey: "clip.mp4", texto, seconds: 1.2 })),
      tarjeta: { ...tarjeta, fotoKey: "foto.png", seconds: 1 }, salida: lienzo,
    };
    const vistos: { id: string; escenas: Buffer[] }[] = [];
    for (const [id, e] of Object.entries(ESTILOS)) {
      const r = await ctx.services.montaje.montar({ ...entrada, estilo: id }), ruta = await ctx.storage.local(r.key);
      const { streams } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", ruta], { encoding: "utf8" }));
      expect(streams.map((s: any) => [s.codec_name, s.width])).toEqual([["h264", 180], ["aac", undefined]]);
      for (const s of streams) expect(Number(s.duration)).toBeCloseTo(3.4, 1);
      vistos.push({ id, escenas: [cuadro(ruta, 1.1), cuadro(ruta, 2.3)] });
      const dir = join(raiz, `tarjeta-${id}`);
      mkdirSync(dir);
      await dibujarTarjeta({ textos: tarjeta, foto: join(raiz, "foto.png"), lienzo, estilo: e.tarjeta, dir, salida: join(dir, "t.png") });
      expect(diferencia(cuadro(ruta, 2.45), cuadro(join(dir, "t.png"), 0)), id).toBeLessThan(5);
    }
    for (const [i, a] of vistos.entries()) for (const b of vistos.slice(i + 1))
      for (const k of [0, 1]) expect(diferencia(a.escenas[k]!, b.escenas[k]!), `${a.id} y ${b.id}`).toBeGreaterThan(2);
    // Sin elegir nada sale lo mismo que con el estilo de siempre.
    const normal = await ctx.services.montaje.montar(entrada);
    expect(cuadro(await ctx.storage.local(normal.key), 1.1).equals(vistos.find((v) => v.id === "clasico")!.escenas[0]!)).toBe(true);
  }, 60_000);
});

const guion = Guion.parse({
  titulo: "Desayuno", angulo: "",
  escenas: ["¿Sales sin desayunar?", "Hasta que probé Licuamás.", "Pide la tuya hoy."].map((voz, i) => ({
    numero: i + 1, objetivo: ["gancho", "producto", "oferta"][i], voz, tipo: "dialogo", hablante: "Ana", queSeVe: `escena ${i + 1}`,
  })),
  cierre: { titular: "Licuamás", oferta: "x", llamado: "Compra", voz: "Te espera." }, copy: { titulo: "t", textoPrincipal: "x" },
});

/** Un proyecto con su video ya producido y un motor que cuenta los pedidos. */
async function producido(opciones: Record<string, string> = {}) {
  const s = await appDePrueba({ ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320", MOTOR: "espia" }), { ctx } = s;
  const mock = ctx.engines.list().find((m) => m.id === "mock")!, pedidos: PedidoMotor[] = [];
  ctx.engines.register({ ...mock, id: "espia", nombre: "Espía", async start(p, signal) { pedidos.push(p); return mock.start(p, signal); } } satisfies Motor);
  s.start();
  const { proyectos, avatares } = ctx.services;
  const version = (paso: string) => proyectos.ver(id).pasos.find((x) => x.id === paso)!.version;
  const aprobar = (paso: string) => proyectos.aprobar(id, paso, { version: version(paso), aceptarAvisos: true });
  const persona = await avatares.crear({ descripcion: "Mujer de 30 años", motor: "mock" });
  await ctx.queue.idle(grupoDe(persona.id));
  avatares.elegir(persona.id, avatares.obtener(persona.id).recomendada!);
  await ctx.queue.idle(grupoDe(persona.id));
  const { id } = proyectos.crear({ datos: { formato: "ugc-sin-producto", opciones, brief: { marca: "Licuamás", queVende: "licuadora portátil", pais: "PE" } } });
  const idea = (x: string) => ({ id: x, texto: "Algo", supuestos: [] });
  await aprobar("datos");
  proyectos.guardar(id, "estrategia", () => ({ dolores: [idea("d")], deseos: [idea("e")], objeciones: [idea("o")], mecanismo: { problema: idea("p"), solucion: idea("s") }, supuestos: [], escrito: [] }));
  await aprobar("estrategia");
  proyectos.guardar(id, "angulos", () => ({ propuestos: [{ id: "g1", nombre: "g1", motivacion: "", gancho: "Hola", situacion: "", escrito: [] }], elegidos: ["g1"] }));
  await aprobar("angulos");
  proyectos.guardar(id, "guiones", (_, version) => ({ guiones: [{ id: "g1", version, guion, avisos: [], escrito: [], huella: "" }] }));
  await aprobar("guiones");
  proyectos.editar(id, "avatar", { version: version("avatar"), cambio: { personas: [{ etiqueta: "A", avatarId: persona.id }] } });
  await aprobar("avatar");
  proyectos.ejecutar(id, "produccion");
  await ctx.queue.idle(id, 60_000);
  const BASE = `/api/proyectos/${id}/produccion/g1`;
  const pedir = async (ruta: string, body?: unknown) => {
    const r = await s.app.request(`${BASE}/${ruta}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const cuerpo = await r.json() as any;
    return { status: r.status, error: cuerpo.error as string | undefined, ediciones: cuerpo.ediciones as VistaEdicion[] };
  };
  const video = () => ctx.services.produccion.ver(id).videos[0]!;
  const versiones = () => proyectos.leer(id, "produccion")!.videos[0]!.versiones;
  const terminar = async () => { await ctx.queue.idle(id, 60_000); return (await pedir("ediciones")).ediciones; };
  expect(video()).toMatchObject({ estado: "listo", error: null });
  pedidos.length = 0;
  return { ...s, id, pedidos, pedir, video, versiones, terminar, proyectos, aprobar };
}
const actual = (l: VistaEdicion[]) => l.filter((e) => e.actual).map((e) => e.estilo);

it("la lista de estilos coincide con el catálogo", async () => {
  const s = await appDePrueba();
  const { estilos, porDefecto } = await (await s.app.request("/api/estilos")).json() as any;
  expect(porDefecto).toBe("clasico");
  expect(estilos.map((e: any) => e.id)).toEqual(["clasico", ...s.ctx.services.catalogo.todo.opciones.estilo.map((o) => o.id)]);
  for (const e of estilos) { expect(e.nombre).toBe(ESTILOS[e.id]!.nombre); expect(e.descripcion).toMatch(/\.$/); }
});

it("reeditar no pide nada al motor, conserva lo anterior y permite volver", async () => {
  const s = await producido();
  const antes = s.versiones()[0]!, trabajos = s.ctx.queue.group(s.id).length;
  const original = readFileSync(await s.ctx.storage.local(antes.key));
  await s.aprobar("produccion");

  const r = await s.pedir("reeditar", { estilo: "metal" });
  expect(r.status).toBe(202);
  expect(r.ediciones.map((e) => [e.estilo, e.actual])).toEqual([["clasico", true], ["metal", false]]);
  // Repetir el pedido no monta dos veces.
  await s.pedir("reeditar", { estilo: "metal" });
  let l = await s.terminar();
  expect(l.map((e) => [e.estilo, e.estado, e.actual])).toEqual([["clasico", "listo", false], ["metal", "listo", true]]);
  expect(s.ctx.queue.group(s.id).slice(trabajos).map((t) => t.type)).toEqual(["estilos.montaje"]);
  expect(s.pedidos).toEqual([]);

  const nueva = s.versiones()[0]!;
  expect(nueva).toMatchObject({ nombre: antes.nombre, jobId: antes.jobId, avisos: antes.avisos, seconds: antes.seconds, entrada: { ...antes.entrada, estilo: "metal" } });
  expect(nueva.key).not.toBe(antes.key);
  expect(s.video()).toMatchObject({ estado: "listo", versiones: [{ key: nueva.key }] });
  // El video cambió: hay que volver a aprobarlo.
  expect(s.proyectos.ver(s.id).pasos.find((p) => p.id === "produccion")!.estado).toBe("listo");
  expect(readFileSync(await s.ctx.storage.local(antes.key)).equals(original)).toBe(true);

  // Usar la que ya se ve no cambia nada, tampoco la aprobación.
  await s.aprobar("produccion");
  const vista = s.proyectos.ver(s.id);
  await s.pedir(`ediciones/${l[1]!.id}/usar`, {});
  expect(s.proyectos.ver(s.id)).toEqual(vista);

  l = (await s.pedir(`ediciones/${l[0]!.id}/usar`, {})).ediciones;
  expect(actual(l)).toEqual(["clasico"]);
  expect(s.versiones()[0]).toMatchObject({ key: antes.key, avisos: antes.avisos });
  // Pedir un estilo ya montado lo recupera sin trabajo nuevo.
  expect(actual((await s.pedir("reeditar", { estilo: "metal" })).ediciones)).toEqual(["metal"]);
  expect(s.ctx.queue.group(s.id)).toHaveLength(trabajos + 1);

  expect((await s.pedir("reeditar", { estilo: "otro" })).status).toBe(400);
  expect((await s.pedir("reeditar", { estilo: "toString" })).status).toBe(400);
  expect((await s.pedir("reeditar", { estilo: "metal", version: "Otra" })).status).toBe(404);
  expect((await s.pedir("ediciones/nada/usar", {})).status).toBe(404);

  const claves = (await s.terminar()).map((e) => e.key!);
  await s.proyectos.borrar(s.id);
  for (const k of claves) expect(await s.ctx.storage.head(k)).toBeNull();
  expect(s.ctx.db.prepare("SELECT COUNT(*) AS n FROM ediciones_v2").get()!.n).toBe(0);
}, 90_000);

it("dos a la vez se conservan las dos; si falla o se cancela, el video sigue igual", async () => {
  const s = await producido();
  const { montaje } = s.ctx.services, montar = montaje.montar;
  // La primera termina después que la segunda: aun así queda la última pedida.
  let soltar = () => {};
  const espera = new Promise<void>((ok) => { soltar = ok; });
  montaje.montar = async (e, o) => { if (e.estilo === "casa") await espera; else setTimeout(soltar, 50); return montar(e, o); };
  await Promise.all([s.pedir("reeditar", { estilo: "casa" }), s.pedir("reeditar", { estilo: "apple" })]);
  let l = await s.terminar();
  expect(l.map((e) => [e.estilo, e.estado])).toEqual([["clasico", "listo"], ["casa", "listo"], ["apple", "listo"]]);
  expect(new Set(l.map((e) => e.key)).size).toBe(3);
  expect(actual(l)).toEqual(["apple"]);

  const { key } = s.versiones()[0]!;
  montaje.montar = async () => { throw new Error("sin disco"); };
  await s.pedir("reeditar", { estilo: "collado2" });
  l = await s.terminar();
  expect(l.at(-1)).toMatchObject({ estilo: "collado2", estado: "fallido", error: "sin disco", actual: false });
  expect((await s.pedir(`ediciones/${l.at(-1)!.id}/usar`, {})).status).toBe(409);

  montaje.montar = (_, o) => new Promise((_ok, mal) => { o!.signal!.addEventListener("abort", () => mal(o!.signal!.reason)); });
  const { id } = (await s.pedir("reeditar", { estilo: "rotulador" })).ediciones.at(-1)!;
  await expect(s.aprobar("produccion")).rejects.toMatchObject({ status: 409, message: expect.stringContaining("Se está cambiando el estilo") });
  while (s.ctx.queue.group(s.id).at(-1)!.status !== "corriendo") await new Promise((r) => setTimeout(r, 5));
  expect((await s.pedir(`ediciones/${id}/cancelar`, {})).ediciones.at(-1)).toMatchObject({ estado: "cancelado", actual: false });
  expect(s.versiones()[0]!.key).toBe(key);
  await s.aprobar("produccion");
  expect(s.video()).toMatchObject({ estado: "listo", error: null });

  // Volver a pedir lo que falló lo intenta otra vez, sin dejar el intento roto en la lista.
  montaje.montar = montar;
  await s.pedir("reeditar", { estilo: "collado2" });
  l = await s.terminar();
  expect(l.filter((e) => e.estilo === "collado2").map((e) => e.estado)).toEqual(["listo"]);
  expect(actual(l)).toEqual(["collado2"]);
  expect(s.pedidos).toEqual([]);
}, 90_000);

it("al rehacer una escena, el video nuevo sale con el estilo elegido en cada versión", async () => {
  const s = await producido({ modoVoz: "fija", estilo: "apple" });
  expect(s.versiones().map((v) => v.entrada!.estilo)).toEqual(["apple", "apple"]);
  await s.pedir("reeditar", { estilo: "minusculas" });
  let l = await s.terminar();
  expect(l.filter((e) => e.actual).map((e) => [e.version, e.estilo])).toEqual([["Voz original", "minusculas"], ["Voz fija", "minusculas"]]);
  await s.pedir("reeditar", { estilo: "casa", version: "Voz fija" });
  expect(actual(await s.terminar())).toEqual(["minusculas", "casa"]);

  // Se pide otro estilo y, antes de que termine, se rehace una escena.
  const { montaje } = s.ctx.services, montar = montaje.montar;
  let soltar = () => {}, primera = true;
  const espera = new Promise<void>((ok) => { soltar = ok; });
  montaje.montar = async (e, o) => { if (primera) { primera = false; await espera; } return montar(e, o); };
  await s.pedir("reeditar", { estilo: "metal", version: "Voz original" });
  while (primera) await new Promise((r) => setTimeout(r, 5));
  const viejas = s.versiones();
  s.ctx.services.produccion.rehacer(s.id, "g1", { numero: 2, que: "clip" });
  while (s.versiones().some((v, i) => v.jobId === viejas[i]!.jobId)) await new Promise((r) => setTimeout(r, 20));
  const original = s.versiones()[0]!;
  expect(original.entrada!.estilo).toBe("metal");
  expect(original.entrada!.escenas[1]!.clipKey).not.toBe(viejas[0]!.entrada!.escenas[1]!.clipKey);
  soltar();
  l = await s.terminar();
  // La edición del video viejo se guarda, pero no pisa al nuevo.
  expect(s.versiones().map((v) => v.entrada!.estilo)).toEqual(["metal", "casa"]);
  expect(s.versiones()[0]!.key).toBe(original.key);
  expect(l.filter((e) => e.estilo === "metal" && e.version === "Voz original").map((e) => [e.estado, e.actual])).toEqual([["listo", false], ["listo", true]]);
  // Lo único que se pidió al motor es el clip rehecho.
  expect(s.pedidos.map((p) => p.kind)).toEqual(["video"]);
}, 120_000);

it("todo video entregado queda en el historial, aunque nadie haya abierto las ediciones", async () => {
  const s = await producido(), primero = s.versiones()[0]!;
  s.ctx.services.produccion.rehacer(s.id, "g1", { numero: 2, que: "clip" });
  await s.ctx.queue.idle(s.id, 60_000);
  const filas = () => s.ctx.db.prepare("SELECT key, estilo FROM ediciones_v2 ORDER BY seq").all().map((f) => [f.key, f.estilo]);
  expect(filas()).toEqual([[primero.key, "clasico"], [s.versiones()[0]!.key, "clasico"]]);
  const l = await s.terminar();
  expect(l.map((e) => e.actual)).toEqual([false, true]);
  // Se puede volver al primero, y de ahí rehacer sigue funcionando.
  expect((await s.pedir(`ediciones/${l[0]!.id}/usar`, {})).ediciones.map((e) => e.actual)).toEqual([true, false]);
  expect(s.video().estado).toBe("listo");
}, 90_000);

it("la V1 también acepta un estilo y rechaza uno que no existe", async () => {
  const s = await appDePrueba({ ENGINE_POLL_MS: "5", VIDEO_SALIDA: "180x320" });
  const { montaje } = s.ctx.services, montar = montaje.montar, usados: unknown[] = [];
  montaje.montar = (e, o) => { usados.push(e.estilo); return montar(e, o); };
  const brief = { marca: "Licuamás", queVende: "Licuadora", publico: "Todos", dolor: "Prisa", oferta: "Envío gratis", pais: "PE" };
  const crear = (estilo: string) => s.json("/api/videos", { brief, carrito: [{ tematica: "mecanismo-3d", clips: 3, estilo }] });
  expect((await crear("nada")).status).toBe(400);
  s.start();
  const { videos: [v] } = await (await crear("collado2")).json() as any;
  await s.ctx.queue.idle(v.id, 60_000);
  expect(s.ctx.services.videos.ver(v.id).estado).toBe("completado");
  expect(usados).toEqual(["collado2"]);
}, 60_000);
