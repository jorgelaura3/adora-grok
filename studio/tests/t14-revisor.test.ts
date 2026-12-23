import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { registrarRespuestaMock } from "../src/server/engines/mock/respuestas.ts";
import { maxCorrecciones, TAREA_REVISION, type Revision } from "../src/server/review/imagen.ts";
import type { EscenaVisual, PedidoEscenas, ResultadoClipEscena, ResultadoImagenEscena } from "../src/server/scenes/tipos.ts";
import type { PedidoMotor, PedidoTexto } from "../src/shared/engine.ts";
import { appDePrueba } from "./helpers.ts";

const limpiar: (() => void)[] = [];
afterEach(() => { for (const f of limpiar.splice(0)) f(); });

const FOTO = "foto-producto.png";
const conVaso: EscenaVisual = { numero: 4, objetivo: "producto", queSeVe: "Una mano sostiene el Licuamás en la calle", segundos: 3 };
const pedido = (extra: Partial<PedidoEscenas> = {}): PedidoEscenas => ({
  groupId: "g", prefijo: "video-1", escenas: [conVaso], estiloVisual: "Diorama tejido a crochet", aspecto: "9:16", motor: "espia",
  producto: { nombre: "Licuamás", descripcion: "Vaso cilíndrico verde con tapa, sin asa ni pico.", fotos: [FOTO] }, ...extra,
});
const aprueba: Revision = { problemas: [], motivo: "", puntaje: 9 };
const rechaza = (puntaje: number, motivo: string, ...problemas: string[]): Revision => ({ problemas: problemas.map((detalle) => ({ detalle, grave: true })), motivo, puntaje });
const JARRA = rechaza(2, "El vaso se volvió una jarra.", "asa lateral que no existe", "falta la tapa");

/** Las respuestas del revisor se dan en orden; sin ellas vale la del motor simulado. */
async function montar({ env = {}, dir, respuestas }: { env?: Record<string, string>; dir?: string; respuestas?: Revision[] } = {}) {
  const s = await appDePrueba({ ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", ...env }, dir);
  const mock = s.ctx.engines.list().find((m) => m.id === "mock")!;
  const pedidos: PedidoMotor[] = [];
  const espia = { antes: undefined as undefined | ((p: PedidoMotor) => string | undefined), lista: (_: PedidoMotor) => true };
  s.ctx.engines.register({
    ...mock, id: "espia", nombre: "Espía",
    async start(p) {
      pedidos.push(p);
      const externalId = espia.antes?.(p);
      return externalId ? { externalId } : mock.start(p);
    },
    poll: async (id, p) => (espia.lista(p) ? mock.poll(id, p) : { status: "running" }),
  });
  if (respuestas) limpiar.push(registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_REVISION), () => respuestas.shift()!));
  const de = (kind: PedidoMotor["kind"]) => pedidos.filter((p) => p.kind === kind);
  const imagen = (id: string) => s.ctx.queue.get(id)!.result as ResultadoImagenEscena;
  return { ...s, q: s.ctx.queue, servicio: s.ctx.services.escenas, espia, pedidos, de, imagen, revisiones: () => de("text") as PedidoTexto[] };
}
/** Imágenes revisadas, en orden. */
const vistas = (revisiones: PedidoTexto[]) => revisiones.map((p) => p.inputs![0]!.key);

it("rechaza un producto que cambió de forma y el motivo llega al siguiente intento", async () => {
  const s = await montar({ respuestas: [JARRA, aprueba] });
  const { imagenes, clips } = s.servicio.encolar(pedido());
  s.start();
  expect((await s.q.idle("g")).map((t) => [t.status, t.attempts])).toEqual([["listo", 1], ["listo", 1]]);

  expect(s.pedidos.map((p) => p.kind)).toEqual(["image", "text", "image", "text", "video"]);
  const [primera, segunda] = vistas(s.revisiones());
  expect(s.revisiones()[0]!.inputs).toEqual([{ role: "media", key: primera }, { role: "product", key: FOTO }]);
  expect(s.de("image")[0]!.prompt).not.toContain("CORRIGE");
  expect(s.de("image")[1]!.prompt).toMatch(/CORRIGE[^]*El vaso se volvió una jarra \(asa lateral que no existe; falta la tapa\)/);
  expect(s.imagen(imagenes[0]!)).toEqual({ key: segunda, avisos: [] });
  expect((s.q.get(clips[0]!)!.result as ResultadoClipEscena).keyImagen).toBe(segunda);
});

it("agotados los intentos se queda con la mejor imagen y avisa", async () => {
  const s = await montar({ respuestas: [JARRA, rechaza(6, "La tapa es roja"), rechaza(3, "Tiene un asa")] });
  const { imagenes } = s.servicio.encolar(pedido());
  s.start();
  // Rechazar no gasta los reintentos técnicos de la cola.
  expect((await s.q.idle("g")).map((t) => [t.status, t.attempts])).toEqual([["listo", 1], ["listo", 1]]);
  expect([s.de("image").length, s.revisiones().length]).toEqual([3, 3]);
  expect(s.imagen(imagenes[0]!)).toEqual({ key: vistas(s.revisiones())[1], avisos: ["Escena 4: la imagen no pasó la revisión: La tapa es roja"] });
});

it.each([["1", 2], ["3", 4]])("REVISION_MAX_INTENTOS=%s genera hasta %i imágenes", async (valor, total) => {
  const s = await montar({ env: { REVISION_MAX_INTENTOS: valor }, respuestas: Array(9).fill(JARRA) });
  s.servicio.encolar(pedido());
  s.start();
  await s.q.idle("g");
  expect([s.de("image").length, s.revisiones().length]).toEqual([total, total]);
});

it("con REVISION_MAX_INTENTOS=0 no revisa, y un valor no válido usa 2", async () => {
  const s = await montar({ env: { REVISION_MAX_INTENTOS: "0" } });
  const { imagenes } = s.servicio.encolar(pedido());
  s.start();
  await s.q.idle("g");
  expect(s.pedidos.map((p) => p.kind)).toEqual(["image", "video"]);
  expect(s.imagen(imagenes[0]!).avisos).toEqual([]);
  expect([undefined, "", " ", "x", "-1", "1.5", "0", "4"].map(maxCorrecciones)).toEqual([2, 2, 2, 2, 2, 2, 0, 4]);
});

it("por defecto el motor simulado aprueba, también una escena sin producto", async () => {
  const s = await montar();
  const calle = { ...conVaso, numero: 1, objetivo: "problema", queSeVe: "Una persona cansada mira la lluvia" };
  const { imagenes } = s.servicio.encolar(pedido({ escenas: [calle] }));
  s.start();
  await s.q.idle("g");
  expect(s.pedidos.map((p) => p.kind)).toEqual(["image", "text", "video"]);
  expect(s.imagen(imagenes[0]!).avisos).toEqual([]);
  const { prompt } = s.revisiones()[0]!;
  expect(prompt).toContain(calle.queSeVe);
  expect(prompt).toContain("Diorama tejido a crochet");
  expect(prompt).toContain("que el producto no aparezca es correcto");
});

it("sin fotos compara con la escena de referencia, y a esta con la descripción", async () => {
  const s = await montar();
  const { imagenes } = s.servicio.encolar(pedido({
    producto: { ...pedido().producto, fotos: [] }, escenas: [conVaso, { ...conVaso, numero: 5, queSeVe: "El Licuamás sobre la mesa" }],
  }));
  s.start();
  await s.q.idle("g");
  const [guia, otra] = imagenes.map((id) => s.imagen(id).key);
  expect(s.revisiones().map((p) => p.inputs)).toEqual([[{ role: "media", key: guia }], [{ role: "media", key: otra }, { role: "product", key: guia }]]);
  expect(s.revisiones()[0]!.prompt).toContain("No hay foto del producto");
});

it("un fallo del revisor conserva la imagen, avisa y no bloquea el video", async () => {
  const s = await montar();
  s.espia.antes = (p) => (p.kind === "text" ? "mock-fallo-definitivo-x" : undefined);
  const { imagenes } = s.servicio.encolar(pedido());
  s.start();
  expect((await s.q.idle("g")).map((t) => [t.status, t.attempts])).toEqual([["listo", 1], ["listo", 1]]);
  expect(s.pedidos.map((p) => p.kind)).toEqual(["image", "text", "video"]);
  expect(s.imagen(imagenes[0]!)).toEqual({ key: vistas(s.revisiones())[0], avisos: [expect.stringMatching(/^Escena 4: no se pudo revisar la imagen/)] });
});

it.each<[string, Revision, boolean]>([
  ["nota baja sin problemas", { problemas: [], motivo: "", puntaje: 1 }, false],
  ["nota alta con un problema grave", { problemas: [{ detalle: "tiene un asa", grave: true }], motivo: "", puntaje: 9.5 }, false],
  ["nota alta con un detalle menor", { problemas: [{ detalle: "luz algo dura", grave: false }], motivo: "", puntaje: 7 }, true],
  ["nota alta sin problemas", { problemas: [], motivo: "", puntaje: 9.5 }, true],
])("la aprobación sale de la nota y los problemas graves: %s", async (_, respuesta, aprobada) => {
  const s = await montar({ env: { REVISION_MAX_INTENTOS: "1" }, respuestas: [respuesta, aprueba] });
  s.servicio.encolar(pedido());
  s.start();
  await s.q.idle("g");
  expect(s.revisiones()).toHaveLength(aprobada ? 1 : 2);
});

it("un problema grave con nota alta no gana a una imagen que conserva el producto", async () => {
  const s = await montar({ env: { REVISION_MAX_INTENTOS: "1" }, respuestas: [rechaza(5, "Falta luz"), rechaza(9.5, "Es una jarra", "asa")] });
  const { imagenes } = s.servicio.encolar(pedido());
  s.start();
  await s.q.idle("g");
  expect(s.imagen(imagenes[0]!).key).toBe(vistas(s.revisiones())[0]);
});

it("un fallo pasajero del revisor se reintenta una vez", async () => {
  const s = await montar();
  let veces = 0;
  s.espia.antes = (p) => (p.kind === "text" && ++veces === 1 ? "mock-fallo-temporal-x" : undefined);
  const { imagenes } = s.servicio.encolar(pedido());
  s.start();
  await s.q.idle("g");
  expect(s.pedidos.map((p) => p.kind)).toEqual(["image", "text", "text", "video"]);
  expect(s.imagen(imagenes[0]!).avisos).toEqual([]);

  s.pedidos.length = 0;
  s.espia.antes = (p) => (p.kind === "text" ? "mock-fallo-temporal-x" : undefined);
  const b = s.servicio.encolar(pedido({ groupId: "h", prefijo: "video-2" }));
  expect((await s.q.idle("h")).map((t) => t.status)).toEqual(["listo", "listo"]);
  expect(s.pedidos.map((p) => p.kind)).toEqual(["image", "text", "text", "video"]);
  expect(s.imagen(b.imagenes[0]!).avisos).toEqual([expect.stringContaining("no se pudo revisar")]);
});

it("si no se puede revisar la corrección, se usa esta y no la rechazada", async () => {
  const s = await montar({ respuestas: [JARRA] });
  s.espia.antes = (p) => (p.kind === "text" && s.revisiones().length > 1 ? "mock-fallo-definitivo-x" : undefined);
  const { imagenes } = s.servicio.encolar(pedido());
  s.start();
  await s.q.idle("g");
  expect(s.pedidos.map((p) => p.kind)).toEqual(["image", "text", "image", "text", "video"]);
  expect(s.imagen(imagenes[0]!)).toEqual({ key: vistas(s.revisiones())[1], avisos: [expect.stringContaining("corregida y se usa sin revisar")] });
});

it("rehacer una imagen rechazada lleva el motivo a su primer pedido, y no se olvida al rehacer otra vez", async () => {
  const s = await montar({ env: { REVISION_MAX_INTENTOS: "1" }, respuestas: [JARRA, rechaza(3, "Tiene pico"), aprueba, aprueba] });
  s.servicio.encolar(pedido());
  s.start();
  await s.q.idle("g");
  for (let i = 0; i < 2; i++) {
    s.pedidos.length = 0;
    s.servicio.repetir({ groupId: "g", numero: 4, que: "imagen" });
    await s.q.idle("g");
    expect(s.pedidos.map((p) => p.kind)).toEqual(["image", "text", "video"]);
    expect(s.pedidos[0]!.prompt).toMatch(/CORRIGE[^]*El vaso se volvió una jarra[^]*Tiene pico/);
  }
});

it("una caída a media revisión la retoma sin repetir imágenes ni revisiones", async () => {
  const dir = mkdtempSync(join(tmpdir(), "revisor-"));
  try {
    const a = await montar({ dir, respuestas: [JARRA, aprueba] });
    // La segunda revisión queda enviada y sin respuesta.
    a.espia.lista = (p) => p.kind !== "text" || a.revisiones().length < 2;
    const { imagenes: [id] } = a.servicio.encolar(pedido());
    a.start();
    await expect.poll(() => a.q.get(id!)!.state).toMatchObject({ intentos: [{ puntaje: 2 }], porRevisar: expect.any(String), revisionId: expect.any(String) });
    expect(a.pedidos.map((p) => p.kind)).toEqual(["image", "text", "image", "text"]);
    await a.cerrar();
    for (const f of limpiar.splice(0)) f();

    const b = await montar({ dir, respuestas: [aprueba] });
    b.start();
    expect((await b.q.idle("g")).map((t) => t.status)).toEqual(["listo", "listo"]);
    expect(b.pedidos.map((p) => p.kind)).toEqual(["video"]);
    expect(b.imagen(id!)).toEqual({ key: vistas(a.revisiones())[1], avisos: [] });
    await b.cerrar();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("compara cada cara con las fotos de su persona, en la misma revisión", async () => {
  const s = await montar({ respuestas: [rechaza(8, "La persona A es otra", "la cara de la persona A tiene otros rasgos"), aprueba, aprueba] });
  const personas = [{ label: "A", descripcion: "Mujer de 30", keys: ["a1.png", "a2.png"] }, { label: "B", descripcion: "Hombre de 40", keys: ["b1.png"] }];
  for (const key of personas.flatMap((p) => p.keys)) await s.ctx.storage.put(key, Buffer.from("x"), "image/png");
  s.servicio.encolar(pedido({ personas, escenas: [{ ...conVaso, personas: ["A"] }] }));
  s.start();
  await s.q.idle("g");
  // Una cara distinta rechaza la imagen aunque la nota sea alta, sin ejecuciones de más.
  expect(s.pedidos.map((p) => p.kind)).toEqual(["image", "text", "image", "text", "video"]);
  expect(s.de("image")[1]!.prompt).toContain("la cara de la persona A tiene otros rasgos");
  const { inputs, prompt } = s.revisiones()[0]!;
  expect(inputs!.slice(1)).toEqual([{ role: "product", key: FOTO }, { role: "person", key: "a1.png", label: "A" }, { role: "person", key: "a2.png", label: "A" }]);
  expect(prompt).toMatch(/# Problemas graves[^#]*no es la de sus fotos/);
  expect(prompt).toMatch(/# Variación normal[^#]*La cara no se ve[^#]*no lo cuentes como problema/);

  s.pedidos.length = 0;
  s.servicio.encolar(pedido({ groupId: "h", prefijo: "video-2" }));
  await s.q.idle("h");
  expect(s.revisiones()[0]!.prompt).not.toContain("«person»");
});
