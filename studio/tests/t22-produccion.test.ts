import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { grupoDe } from "../src/server/v2/avatar/servicio.ts";
import { maxHabla } from "../src/server/v2/production/personas.ts";
import { asignarLetras, FORMATOS_PERSONAS, planear, type FormatoPersonas } from "../src/server/v2/production/plan.ts";
import type { EstimacionProyecto, VistaProduccion } from "../src/server/v2/production/tipos.ts";
import { repartirVoz } from "../src/server/v2/production/trabajos.ts";
import type { Motor, PedidoImagen, PedidoMotor, PedidoVideo } from "../src/shared/engine.ts";
import { Guion } from "../src/shared/schemas.ts";
import { appDePrueba } from "./helpers.ts";

const env = { ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320", MOTOR: "espia" };
const DOS = ["podcast", "dualcast", "sketch"];
const FOTO = "foto-producto.png";
const limpiar: (() => void)[] = [];
afterEach(() => { for (const f of limpiar.splice(0)) f(); });

const LINEAS = [["gancho", "¿Sales sin desayunar?"], ["problema", "A mí me pasaba."], ["producto", "Hasta que probé Licuamás."], ["oferta", "Pide la tuya hoy."]] as const;
/** Con dos personas, Ana y Luis se turnan; así cada línea tiene dueño conocido. */
const guionDe = (formato: string, titulo = "Desayuno"): Guion => Guion.parse({
  titulo, angulo: "",
  escenas: LINEAS.map(([objetivo, voz], i) => ({
    numero: i + 1, objetivo, voz, tipo: formato === "voz-en-off" ? "narrador" : "dialogo",
    hablante: DOS.includes(formato) && i % 2 ? "Luis" : "Ana", queSeVe: `${titulo}, escena ${i + 1}: Ana prepara la mañana`, inicio: i * 3, fin: i * 3 + 3,
  })),
  cierre: { titular: "Licuamás", oferta: "Oferta inventada", llamado: "Compra", voz: "Licuamás te espera." },
  copy: { titulo: "t", textoPrincipal: "x" },
});

type App = Awaited<ReturnType<typeof appDePrueba>>;
interface Espia { pedidos: PedidoMotor[]; fallar(p: PedidoMotor): boolean; retener(p: PedidoMotor): boolean }
async function abrir(dir?: string) {
  const s = await appDePrueba(env, dir);
  const espia: Espia = { pedidos: [], fallar: () => false, retener: () => false };
  const mock = s.ctx.engines.list().find((m) => m.id === "mock")!;
  s.ctx.engines.register({
    ...mock, id: "espia", nombre: "Espía",
    async start(p, signal) { espia.pedidos.push(p); return espia.fallar(p) ? { externalId: "roto" } : mock.start(p, signal); },
    async poll(id, p) {
      if (id === "roto") return { status: "failed", error: "fallo de prueba", retryable: false };
      return espia.retener(p) ? { status: "running" } : mock.poll(id, p);
    },
  } satisfies Motor);
  await s.ctx.storage.put(FOTO, { path: foto() }, "image/png");
  s.start();
  return { ...s, espia, ...cliente(s, espia) };
}
function carpeta() {
  const dir = mkdtempSync(join(tmpdir(), "t22-"));
  limpiar.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function foto() {
  const ruta = join(carpeta(), "foto.png");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=green:s=64x64", "-frames:v", "1", ruta]);
  return ruta;
}
function cliente(s: App, espia: Espia) {
  const { proyectos, avatares } = s.ctx.services;
  const idea = (id: string) => ({ id, texto: "Algo", supuestos: [] });
  const pedir = async (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
    const r = await s.app.request(`/api/proyectos/${path}`, body === undefined ? {} : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, cuerpo: (r.status === 204 ? null : await r.json()) as any };
  };
  const estado = (id: string, paso: string) => proyectos.ver(id).pasos.find((p) => p.id === paso)!;
  const aprobar = (id: string, paso: string) => proyectos.aprobar(id, paso, { version: estado(id, paso).version, aceptarAvisos: true });
  /** Un avatar listo, sin contar lo que cuesta crearlo. */
  const persona = async (nombre: string) => {
    const { id } = await avatares.crear({ nombre, descripcion: "Persona de 35 años", motor: "mock" });
    await s.ctx.queue.idle(grupoDe(id));
    avatares.elegir(id, avatares.obtener(id).recomendada!);
    await s.ctx.queue.idle(grupoDe(id));
    return id;
  };
  /** Proyecto con los guiones aprobados, sin pasar por la IA de texto. */
  const conGuiones = async (formato: string, { opciones = {}, guiones = [guionDe(formato)] }: { opciones?: Record<string, string>; guiones?: Guion[] } = {}) => {
    const { id } = proyectos.crear({ datos: {
      formato, opciones, brief: { marca: "Licuamás", queVende: "licuadora portátil", oferta: "Envío gratis en Lima", precio: "S/ 99", pais: "PE", fotosProducto: formato === "ugc-sin-producto" ? [] : [FOTO] },
    } });
    await aprobar(id, "datos");
    proyectos.guardar(id, "estrategia", () => ({ dolores: [idea("d")], deseos: [idea("e")], objeciones: [idea("o")], mecanismo: { problema: idea("p"), solucion: idea("s") }, supuestos: [], escrito: [] }));
    await aprobar(id, "estrategia");
    const ids = guiones.map((_, i) => `g${i + 1}`);
    proyectos.guardar(id, "angulos", () => ({ propuestos: ids.map((x) => ({ id: x, nombre: x, motivacion: "", gancho: "Hola", situacion: "", escrito: [] })), elegidos: ids }));
    await aprobar(id, "angulos");
    proyectos.guardar(id, "guiones", (_, version) => ({ guiones: guiones.map((guion, i) => ({ id: ids[i]!, version, guion, avisos: [], escrito: [], huella: "" })) }));
    await aprobar(id, "guiones");
    return id;
  };
  const conPersonas = async (id: string, avatarIds: string[]) => {
    const personas = avatarIds.map((avatarId, i) => ({ etiqueta: "AB"[i], avatarId }));
    const r = await pedir(`${id}/pasos/avatar`, { version: estado(id, "avatar").version, cambio: { personas } }, "PUT");
    expect(r.cuerpo.error).toBeUndefined();
    await aprobar(id, "avatar");
  };
  const listo = async (formato: string, avatarIds: string[], extra?: Parameters<typeof conGuiones>[1]) => {
    const id = await conGuiones(formato, extra);
    await conPersonas(id, avatarIds);
    return id;
  };
  const producir = async (id: string) => { const r = await pedir(`${id}/pasos/produccion/ejecutar`, {}); expect(r.cuerpo.error).toBeUndefined(); };
  const ver = async (id: string) => (await pedir(`${id}/produccion`)).cuerpo as VistaProduccion;
  const terminar = async (id: string) => { await s.ctx.queue.idle(id, 80_000); return ver(id); };
  const de = <K extends PedidoMotor["kind"]>(kind: K) => espia.pedidos.filter((p) => p.kind === kind) as Extract<PedidoMotor, { kind: K }>[];
  return { pedir, estado, aprobar, persona, conGuiones, conPersonas, listo, producir, ver, terminar, de, proyectos };
}
const personasDe = (p: PedidoImagen | PedidoVideo) => p.inputs!.filter((i) => i.role === "person");
const pista = (ruta: string, tipo: "v" | "a") =>
  JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", tipo, "-show_streams", "-of", "json", ruta], { encoding: "utf8" })).streams[0];

describe("plan", () => {
  const plan = (formato: FormatoPersonas) => planear({ formato, guion: guionDe(formato), conFotos: true, vozFija: false });

  it("la voz sigue sobre la toma del producto y sobre la tarjeta, sin clips de más", () => {
    const p = plan("ugc-con-producto");
    expect(p.hablas.map((h) => [h.numero, h.tramos.map((t) => t.id)])).toEqual([[1, ["1"]], [2, ["2", "3"]], [4, ["4", "cierre"]]]);
    expect(p.visuales.map((v) => v.numero)).toEqual([1, 2, 3, 4]);
    expect(p.narraciones).toEqual([]);
    expect(new Set(p.visuales.map((v) => /Encuadre: (.*?)\./.exec(v.queSeVe)![1])).size).toBe(4);
    expect(new Set(p.visuales.map((v) => /es en (.*?)\.$/.exec(v.queSeVe)![1])).size).toBe(4);
  });
  it("en la pantalla dividida un clip hablado cubre dos demostraciones", () => {
    const p = plan("pantalla-dividida");
    expect(p.aspecto).toBe("1:1");
    expect(p.tomas.map((t) => t.cuadros)).toEqual([[1, 5], [2, 5], [3, 6], [4, 6]]);
    expect(p.visuales.filter((v) => v.numero > 4).every((v) => v.nombre)).toBe(true);
  });
  it("el pódcast repite su estudio; en el dualcast cada persona tiene su lugar y se alterna con la pantalla dividida", () => {
    expect(plan("podcast").visuales.every((v) => v.fotograma!.startsWith("Estudio de pódcast"))).toBe(true);
    const dual = plan("dualcast");
    expect(dual.tomas.map((t) => t.cuadros)).toEqual([[1, 5], [2], [3], [6, 4]]);
    expect(dual.visuales.filter((v) => v.numero > 4).map((v) => v.nombre)).toEqual(["Persona B escuchando", "Persona A escuchando"]);
    const lugar = (q: string) => [...new Set(dual.visuales.filter((v) => v.quien === q).map((v) => v.fotograma!.split(".")[0]))];
    expect([lugar("A").length, lugar("B").length]).toEqual([1, 1]);
    expect(lugar("A")).not.toEqual(lugar("B"));
  });
  it("corta la voz de un clip en trozos contiguos, por una pausa", () => {
    const onda = { duracion: 6, habla: { inicio: 0.5, fin: 5.5 }, silencios: [{ inicio: 2.9, fin: 3.3 }, { inicio: 4.4, fin: 4.6 }] };
    const [a, b] = repartirVoz(["Hola qué tal estás", "Muy bien gracias hoy"], onda);
    expect(a!.fin).toBeCloseTo(3.1);
    expect(b).toMatchObject({ inicio: a!.fin, fin: 5.75 });
  });
  it("una pausa no sirve para dos cortes", () => {
    const tramos = repartirVoz(["Compra hoy la tuya", "Ya", "Licuamás"], { duracion: 5, habla: { inicio: 0.2, fin: 4.8 }, silencios: [{ inicio: 3.1, fin: 3.3 }] });
    const cortes = tramos.slice(1).map((t) => t.inicio);
    expect(cortes).toContain(3.2);
    expect(cortes[1]! - cortes[0]!).toBeGreaterThan(0.2);
    expect(tramos.map((t) => t.fin)).toEqual([...cortes, 5]);
  });
  it("ninguna frase pasa del clip más largo: la que no cabe se parte en una pausa", () => {
    const guion = guionDe("ugc-con-producto");
    const larga = "Yo salía cada mañana sin desayunar y llegaba cansada al trabajo. Hasta que una amiga me contó cómo se prepara un batido en medio minuto, sin cables.";
    guion.escenas[1]!.voz = larga;
    for (const formato of FORMATOS_PERSONAS) for (const maxHabla of [undefined, 6]) {
      const p = planear({ formato, guion, conFotos: true, vozFija: false, maxHabla });
      expect(Math.max(...p.visuales.map((v) => v.segundos!))).toBeLessThanOrEqual(maxHabla ?? 8);
      expect(p.guion.escenas.map((e) => e.voz).join(" ")).toBe(guion.escenas.map((e) => e.voz).join(" "));
    }
    const p = planear({ formato: "ugc-con-producto", guion, conFotos: true, vozFija: false });
    expect(p.guion.escenas.map((e) => e.numero)).toEqual([1, 2, 5, 3, 4]);
    expect(p.guion.escenas[1]!.voz).toMatch(/trabajo\.$/);
    expect(p.visuales.find((v) => v.numero === 5)!.nombre).toBe("Escena 2, parte 2");
    expect(["", "x", "2", "99", "6", "7.9"].map(maxHabla)).toEqual([8, 8, 8, 8, 6, 7]);
  });
  it("cada nombre tiene una letra en todos los guiones, y solo cambia si dos que conversan la comparten", () => {
    const con = (...n: string[]) => { const g = guionDe("podcast"); g.escenas.forEach((e, i) => { e.hablante = n[i % n.length]!; }); return g; };
    expect(asignarLetras([con("Ana", "Luis"), con("Luis", "Ana"), con("Eva", "Luis")]).letras).toEqual({ Ana: "A", Luis: "B", Eva: "A" });
    expect(asignarLetras([con("Luis", "Ana")], { Ana: "A", Luis: "B" }).letras).toEqual({ Ana: "A", Luis: "B" });
    expect(asignarLetras([con("Ana", "Eva")], { Ana: "A", Eva: "A" })).toEqual({ letras: { Ana: "A", Eva: "B" } });
    expect(asignarLetras([con("Ana", "Luis"), con("Eva", "Luis"), con("Ana", "Eva")]).choque).toEqual(["Ana", "Eva"]);
  });
});

it("los ocho formatos salen completos, con las personas en cada escena y cada línea en su boca", async () => {
  const s = await abrir();
  const avatares = [await s.persona("Rosa"), await s.persona("Beto")];
  const refs = avatares.map((id, i) => s.ctx.services.avatares.referencias(id, "AB"[i]));
  const proyectos: { formato: string; id: string; minimo: number }[] = [];
  for (const formato of FORMATOS_PERSONAS) {
    const id = await s.listo(formato, avatares.slice(0, DOS.includes(formato) ? 2 : 1), { guiones: [guionDe(formato, `Caso ${formato}`)] });
    proyectos.push({ formato, id, minimo: ((await s.pedir(`${id}/produccion/estimacion`)).cuerpo as EstimacionProyecto).minimo });
  }
  expect(s.espia.pedidos).toEqual([]);
  for (const { id } of proyectos) await s.producir(id);
  for (const { formato, id, minimo } of proyectos) {
    const { videos: [v] } = await s.terminar(id);
    expect([formato, v!.estado, v!.error]).toEqual([formato, "listo", null]);
    expect(v!.versiones.map((x) => x.nombre)).toEqual([formato === "voz-en-off" ? "Narración" : "Voz original"]);
    const ruta = await s.ctx.storage.local(v!.versiones[0]!.key);
    const video = pista(ruta, "v"), audio = pista(ruta, "a");
    expect([video.width, video.height]).toEqual([180, 320]);
    expect(Math.abs(Number(video.duration) - Number(audio.duration))).toBeLessThan(0.1);
    const { entrada } = s.proyectos.leer(id, "produccion")!.videos[0]!.versiones[0]!;
    expect(entrada!.tarjeta).toMatchObject({ oferta: "Envío gratis en Lima", llamado: "Escríbenos por WhatsApp" });
    // Lo estimado es lo que de verdad se pide: cada imagen lleva su revisión.
    const cuenta = (t: string) => s.ctx.queue.group(id).filter((x) => x.type === t).length;
    expect([formato, 2 * cuenta("escena.imagen") + cuenta("escena.clip") + cuenta("voz.narracion")]).toEqual([formato, minimo]);
  }
  expect(s.espia.pedidos).toHaveLength(proyectos.reduce((n, p) => n + p.minimo, 0));
  for (const p of [...s.de("image"), ...s.de("video")]) {
    const suyas = personasDe(p);
    expect(suyas.length).toBeGreaterThan(0);
    for (const [i, label] of ["A", "B"].entries()) expect([[], refs[i]]).toContainEqual(suyas.filter((x) => x.label === label));
    if (/Caso (ugc|pantalla|moda|voz)/.test(p.prompt)) expect(suyas).toEqual(refs[0]);
    if (p.prompt.includes("Caso sketch")) expect(suyas).toEqual([...refs[0]!, ...refs[1]!]);
  }
  // Mientras cuenta el problema todavía no tiene el producto: esa escena va sin sus fotos.
  const conFoto = s.de("image").filter((p) => p.prompt.includes("Caso ugc-con-producto"))
    .map((p) => [p.prompt.match(/escena (\d)/)![1], !!p.inputs?.some((e) => e.role === "product")]);
  expect(Object.fromEntries(conFoto)).toMatchObject({ 1: true, 2: false, 3: true });
  for (const p of s.de("video").filter((x) => x.speech)) {
    expect(p.speech!.language).toBe("es-MX");
    expect(p.prompt).toContain("Español peruano");
    const deLuis = /Caso (podcast|dualcast|sketch)/.test(p.prompt) && [LINEAS[1][1], LINEAS[3][1]].some((t) => p.speech!.text.includes(t));
    expect([p.speech!.text, p.speech!.speaker]).toEqual([p.speech!.text, deLuis ? "B" : "A"]);
    expect(personasDe(p).some((x) => x.label === p.speech!.speaker)).toBe(true);
  }
}, 120_000);

it("con voz fija se entregan las dos versiones, con una sola narración por persona", async () => {
  const s = await abrir();
  const id = await s.listo("podcast", [await s.persona("Rosa"), await s.persona("Beto")], { opciones: { modoVoz: "fija" } });
  await s.producir(id);
  const { videos: [v] } = await s.terminar(id);
  expect(v).toMatchObject({ estado: "listo", versiones: [{ nombre: "Voz original" }, { nombre: "Voz fija" }] });
  expect(v!.versiones[0]!.key).not.toBe(v!.versiones[1]!.key);
  const [original, fija] = s.proyectos.leer(id, "produccion")!.videos[0]!.versiones.map((x) => x.entrada!);
  expect(original!.escenas.every((e) => e.usarAudioClip && !e.vozKey)).toBe(true);
  expect(fija!.escenas.every((e) => e.vozKey && !e.usarAudioClip)).toBe(true);
  // El tono simulado no tiene pausas y la narración se repite por partes; el primer pedido de cada voz es el completo.
  const primera = (voz: string) => s.de("voice").find((p) => p.voice === voz)!;
  expect(primera("cercano").prompt).toBe([LINEAS[0][1], LINEAS[2][1]].join("\n\n"));
  expect(primera("alegre").prompt).toBe([LINEAS[1][1], LINEAS[3][1], "Licuamás te espera."].join("\n\n"));
  for (const p of s.de("voice")) expect(p.style).toMatch(/peruano.*Es la voz de esta persona: Persona adulta/);
}, 60_000);

it("no gasta nada hasta que todo está aprobado y se puede producir", async () => {
  const s = await abrir();
  const rosa = await s.persona("Rosa"), beto = await s.persona("Beto");
  const ejecutar = (id: string) => s.pedir(`${id}/pasos/produccion/ejecutar`, {});

  const id = await s.conGuiones("ugc-sin-producto");
  expect(await ejecutar(id)).toMatchObject({ status: 409, cuerpo: { error: "Primero aprueba «Personas»." } });
  await s.conPersonas(id, [rosa]);
  s.proyectos.volver(id, "guiones");
  expect((await ejecutar(id)).status).toBe(409);

  const clonada = await s.listo("moda", [rosa], { opciones: { modoVoz: "clonada" } });
  expect((await ejecutar(clonada)).cuerpo.error).toContain("Usar tu propia voz todavía no está disponible");
  const dos = await s.conGuiones("podcast", { guiones: [guionDe("moda", "Solo Ana")] });
  const repetida = { version: 0, cambio: { personas: [{ etiqueta: "A", avatarId: rosa }, { etiqueta: "B", avatarId: rosa }] } };
  expect((await s.pedir(`${dos}/pasos/avatar`, repetida, "PUT")).status).toBe(400);
  await s.conPersonas(dos, [rosa, beto]);
  expect((await ejecutar(dos)).cuerpo.error).toContain("En «Solo Ana» habla 1 persona");
  expect(s.espia.pedidos).toEqual([]);

  // Desde el proyecto también se crea a la persona, pero no se aprueba hasta elegir una opción.
  const nueva = await s.conGuiones("moda");
  expect((await s.pedir(`${nueva}/personas`, { descripcion: "Hombre de 40 años" })).status).toBe(202);
  await expect(s.aprobar(nueva, "avatar")).rejects.toThrow("aún no está lista");
  await s.ctx.queue.idle(grupoDe(s.proyectos.leer(nueva, "avatar")!.personas[0]!.avatarId));
});

it("un formato sin productor lo dice antes de gastar", async () => {
  const s = await abrir();
  const { formatos } = s.ctx.services.catalogo.todo;
  formatos.push({ ...formatos.find((f) => f.id === "ugc-sin-producto")!, id: "nuevo" });
  const { id } = s.proyectos.crear({ datos: { formato: "nuevo", brief: { marca: "x", queVende: "y" } } });
  // Sin pasar por los pasos: aquí solo importa quién produce.
  const { produccion } = s.ctx.services;
  expect(() => produccion.registrar({ formatos: ["moda"], producir: () => ({ versiones: [], escenas: [] }) })).toThrow("ya tiene productor");
  expect(() => produccion.estimar(id)).toThrow("Primero genera los guiones");
  await s.aprobar(id, "datos");
  s.proyectos.guardar(id, "estrategia", () => ({ dolores: [], deseos: [], objeciones: [], mecanismo: { problema: { id: "p", texto: "a", supuestos: [] }, solucion: { id: "s", texto: "b", supuestos: [] } }, supuestos: [], escrito: [] }));
  await s.aprobar(id, "estrategia");
  s.proyectos.guardar(id, "angulos", () => ({ propuestos: [{ id: "g1", nombre: "g1", motivacion: "", gancho: "Hola", situacion: "", escrito: [] }], elegidos: ["g1"] }));
  await s.aprobar(id, "angulos");
  s.proyectos.guardar(id, "guiones", (_, version) => ({ guiones: [{ id: "g1", version, guion: guionDe("nuevo"), avisos: [], escrito: [], huella: "" }] }));
  await s.aprobar(id, "guiones");
  await s.conPersonas(id, [await s.persona("Rosa")]);
  expect(await s.pedir(`${id}/pasos/produccion/ejecutar`, {})).toMatchObject({ status: 409, cuerpo: { error: expect.stringContaining("todavía no está disponible") } });
  expect(s.espia.pedidos).toEqual([]);
});

it("si un guion falla el otro termina, y al reintentar solo se repite lo que faltaba", async () => {
  const s = await abrir();
  const id = await s.listo("ugc-sin-producto", [await s.persona("Rosa")], { guiones: [guionDe("x", "Bueno"), guionDe("x", "Malo")] });
  s.espia.fallar = (p) => p.kind === "video" && p.prompt.includes("Malo, escena 1");
  await s.producir(id);
  let { videos } = await s.terminar(id);
  expect(videos.map((v) => [v.titulo, v.estado, v.versiones.length])).toEqual([["Bueno", "listo", 1], ["Malo", "fallido", 0]]);
  expect(videos[1]!.error).toContain("fallo de prueba");
  expect(videos[1]!.escenas.map((e) => e.estado)).toEqual(["fallido", "listo", "listo", "listo"]);
  expect(s.estado(id, "produccion").estado).toBe("fallido");

  s.espia.fallar = () => false;
  s.espia.pedidos.length = 0;
  await s.producir(id);
  ({ videos } = await s.terminar(id));
  expect(videos.map((v) => v.estado)).toEqual(["listo", "listo"]);
  expect(s.estado(id, "produccion").estado).toBe("listo");
  // Volver a pedirlo ya terminado no gasta.
  await s.producir(id);
  await s.terminar(id);
  expect(s.espia.pedidos.map((p) => p.kind)).toEqual(["video"]);
}, 60_000);

it("al rehacer, el video anterior sigue hasta que el nuevo está listo; al borrar no quedan archivos", async () => {
  const s = await abrir();
  const rosa = await s.persona("Rosa");
  const id = await s.listo("ugc-con-producto", [rosa]);
  await s.producir(id);
  const viejo = (await s.terminar(id)).videos[0]!;
  const rehacer = (numero: number, que: string) => s.pedir(`${id}/produccion/g1/escenas/${numero}/rehacer`, { que });
  expect((await rehacer(9, "clip")).status).toBe(404);

  s.espia.pedidos.length = 0;
  s.espia.fallar = (p) => p.kind === "video";
  expect((await rehacer(3, "clip")).status).toBe(202);
  expect((await rehacer(3, "clip")).status).toBe(409);
  expect((await s.terminar(id)).videos[0]).toMatchObject({ estado: "fallido", versiones: viejo.versiones });

  // Un cambio en otra escena usa el clip anterior de la que no salió.
  s.espia.fallar = () => false;
  s.espia.retener = (p) => p.kind === "video";
  expect((await rehacer(1, "imagen")).status).toBe(202);
  await expect.poll(() => s.de("video").length, { timeout: 10_000 }).toBe(2);
  expect((await s.ver(id)).videos[0]).toMatchObject({ estado: "produciendo", versiones: viejo.versiones });
  s.espia.retener = () => false;
  const v = (await s.terminar(id)).videos[0]!;
  expect(v.estado).toBe("listo");
  expect(v.versiones).toHaveLength(1);
  expect(v.versiones[0]!.key).not.toBe(viejo.versiones[0]!.key);
  expect(v.escenas[2]!.clipKey).toBe(viejo.escenas[2]!.clipKey);
  expect(s.espia.pedidos.filter((p) => p.kind !== "text").map((p) => p.kind)).toEqual(["video", "image", "video"]);

  const suyos = [viejo, v].flatMap((x) => [x.versiones[0]!.key, ...x.escenas.flatMap((e) => [e.imagenKey!, e.clipKey!])]);
  for (const k of suyos) expect(await s.ctx.storage.head(k)).not.toBeNull();
  expect((await s.pedir(id, {}, "DELETE")).status).toBe(204);
  for (const k of suyos) expect(await s.ctx.storage.head(k)).toBeNull();
  for (const k of [FOTO, ...s.ctx.services.avatares.persona(rosa).keys]) expect(await s.ctx.storage.head(k)).not.toBeNull();
}, 60_000);

it("cancelar detiene todo y se puede continuar; un reinicio no repite lo terminado", async () => {
  const dir = carpeta();
  const a = await abrir(dir);
  const id = await a.listo("dualcast", [await a.persona("Rosa"), await a.persona("Beto")]);
  a.espia.retener = (p) => p.kind === "video";
  await a.producir(id);
  await expect.poll(() => a.de("video").length, { timeout: 10_000 }).toBeGreaterThan(0);
  expect((await a.pedir(`${id}/produccion/cancelar`, {})).status).toBe(200);
  expect((await a.terminar(id)).videos[0]).toMatchObject({ estado: "cancelado", versiones: [] });

  await a.producir(id);
  await expect.poll(() => a.ctx.queue.group(id).filter((t) => t.type === "escena.imagen").every((t) => t.status === "listo"), { timeout: 15_000 }).toBe(true);
  await expect.poll(async () => (await a.ver(id)).videos[0]!.escenas.some((e) => e.estado === "corriendo"), { timeout: 10_000 }).toBe(true);
  await a.cerrar();

  const b = await abrir(dir);
  const { videos: [v] } = await b.terminar(id);
  expect(v).toMatchObject({ estado: "listo", versiones: [{ nombre: "Voz original" }] });
  expect(b.de("image")).toEqual([]);
}, 60_000);

it("con varios guiones, cada nombre conserva su cara y su voz, y el paso dice qué letra es", async () => {
  const s = await abrir();
  const uno = guionDe("podcast", "Uno"), dos = guionDe("podcast", "Dos");
  dos.escenas.forEach((e, i) => { e.hablante = i % 2 ? "Ana" : "Luis"; });
  const id = await s.conGuiones("podcast", { guiones: [uno, dos] });
  const papeles = async () => (await s.pedir(`${id}/personas`)).cuerpo.personas;
  expect(await papeles()).toEqual([{ etiqueta: "A", nombres: ["Ana"] }, { etiqueta: "B", nombres: ["Luis"] }]);
  await s.conPersonas(id, [await s.persona("Ana"), await s.persona("Luis")]);
  await s.producir(id);
  await s.terminar(id);
  const quien = new Map([uno, dos].flatMap((g) => g.escenas.map((e) => [`${g.titulo} ${e.voz}`, e.hablante === "Ana" ? "A" : "B"])));
  const habladas = s.de("video").filter((p) => p.speech);
  expect(habladas).toHaveLength(8);
  for (const p of habladas) {
    const titulo = /MOVIMIENTO:.*?(Uno|Dos), escena/.exec(p.prompt)![1];
    const linea = [...quien.keys()].find((k) => k.startsWith(titulo!) && p.speech!.text.startsWith(k.slice(4)))!;
    expect([linea, p.speech!.speaker]).toEqual([linea, quien.get(linea)]);
  }

  // Aunque ahora empiece Luis, nadie cambia de letra.
  s.proyectos.guardar(id, "guiones", (a, version) => ({ guiones: a!.guiones.map((g) => ({ ...g, version, guion: dos })) }));
  await s.aprobar(id, "guiones");
  await s.aprobar(id, "avatar");
  expect((await papeles()).map((x: any) => x.nombres)).toEqual([["Ana"], ["Luis"]]);
  expect(s.proyectos.leer(id, "avatar")!.nombres).toEqual({ Ana: "A", Luis: "B" });
}, 60_000);

it("solo se filma otra vez lo que cambió", async () => {
  const s = await abrir();
  const id = await s.listo("ugc-sin-producto", [await s.persona("Rosa")]);
  await s.producir(id);
  let v = (await s.terminar(id)).videos[0]!;
  const seguir = async (desde: string[]) => {
    for (const paso of desde) await s.aprobar(id, paso);
    s.espia.pedidos.length = 0;
    const antes = v;
    await s.producir(id);
    v = (await s.terminar(id)).videos[0]!;
    expect([v.estado, v.error, s.estado(id, "produccion").estado]).toEqual(["listo", null, "listo"]);
    return { pedidos: s.espia.pedidos.map((p) => p.kind), antes };
  };
  const guion = (cambiar: (g: Guion) => void) => s.proyectos.guardar(id, "guiones", (a, version) => ({
    guiones: a!.guiones.map((g) => { const nuevo = structuredClone(g.guion); cambiar(nuevo); return { ...g, version, guion: nuevo }; }),
  }));

  guion((g) => { g.copy.titulo = "Otro texto"; });
  let r = await seguir(["guiones", "avatar"]);
  expect([r.pedidos, v.versiones[0]!.key]).toEqual([[], r.antes.versiones[0]!.key]);

  guion((g) => { g.cierre.titular = "Otro titular"; });
  r = await seguir(["guiones", "avatar"]);
  expect(r.pedidos).toEqual([]);
  expect(v.versiones[0]!.key).not.toBe(r.antes.versiones[0]!.key);
  // Y si se deshace, vuelve el montaje que ya estaba hecho.
  guion((g) => { g.cierre.titular = "Licuamás"; });
  r = await seguir(["guiones", "avatar"]);
  expect([r.pedidos, v.versiones]).toMatchObject([[], [{ nombre: "Voz original" }]]);

  guion((g) => { g.escenas[0]!.voz = "¿Otra vez sin tiempo para desayunar?"; });
  r = await seguir(["guiones", "avatar"]);
  expect(r.pedidos).toEqual(["video"]);
  expect(v.escenas.map((e, i) => e.clipKey === r.antes.escenas[i]!.clipKey)).toEqual([false, true, true, true]);
  expect(v.escenas.map((e) => e.imagenKey)).toEqual(r.antes.escenas.map((e) => e.imagenKey));

  const datos = structuredClone(s.proyectos.proyecto(id).datos);
  s.proyectos.editar(id, "datos", { version: s.estado(id, "datos").version, cambio: { ...datos, opciones: { modoVoz: "fija" } } });
  r = await seguir(["datos", "estrategia", "angulos", "guiones", "avatar"]);
  expect(new Set(r.pedidos)).toEqual(new Set(["voice"]));
  expect(v.versiones.map((x) => x.nombre)).toEqual(["Voz original", "Voz fija"]);
  expect(v.versiones[0]!.key).toBe(r.antes.versiones[0]!.key);

  // Una escena que viene de otra producción también se puede rehacer sola, aquí y en la que se filmó después.
  for (const [numero, que, pedidos] of [[1, "imagen", ["image", "text", "video"]], [2, "clip", ["video"]]] as const) {
    s.espia.pedidos.length = 0;
    expect((await s.pedir(`${id}/produccion/g1/escenas/${numero}/rehacer`, { que })).status).toBe(202);
    v = (await s.terminar(id)).videos[0]!;
    expect([v.estado, s.espia.pedidos.map((p) => p.kind)]).toEqual(["listo", pedidos]);
  }
}, 90_000);

it("en la voz en off, cambiar una frase graba y filma solo esa escena", async () => {
  const s = await abrir();
  const id = await s.listo("voz-en-off", [await s.persona("Rosa")]);
  await s.producir(id);
  const antes = (await s.terminar(id)).videos[0]!;
  s.proyectos.guardar(id, "guiones", (a, version) => ({ guiones: a!.guiones.map((g) => ({ ...g, version, guion: { ...g.guion, escenas: g.guion.escenas.map((e) => (e.numero === 2 ? { ...e, voz: "A mí también me pasaba." } : e)) } })) }));
  await s.aprobar(id, "guiones");
  await s.aprobar(id, "avatar");
  s.espia.pedidos.length = 0;
  await s.producir(id);
  const v = (await s.terminar(id)).videos[0]!;
  expect([v.estado, s.espia.pedidos.map((p) => [p.kind, p.kind === "voice" && p.prompt])]).toEqual(["listo", [["voice", "A mí también me pasaba."], ["video", false]]]);
  expect(v.escenas.map((e, i) => e.clipKey === antes.escenas[i]!.clipKey)).toEqual([true, false, true, true]);
}, 60_000);

it("un cambio cancelado se termina al pedirlo otra vez, con el mismo clip", async () => {
  const s = await abrir();
  const id = await s.listo("ugc-sin-producto", [await s.persona("Rosa")]);
  await s.producir(id);
  const viejo = (await s.terminar(id)).videos[0]!;
  // Como Grok Bot, que no anula lo ya enviado: se retoma.
  delete s.ctx.engines.list().find((m) => m.id === "espia")!.cancel;
  const rehacer = () => s.pedir(`${id}/produccion/g1/escenas/1/rehacer`, { que: "clip" });
  s.espia.pedidos.length = 0;
  s.espia.retener = (p) => p.kind === "video";
  await rehacer();
  await expect.poll(() => s.de("video").length, { timeout: 10_000 }).toBe(1);
  await s.pedir(`${id}/produccion/cancelar`, {});
  expect((await s.terminar(id)).videos[0]).toMatchObject({ estado: "cancelado", versiones: viejo.versiones });

  s.espia.retener = () => false;
  expect((await rehacer()).status).toBe(202);
  const v = (await s.terminar(id)).videos[0]!;
  expect([v.estado, s.espia.pedidos.length]).toEqual(["listo", 1]);
  expect(v.versiones[0]!.key).not.toBe(viejo.versiones[0]!.key);
}, 60_000);

it("cancelar la producción no toca el ajuste de un guion", async () => {
  const s = await abrir();
  const id = await s.listo("ugc-sin-producto", [await s.persona("Rosa")]);
  s.espia.retener = () => true;
  await s.producir(id);
  s.proyectos.volver(id, "guiones");
  const { version } = s.proyectos.leer(id, "guiones")!.guiones[0]!;
  expect((await s.pedir(`${id}/guiones/g1/ajustar`, { nota: "Más corto", version })).cuerpo.error).toBeUndefined();
  await s.pedir(`${id}/produccion/cancelar`, {});
  const abiertos = s.ctx.queue.group(id).filter((t) => t.status === "pendiente" || t.status === "corriendo");
  expect(abiertos.map((t) => t.type)).toEqual(["proyecto.ajuste"]);
  s.espia.retener = () => false;
  await s.terminar(id);
  expect(s.estado(id, "guiones").error).toBeNull();
}, 30_000);

it("un clip hablado al que le faltan palabras se pide otra vez diciendo por qué, y nunca se entrega", async () => {
  const s = await abrir();
  const guion = guionDe("ugc-con-producto");
  guion.escenas[0]!.voz = "Yo salía cada mañana sin desayunar, llegaba cansada al trabajo y no rendía nada.";
  const id = await s.listo("ugc-con-producto", [await s.persona("Rosa")], { guiones: [guion] });
  // El motor entrega menos segundos de los pedidos, con la voz sonando hasta el corte.
  let cortos = 1;
  const motor = s.ctx.engines.list().find((m) => m.id === "espia")!;
  const { start } = motor;
  motor.start = async (p, signal) => {
    const corta = p.kind === "video" && p.speech?.text.startsWith("Yo salía") && cortos-- > 0;
    if (!corta) return start(p, signal);
    const corto = { ...p, seconds: 4 };
    const r = await start(corto, signal);
    // Por identidad: mientras tanto pudo entrar el pedido de otra escena.
    s.espia.pedidos[s.espia.pedidos.indexOf(corto)] = p;
    return r;
  };
  await s.producir(id);
  let v = (await s.terminar(id)).videos[0]!;
  expect([v.estado, v.versiones[0]!.avisos]).toEqual(["listo", []]);
  const suyos = s.de("video").filter((p) => p.speech?.text.startsWith("Yo salía"));
  expect(suyos.map((p) => /CORRIGE[^]*Faltan palabras: el clip dura 4\.0 s/.test(p.prompt))).toEqual([false, true]);

  cortos = Infinity;
  s.espia.pedidos.length = 0;
  await s.pedir(`${id}/produccion/g1/escenas/1/rehacer`, { que: "clip" });
  const antes = v.versiones;
  v = (await s.terminar(id)).videos[0]!;
  expect([v.estado, v.versiones, s.espia.pedidos.length]).toEqual(["fallido", antes, 3]);
  expect(v.error).toContain("Faltan palabras");
}, 60_000);

it("el máximo estimado cubre una narración que hay que pedir por partes", async () => {
  const s = await abrir();
  const motor = s.ctx.engines.list().find((m) => m.id === "espia")!;
  const { poll } = motor;
  motor.poll = async (x, p) => {
    const r = await poll(x, p);
    return p.kind === "voice" && r.status === "done" ? { ...r, result: { ...r.result, words: undefined } } : r;
  };
  const id = await s.listo("ugc-sin-producto", [await s.persona("Rosa")], { opciones: { modoVoz: "fija" } });
  const e = ((await s.pedir(`${id}/produccion/estimacion`)).cuerpo as EstimacionProyecto).videos[0]!.estimacion!;
  await s.producir(id);
  await s.terminar(id);
  expect(s.de("voice")).toHaveLength(6);
  expect(e.maximo).toBe(s.espia.pedidos.length + 2 * e.imagenes * s.ctx.services.maxCorreccionesImagen!);
}, 60_000);

it("elegir otra opción de la persona desactualiza solo los videos de este proyecto, y lo que se rehace sale con la cara nueva", async () => {
  const s = await abrir();
  const rosa = await s.persona("Rosa"), { avatares } = s.ctx.services;
  const mio = await s.listo("ugc-sin-producto", [rosa]), otro = await s.listo("ugc-sin-producto", [rosa]);
  for (const id of [mio, otro]) { await s.producir(id); await s.terminar(id); await s.aprobar(id, "produccion"); }
  const antes = avatares.persona(rosa).keys, primera = avatares.obtener(rosa).elegida!, nueva = primera === 2 ? 3 : 2;
  const { version } = s.estado(mio, "avatar");

  const r = await s.pedir(`${mio}/personas/A/elegir`, { opcion: nueva });
  expect(r.status).toBe(202);
  expect(s.estado(mio, "avatar")).toMatchObject({ estado: "listo", version: version + 1, datos: { personas: [{ avatarId: rosa, opcion: nueva }] } });
  expect(s.estado(mio, "produccion").estado).toBe("desactualizado");
  await expect(s.aprobar(mio, "avatar")).rejects.toThrow("aún no está lista");
  await s.ctx.queue.idle(grupoDe(rosa));
  const ahora = avatares.persona(rosa, "A", nueva).keys;
  expect(ahora).not.toEqual(antes);

  // El otro proyecto conserva su cara, su aprobación y sus videos.
  expect(s.estado(otro, "avatar").datos).toMatchObject({ personas: [{ opcion: primera }] });
  expect(s.estado(otro, "produccion").estado).toBe("aprobado");
  const caras = async (id: string, hacer: () => Promise<unknown>) => {
    s.espia.pedidos.length = 0;
    await hacer();
    await s.terminar(id);
    return [...new Set([...s.de("image"), ...s.de("video")].map((p) => personasDe(p).map((i) => i.key).join()))];
  };
  const rehacer = (id: string, que: string) => async () => expect((await s.pedir(`${id}/produccion/g1/escenas/1/rehacer`, { que })).status).toBe(202);
  expect(await caras(otro, rehacer(otro, "imagen"))).toEqual([antes.join()]);

  // Aprobar los videos como están no impide que una escena rehecha use a la persona de ahora, aunque se pida solo el clip.
  await s.aprobar(mio, "avatar");
  expect((await s.pedir(`${mio}/produccion/g1/escenas/1/rehacer`, { que: "clip" })).status).toBe(409);
  await s.aprobar(mio, "produccion");
  expect(await caras(mio, rehacer(mio, "clip"))).toEqual([ahora.join()]);
  expect(s.de("image")).toHaveLength(1);

  // Al volver a la cara de antes, solo se rehace la escena que tenía la otra.
  expect((await s.pedir(`${mio}/personas/A/elegir`, { opcion: primera })).status).toBe(202);
  await s.aprobar(mio, "avatar");
  expect(await caras(mio, () => s.producir(mio))).toEqual([antes.join()]);
  expect(s.de("image")).toHaveLength(1);
  expect((await s.pedir(`${mio}/personas/B/elegir`, { opcion: 1 })).status).toBe(404);
}, 60_000);
