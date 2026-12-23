import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import "../src/server/clone/mock.ts";
import "../src/server/review/mock.ts";
import "../src/server/script/mock.ts";
import { compararGuion } from "../src/server/clone/copias.ts";
import { pedidoClip } from "../src/server/scenes/pedidos.ts";
import type { CargaClip } from "../src/server/scenes/tipos.ts";
import { planear } from "../src/server/v2/production/plan.ts";
import { TAREA_ANALISIS } from "../src/server/clone/analizar.ts";
import type { VistaReferencia } from "../src/server/clone/esquema.ts";
import { registrarRespuestaMock, respuestaRegistrada } from "../src/server/engines/mock/respuestas.ts";
import { TAREA_REVISION } from "../src/server/review/imagen.ts";
import { leerBloque } from "../src/server/script/pedir.ts";
import { TAREA } from "../src/server/script/prompts.ts";
import { grupoDe } from "../src/server/v2/avatar/servicio.ts";
import type { Estimacion, VistaProduccion } from "../src/server/v2/production/tipos.ts";
import type { VistaPaso, VistaProyecto } from "../src/server/v2/projects/tipos.ts";
import { escenaImitada, medidasDe, type VistaTendencia } from "../src/server/v2/trend/referencia.ts";
import type { Motor, PedidoMotor } from "../src/shared/engine.ts";
import { Brief, Guion } from "../src/shared/schemas.ts";
import { appDePrueba } from "./helpers.ts";

const env = { ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320", MOTOR: "espia" };
const AJENA = "Yo barría tres veces y el piso seguía igual.";
const brief = {
  marca: "Licuamás", queVende: "licuadora portátil de 400 ml", publico: "Quienes trabajan fuera de casa",
  dolor: "Salen sin desayunar", oferta: "Envío gratis en Lima", pais: "PE" as const,
};

let crearVideo: (nombre: string, colores: string[]) => Buffer;
let dir: string, tendencia: Buffer, otra: Buffer, foto: Buffer;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "t22b-"));
  const crear = crearVideo = (nombre, colores) => {
    execFileSync("ffmpeg", ["-v", "error", "-y", ...colores.flatMap((c) => ["-f", "lavfi", "-i", `color=${c}:s=90x160:r=10:d=3`]), "-f", "lavfi", "-i", `sine=300:d=${colores.length * 3}`,
      "-filter_complex", `${colores.map((_, i) => `[${i}:v]`).join("")}concat=n=${colores.length}:v=1[v]`, "-map", "[v]", "-map", `${colores.length}:a`, "-pix_fmt", "yuv420p", join(dir, nombre)]);
    return readFileSync(join(dir, nombre));
  };
  tendencia = crear("a.mp4", ["red", "blue", "green", "yellow"]);
  otra = crear("b.mp4", ["white", "black", "red"]);
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=green:s=64x64", "-frames:v", "1", join(dir, "foto.png")]);
  foto = readFileSync(join(dir, "foto.png"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const quitar: (() => void)[] = [];
afterEach(() => { for (const q of quitar.splice(0)) q(); });
/** Cambia la respuesta simulada de una tarea; `n` cuenta los pedidos. */
function responder(tarea: string, cambiar: (json: any, n: number) => unknown) {
  let n = 0, dentro = false;
  quitar.push(registrarRespuestaMock((p) => !dentro && p.prompt.startsWith(tarea), async (p) => {
    dentro = true;
    try { return cambiar(structuredClone((await respuestaRegistrada(p))!.valor), ++n); } finally { dentro = false; }
  }));
}
const hablan = () => responder(TAREA_ANALISIS, (j) => ({ ...j, voz: "personas" }));

type Paso = "datos" | "estrategia" | "angulos" | "guiones" | "avatar" | "produccion";
async function abrir({ extra = {}, carpeta }: { extra?: Record<string, string>; carpeta?: string } = {}) {
  const s = await appDePrueba({ ...env, ...extra }, carpeta);
  const espia = { pedidos: [] as PedidoMotor[], fallar: (_: PedidoMotor) => false, retener: (_: PedidoMotor) => false };
  const mock = s.ctx.engines.list().find((m) => m.id === "mock")!;
  s.ctx.engines.register({
    ...mock, id: "espia", nombre: "Espía",
    async start(p, signal) { espia.pedidos.push(p); return espia.fallar(p) ? { externalId: "roto" } : mock.start(p, signal); },
    async poll(id, p) {
      if (id === "roto") return { status: "failed", error: "fallo de prueba", retryable: false };
      return espia.retener(p) ? { status: "running" } : mock.poll(id, p);
    },
  } satisfies Motor);
  s.start();

  const pedir = async (path: string, body?: unknown, method = body === undefined ? "GET" : "POST") => {
    const r = await s.app.request(`/api/${path}`, body === undefined ? {} : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, cuerpo: (r.status === 204 ? null : await r.json()) as any };
  };
  const bien = async <T = VistaProyecto>(path: string, body?: unknown, method?: string): Promise<T> => {
    const { status, cuerpo } = await pedir(path, body, method);
    expect([status < 300, status < 300 || cuerpo.error]).toEqual([true, true]);
    return cuerpo;
  };
  const subir = async (datos: Buffer) => (await (await s.app.request("/api/files", { method: "POST", body: new Uint8Array(datos) })).json() as any).key as string;
  const analizar = async (key: string) => {
    const { id } = await bien<VistaReferencia>("referencias", { key });
    await s.ctx.queue.idle(`referencia-${id}`);
    return bien<VistaReferencia>(`referencias/${id}`);
  };
  const paso = async <K extends Paso>(id: string, k: K) => (await bien(`proyectos/${id}`)).pasos.find((p) => p.id === k) as VistaPaso<K>;
  const aprobar = async (id: string, k: Paso) => pedir(`proyectos/${id}/pasos/${k}/aprobar`, { version: (await paso(id, k)).version, aceptarAvisos: true });
  const aprobado = async (id: string, k: Paso) => expect((await aprobar(id, k)).cuerpo.error).toBeUndefined();
  const editar = async (id: string, k: Paso, cambio: unknown) => bien(`proyectos/${id}/pasos/${k}`, { version: (await paso(id, k)).version, cambio }, "PUT");
  const generar = async (id: string, k: Paso, body: object = {}) => { await bien(`proyectos/${id}/pasos/${k}/ejecutar`, body); await s.ctx.queue.idle(id, 80_000); };
  const crear = async (video?: string, datos: object = {}) => (await bien("proyectos", { formato: "trend", brief, ...(video && { video }), ...datos })).id;
  const persona = async (nombre: string) => {
    const { avatares } = s.ctx.services;
    const { id } = await avatares.crear({ nombre, descripcion: "Persona de 35 años", motor: "mock" });
    await s.ctx.queue.idle(grupoDe(id));
    avatares.elegir(id, avatares.obtener(id).recomendada!);
    await s.ctx.queue.idle(grupoDe(id));
    return id;
  };
  /** Pasa por todos los pasos de verdad y deja los guiones escritos, sin aprobar. */
  const conGuiones = async (id: string) => {
    await aprobado(id, "datos");
    await generar(id, "estrategia"); await aprobado(id, "estrategia");
    await generar(id, "angulos");
    await editar(id, "angulos", { elegidos: (await paso(id, "angulos")).datos!.propuestos.slice(0, 1).map((a) => a.id) });
    await aprobado(id, "angulos");
    await generar(id, "guiones");
    return (await paso(id, "guiones")).datos!.guiones[0];
  };
  const conPersona = async (id: string, voz = "alegre") => {
    await aprobado(id, "guiones");
    const avatarId = await persona("Rosa");
    await editar(id, "avatar", { personas: [{ etiqueta: "A", avatarId, voz }] });
    await aprobado(id, "avatar");
    return avatarId;
  };
  const ver = async (id: string) => (await bien<VistaProduccion>(`proyectos/${id}/produccion`)).videos[0]!;
  const estimar = async (id: string) => (await bien<{ videos: { estimacion: Estimacion }[] }>(`proyectos/${id}/produccion/estimacion`)).videos[0]!.estimacion;
  /** Proyecto listo para producir, con el contador de pedidos en cero. */
  const listo = async (datos: object = {}) => {
    const video = await subir(tendencia);
    await analizar(video);
    const id = await crear(video, datos);
    await conGuiones(id);
    await conPersona(id);
    espia.pedidos.length = 0;
    return id;
  };
  const de = <K extends PedidoMotor["kind"]>(kind: K) => espia.pedidos.filter((p) => p.kind === kind) as Extract<PedidoMotor, { kind: K }>[];
  return { ...s, espia, pedir, bien, subir, analizar, paso, aprobar, aprobado, editar, generar, crear, conGuiones, conPersona, ver, estimar, listo, de };
}
const entradasDe = (s: Awaited<ReturnType<typeof abrir>>, id: string) => s.ctx.services.proyectos.leer(id, "produccion")!.videos[0]!.versiones.map((v) => v.entrada!);

it("reparte tantas escenas como el original, mientras quepan", () => {
  const trend = { segundosPorEscena: [2, 5] as [number, number] };
  expect(medidasDe(4, trend, 17)).toEqual({ clips: 4, segundosPorEscena: 3 });
  expect(medidasDe(15, trend, 15)).toEqual({ clips: 5, segundosPorEscena: 2 });
  expect(medidasDe(1, trend, 30)).toEqual({ clips: 5, segundosPorEscena: 5 });
  expect(medidasDe(8, trend, 10)).toEqual({ clips: 3, segundosPorEscena: 2 });
});

it("con menos escenas que el original se usan siempre la primera y la última", () => {
  const reparto = (escenas: number, originales: number) => Array.from({ length: escenas }, (_, i) => escenaImitada(i, escenas, originales));
  expect(reparto(3, 15)).toEqual([0, 7, 14]);
  expect(reparto(3, 4)).toEqual([0, 1, 3]);
  expect(reparto(4, 4)).toEqual([0, 1, 2, 3]);
  expect(reparto(5, 3)).toEqual([0, 0, 1, 1, 2]);
  expect(reparto(1, 4)).toEqual([0]);
  for (let n = 1; n <= 15; n++) for (let m = 2; m <= 15; m++) {
    const r = reparto(m, n);
    expect([r[0], r.at(-1), r.every((x, i) => !i || x >= r[i - 1]!)]).toEqual([0, n - 1, true]);
  }
});

it("el movimiento del original reemplaza al de siempre, y sin él el pedido no cambia", () => {
  const carga = (objetivo: string, camara?: string) => ({
    prefijo: "p", version: 1, estiloVisual: "e", aspecto: "9:16", dependsOn: [], imagenJobId: "i", personas: [], producto: { nombre: "n", descripcion: "d", fotos: [] },
    escena: { numero: 1, objetivo, queSeVe: "algo", ...(camara && { camara }) },
  }) as CargaClip;
  const texto = (...a: Parameters<typeof carga>) => pedidoClip(carga(...a), "i.png", [], 3).prompt;
  for (const [objetivo, fijo] of [["gancho", "acercamiento decidido hacia lo más llamativo"], ["problema", "desplazamiento lateral lento"], ["producto", "acercamiento lento y estable al producto"],
    ["resultado", "alejamiento suave que deja ver el resultado"], ["oferta", "casi fija, con un acercamiento muy leve"], ["otro", "movimiento lento y estable"]] as const) {
    expect(texto(objetivo)).toContain(`\n\nCÁMARA: ${fijo}.\n\n`);
    expect(texto(objetivo, "cámara fija")).toBe(texto(objetivo).replace(`CÁMARA: ${fijo}.`, "CÁMARA: cámara fija."));
  }
  // Quien habla debe verse, y entonces el encuadre no trae otro movimiento.
  const guion = Guion.parse({ titulo: "t", escenas: [{ numero: 1, objetivo: "gancho", tipo: "dialogo", voz: "Hola, mira esto.", queSeVe: "x" }], cierre: { titular: "t", llamado: "l" }, copy: { titulo: "t", textoPrincipal: "x" } });
  const plan = (planos?: Parameters<typeof planear>[0]["planos"]) => planear({ formato: "ugc-sin-producto", guion, conFotos: false, vozFija: false, planos }).visuales[0]!;
  expect(plan({ 1: { encuadre: "plano detalle desde arriba", movimiento: "cámara fija" } })).toMatchObject({ camara: "cámara fija", queSeVe: expect.stringContaining("Encuadre: plano medio corto, con la cara bien visible.") });
  expect(plan()).not.toHaveProperty("camara");
});

it("una frase corta entera del original se distingue de lo que dice cualquier video", () => {
  const ficha = Brief.parse(brief);
  const literales = (frase: string) => {
    const guion = Guion.parse({ titulo: "t", escenas: [{ numero: 1, objetivo: "gancho", tipo: "dialogo", voz: `${frase} Yo sí.`, queSeVe: "x" }], cierre: { titular: "t", llamado: "l" }, copy: { titulo: "t", textoPrincipal: "x" } });
    const r = compararGuion(guion, { marcas: [], personas: [], frases: [frase], lemas: [] }, ficha);
    expect(r.dudas).toEqual(expect.arrayContaining(r.literales ?? []));
    return (r.literales ?? []).length + r.graves.length;
  };
  for (const f of ["Mi abuela nunca creyó en licuadoras.", "Tu piso merece respeto.", "El polvo no perdona.", "Barre, aspira y trapea.", "Mi perro duerme feliz."]) expect([f, literales(f)]).toEqual([f, 1]);
  for (const f of ["Hola a todos, bienvenidos a mi canal.", "Buenas tardes, chicas.", "¿Cómo están, amigos?", "Pide el tuyo hoy mismo.", "Escríbenos por WhatsApp.", "Haz clic en el enlace.", "Suscríbete y activa la campanita.",
    "Dale me gusta y guarda este video.", "Etiqueta a una amiga.", "Nos vemos en el próximo video.", "Espero que les guste.", "Envío gratis a todo el país.", "Mira lo que encontré.", "No lo vas a creer.", "Te va a encantar.", "Cuéntame en los comentarios."])
    expect([f, literales(f)]).toEqual([f, 0]);
});

it("la duración que nadie eligió sale del análisis, se cree antes o después el proyecto; la elegida se queda", async () => {
  const s = await abrir();
  const larga = crearVideo("larga.mp4", ["red", "blue", "green", "yellow", "white", "black", "purple", "orange"]);
  const video = await s.subir(larga);
  const antes = await s.crear(video), elegida = await s.crear(video, { duracion: 20 });
  const ref = await s.analizar(video);
  const datosDe = async (id: string) => (await s.paso(id, "datos")).datos!;
  const poner = async (id: string, cambio: object) => { await s.editar(id, "datos", { ...await datosDe(id), ...cambio }); await s.aprobado(id, "datos"); return datosDe(id); };
  for (const id of [antes, elegida]) await s.aprobado(id, "datos");
  const despues = await s.crear(video);
  await s.aprobado(despues, "datos");
  expect(await datosDe(antes)).toEqual(await datosDe(despues));
  expect(await datosDe(antes)).toMatchObject({ duracion: 29, duracionAutomatica: true });
  expect((await datosDe(elegida)).duracion).toBe(20);

  // Al corregir el análisis o cambiar de video, aunque la pantalla devuelva la duración anterior.
  const { analisis } = ref.resultado!;
  await s.bien(`referencias/${ref.id}`, { ...analisis, escenas: analisis.escenas.slice(0, 5).map((e) => ({ ...e, segundos: 3 })) }, "PUT");
  expect((await poner(antes, { video })).duracion).toBe(20);
  expect((await poner(elegida, { video })).duracion).toBe(20);
  const corta = await s.subir(otra);
  await s.editar(antes, "datos", { ...await datosDe(antes), video: corta });
  await s.analizar(corta);
  await s.aprobado(antes, "datos");
  expect((await datosDe(antes)).duracion).toBe(14);
  // Escribir otra la elige; quitarla la devuelve al análisis.
  expect(await poner(antes, { duracion: 25 })).not.toHaveProperty("duracionAutomatica");
  expect((await poner(antes, { video })).duracion).toBe(25);
  expect(await poner(antes, { duracion: undefined })).toMatchObject({ duracion: 20, duracionAutomatica: true });
}, 60_000);

it("una frase corta literal pide aceptarla, y citar la ajena en una nota no la hace propia", async () => {
  hablan();
  const corta = "Mi abuela nunca creyó en licuadoras.";
  responder(TAREA_ANALISIS, (j) => ({ ...j, ajeno: { ...j.ajeno, frases: [...j.ajeno.frases, corta] } }));
  const s = await abrir();
  const video = await s.subir(tendencia);
  await s.analizar(video);
  const id = await s.crear(video);
  let g = (await s.conGuiones(id))!;
  const ajustar = async (nota: string, voz: string) => {
    responder(TAREA.ajuste, (j) => { j.escenas[1].voz = voz; return j; });
    await s.bien(`proyectos/${id}/guiones/${g.id}/ajustar`, { nota, version: g.version });
    await s.ctx.queue.idle(id);
    g = (await s.paso(id, "guiones")).datos!.guiones[0]!;
  };
  for (const nota of [`Cambia «${AJENA}» por otra cosa`, `Quita "${AJENA}"`, `No digas “${AJENA}”`]) {
    await ajustar(nota, AJENA);
    expect((await s.aprobar(id, "guiones")).cuerpo.error).toContain("Escena 2: repite «Yo barría");
  }
  await ajustar(`Di algo distinto de «${corta}»`, corta);
  const version = (await s.paso(id, "guiones")).version;
  const sinAceptar = await s.pedir(`proyectos/${id}/pasos/guiones/aprobar`, { version });
  expect(sinAceptar).toMatchObject({ status: 409, cuerpo: { error: expect.stringMatching(/^Revisa esto antes de aprobar: .*repite «Mi abuela nunca creyó en licuadoras»/) } });
  await s.aprobado(id, "guiones");
}, 60_000);

it("de la referencia al video aprobado: sigue su estructura y sus planos, con producto, texto y persona propios", async () => {
  hablan();
  const s = await abrir();
  const video = await s.subir(tendencia), producto = await s.subir(foto);
  const ref = await s.analizar(video);
  const id = await s.crear(video, { brief: { ...brief, fotosProducto: [producto] } });
  const { guion, avisos } = (await s.conGuiones(id))!;

  // Al aprobar los datos queda fija la versión del análisis, y la duración es la del original más la tarjeta final.
  expect((await s.paso(id, "datos")).datos).toMatchObject({ video: ref.resultado!.key, duracion: 17, duracionAutomatica: true });
  expect(await s.bien<VistaTendencia>(`proyectos/${id}/tendencia`)).toMatchObject({ key: ref.resultado!.key, falta: null, referencia: { id: ref.id, video } });

  const pedido = s.de("text").find((p) => p.prompt.startsWith(TAREA.guion))!.prompt;
  expect(leerBloque(pedido, "referencia")).toMatchObject({ gancho: ref.resultado!.analisis.gancho, ritmo: ref.resultado!.analisis.ritmo, tipoEscena: "dialogo", plan: { clips: 4, segundosPorEscena: 3 } });
  expect(JSON.stringify(leerBloque(pedido, "escenas"))).toContain("Encuadre: primer plano a la altura de los ojos");
  expect(guion.escenas).toHaveLength(4);
  expect(guion.escenas.every((e) => e.tipo === "dialogo" && e.hablante === guion.escenas[0]!.hablante)).toBe(true);
  expect(avisos).toEqual([]);

  const avatarId = await s.conPersona(id);
  const { minimo } = await s.estimar(id);
  s.espia.pedidos.length = 0;
  await s.generar(id, "produccion");
  const v = await s.ver(id);
  expect([v.estado, v.error, v.versiones.map((x) => x.nombre), v.rehacible]).toEqual(["listo", null, ["Voz original"], true]);
  expect(s.espia.pedidos).toHaveLength(minimo);
  await s.aprobado(id, "produccion");
  expect((await s.bien(`proyectos/${id}`)).actual).toBeNull();
  expect((await s.app.request(`/api/files/${v.versiones[0]!.key}`)).status).toBe(200);

  const caras = s.ctx.services.avatares.referencias(avatarId, "A");
  const ajenos = new Set([video, ref.resultado!.key, ...ref.resultado!.cuadros.map((c) => c.key)]);
  for (const p of [...s.de("image"), ...s.de("video")]) {
    expect(p.inputs!.filter((i) => i.role === "person")).toEqual(caras);
    expect(p.inputs!.some((i) => ajenos.has(i.key))).toBe(false);
    expect(p.prompt).toContain("Luz natural, colores cálidos y casa real");
  }
  expect(s.de("image").every((p) => p.inputs!.some((i) => i.key === producto))).toBe(true);
  const primero = s.de("video").find((p) => p.prompt.includes("Encuadre: primer plano a la altura de los ojos."))!;
  expect(primero.prompt).toContain("CÁMARA: acercamiento rápido.");
  for (const p of s.de("video").filter((x) => x.speech)) {
    expect(p.speech).toMatchObject({ voice: "alegre", speaker: "A", language: "es-MX" });
    expect(p.prompt).toContain("Español peruano");
  }
  const [entrada] = entradasDe(s, id);
  expect(entrada).toMatchObject({ tarjeta: { marca: "Licuamás", oferta: "Envío gratis en Lima", fotoKey: producto } });
  expect(JSON.stringify([s.espia.pedidos, guion, entrada])).not.toMatch(/trapex|barría|esconderse/i);

  // Borrar el proyecto no toca la referencia, que puede servir a otros.
  await s.pedir(`proyectos/${id}`, {}, "DELETE");
  for (const k of ajenos) expect(await s.ctx.storage.head(k)).not.toBeNull();
  expect(await s.ctx.storage.head(v.versiones[0]!.key)).toBeNull();
}, 90_000);

it("dice qué falta con la referencia: el video, su análisis, esperar o repetirlo", async () => {
  const s = await abrir();
  const falta = async (id: string) => { const r = await s.aprobar(id, "datos"); expect(r.status).toBe(409); return r.cuerpo.error as string; };
  expect(await falta(await s.crear())).toBe("Falta: video de la tendencia.");
  const video = await s.subir(tendencia);
  const id = await s.crear(video);
  expect(await falta(id)).toContain("todavía no se ha analizado");
  expect(await s.bien(`proyectos/${id}/tendencia`)).toMatchObject({ key: null, falta: expect.stringContaining("todavía no se ha analizado"), referencia: null });

  s.espia.retener = () => true;
  const { id: refId } = await s.bien<VistaReferencia>("referencias", { key: video });
  expect(await falta(id)).toContain("todavía se está analizando");
  s.espia.retener = () => false;
  s.espia.fallar = () => true;
  await s.ctx.queue.idle(`referencia-${refId}`);
  const segunda = await s.subir(otra);
  expect((await s.analizar(segunda)).estado).toBe("fallido");
  const roto = await s.crear(segunda);
  expect(await falta(roto)).toMatch(/^No se pudo analizar el video de la tendencia: .*fallo de prueba\. Analízalo otra vez/);

  s.espia.fallar = () => false;
  await s.analizar(segunda);
  await s.aprobado(roto, "datos");
  // El mismo video subido otra vez lleva al mismo análisis, sin pedirlo de nuevo.
  s.espia.pedidos.length = 0;
  const copia = await s.subir(otra);
  await s.analizar(copia);
  expect(s.espia.pedidos).toEqual([]);
  await s.aprobado(await s.crear(copia), "datos");

  // Tampoco se produce si el análisis dejó de existir.
  const listo = await s.listo();
  s.ctx.db.exec("DELETE FROM referencias");
  expect(await s.pedir(`proyectos/${listo}/pasos/produccion/ejecutar`, {})).toMatchObject({ status: 409, cuerpo: { error: expect.stringContaining("todavía no se ha analizado") } });
  expect(s.espia.pedidos).toEqual([]);
}, 60_000);

it("no copia frases del original: se corrigen al escribir y un guion que las trae no se aprueba", async () => {
  const s = await abrir();
  const ponerFrase = (j: any) => { j.escenas[1].voz = AJENA; return j; };
  responder(TAREA.guion, (j, n) => (n === 1 ? ponerFrase(j) : j));
  const video = await s.subir(tendencia);
  await s.analizar(video);
  const id = await s.crear(video);
  const g = (await s.conGuiones(id))!;
  expect(s.de("text").filter((p) => p.prompt.startsWith(TAREA.guion))).toHaveLength(2);
  expect(JSON.stringify(g.guion)).not.toContain("barría");

  responder(TAREA.ajuste, ponerFrase);
  await s.bien(`proyectos/${id}/guiones/${g.id}/ajustar`, { nota: "Que suene más cercano", version: g.version });
  await s.ctx.queue.idle(id);
  const ajustado = (await s.paso(id, "guiones")).datos!.guiones[0]!;
  expect(ajustado.avisos.join()).toContain("Escena 2: repite «Yo barría tres veces y el piso seguía igual»");
  expect(await s.aprobar(id, "guiones")).toMatchObject({ status: 409, cuerpo: { error: expect.stringContaining("del anuncio de referencia") } });
  await s.editar(id, "guiones", { id: g.id, guion: { ...ajustado.guion, escenas: ajustado.guion.escenas.map((e, i) => (i === 1 ? { ...e, voz: "Lo dejo para después y se complica." } : e)) } });
  await s.aprobado(id, "guiones");

  // Si insiste al escribir desde cero, el guion no se entrega.
  responder(TAREA.guion, ponerFrase);
  const otro = await s.crear(video);
  await expect(s.conGuiones(otro)).rejects.toThrow();
  expect(await s.paso(otro, "guiones")).toMatchObject({ estado: "fallido", datos: null, error: expect.stringContaining("del anuncio de referencia") });
}, 60_000);

it("si el original solo tiene una voz que narra, el video también, y con la voz elegida", async () => {
  const s = await abrir();
  const id = await s.listo();
  const { minimo } = await s.estimar(id);
  await s.generar(id, "produccion");
  const v = await s.ver(id);
  expect([v.estado, v.versiones.map((x) => x.nombre)]).toEqual(["listo", ["Narración"]]);
  expect(s.de("video").every((p) => !p.speech)).toBe(true);
  expect(s.de("voice")[0]!.voice).toBe("alegre");
  expect(s.de("voice")[0]!.style).toMatch(/peruano/);
  // Cada escena, con el encuadre y el movimiento de la que imita.
  for (const { encuadre, movimiento } of (await s.bien<VistaTendencia>(`proyectos/${id}/tendencia`)).analisis!.escenas)
    expect(s.de("video").filter((p) => p.prompt.includes(`Encuadre: ${encuadre}.`) && p.prompt.includes(`CÁMARA: ${movimiento}.`))).toHaveLength(1);
  expect(s.espia.pedidos).toHaveLength(minimo);
}, 60_000);

it("con voz fija entrega dos versiones, parte lo que no cabe en un clip y no pasa del máximo estimado", async () => {
  hablan();
  responder(TAREA_REVISION, () => ({ problemas: [{ detalle: "otra cara", grave: true }], motivo: "otra cara", puntaje: 1 }));
  const s = await abrir({ extra: { CLIP_MAX_SEGUNDOS: "6" } });
  const video = await s.subir(tendencia);
  await s.analizar(video);
  const id = await s.crear(video, { opciones: { modoVoz: "fija" } });
  const g = (await s.conGuiones(id))!;
  const larga = "Yo salía cada mañana sin desayunar y llegaba cansada al trabajo. Hasta que una amiga me contó cómo se prepara un batido.";
  await s.editar(id, "guiones", { id: g.id, guion: { ...g.guion, escenas: g.guion.escenas.map((e, i) => (i === 0 ? { ...e, voz: larga } : e)) } as Guion });
  await s.conPersona(id);
  const e = await s.estimar(id);
  // Sin los tiempos de cada palabra, la narración simulada no se puede cortar y se pide por partes.
  const motor = s.ctx.engines.list().find((m) => m.id === "espia")!, { poll } = motor;
  motor.poll = async (x, p) => {
    const r = await poll(x, p);
    return p.kind === "voice" && r.status === "done" ? { ...r, result: { ...r.result, words: undefined } } : r;
  };
  s.espia.pedidos.length = 0;
  await s.generar(id, "produccion");
  const v = await s.ver(id);
  expect([v.estado, v.versiones.map((x) => x.nombre)]).toEqual(["listo", ["Voz original", "Voz fija"]]);
  expect(v.escenas.map((x) => x.nombre).filter(Boolean)).toEqual(["Escena 1, parte 2"]);
  expect(Math.max(...s.de("video").map((p) => p.seconds))).toBeLessThanOrEqual(6);
  expect(s.de("voice").every((p) => p.voice === "alegre")).toBe(true);
  // El revisor rechaza todo: es el peor caso.
  expect(s.espia.pedidos).toHaveLength(e.maximo);
  const [original, fija] = entradasDe(s, id);
  expect([original!.escenas.every((x) => x.usarAudioClip), fija!.escenas.every((x) => x.vozKey)]).toEqual([true, true]);
}, 90_000);

it("reintenta solo lo fallido, rehace una escena, cancela y continúa tras un reinicio", async () => {
  hablan();
  const carpeta = mkdtempSync(join(tmpdir(), "t22b-datos-"));
  quitar.push(() => rmSync(carpeta, { recursive: true, force: true }));
  const a = await abrir({ carpeta });
  const id = await a.listo();
  let fallos = 1;
  a.espia.fallar = (p) => p.kind === "video" && fallos-- > 0;
  await a.generar(id, "produccion");
  expect(await a.ver(id)).toMatchObject({ estado: "fallido", error: expect.stringContaining("fallo de prueba"), versiones: [] });
  a.espia.pedidos.length = 0;
  await a.generar(id, "produccion");
  expect(a.espia.pedidos.map((p) => p.kind)).toEqual(["video"]);
  const v = await a.ver(id);
  expect(v.estado).toBe("listo");

  a.espia.pedidos.length = 0;
  a.espia.retener = (p) => p.kind === "video";
  const rehacer = async () => (await a.pedir(`proyectos/${id}/produccion/${v.guionId}/escenas/1/rehacer`, { que: "clip" })).status;
  expect(await rehacer()).toBe(202);
  await expect.poll(() => a.de("video").length, { timeout: 10_000 }).toBe(1);
  await a.bien(`proyectos/${id}/produccion/cancelar`, {});
  await a.ctx.queue.idle(id);
  expect(await a.ver(id)).toMatchObject({ estado: "cancelado", versiones: v.versiones });
  expect(await rehacer()).toBe(202);
  await expect.poll(async () => (await a.ver(id)).escenas[0]!.estado, { timeout: 10_000 }).toBe("corriendo");
  await a.cerrar();

  const b = await abrir({ carpeta });
  await b.ctx.queue.idle(id, 60_000);
  const nuevo = await b.ver(id);
  expect(nuevo.estado).toBe("listo");
  expect(nuevo.escenas.map((e, i) => e.clipKey === v.escenas[i]!.clipKey)).toEqual(v.escenas.map((_, i) => i > 0));
  expect(nuevo.versiones[0]!.key).not.toBe(v.versiones[0]!.key);
  expect(b.de("image")).toEqual([]);
}, 90_000);

it("corregir el análisis no cambia un proyecto hasta que se elige otra vez, y entonces pide guiones nuevos", async () => {
  const s = await abrir();
  const video = await s.subir(tendencia);
  const ref = await s.analizar(video);
  const id = await s.crear(video);
  await s.conGuiones(id);
  await s.aprobado(id, "guiones");
  const datos = (await s.paso(id, "datos")).datos!;
  // Mandar el mismo video otra vez no es un cambio.
  await s.editar(id, "datos", { ...datos, video });
  expect((await s.paso(id, "guiones")).estado).toBe("aprobado");

  const { analisis } = ref.resultado!;
  const nueva = await s.bien<VistaReferencia>(`referencias/${ref.id}`, { ...analisis, gancho: "Una pregunta directa" }, "PUT");
  expect((await s.paso(id, "guiones")).estado).toBe("aprobado");
  expect(await s.bien(`proyectos/${id}/tendencia`)).toMatchObject({ key: ref.resultado!.key, referencia: { resultado: { key: nueva.resultado!.key } } });

  await s.editar(id, "datos", { ...datos, video });
  await s.aprobado(id, "datos");
  expect((await s.paso(id, "datos")).datos!.video).toBe(nueva.resultado!.key);
  for (const k of ["estrategia", "angulos"] as const) await s.aprobado(id, k);
  expect((await s.paso(id, "guiones")).estado).toBe("desactualizado");
  s.espia.pedidos.length = 0;
  await s.generar(id, "guiones");
  expect(leerBloque(s.de("text")[0]!.prompt, "referencia")).toMatchObject({ gancho: "Una pregunta directa" });
}, 60_000);
