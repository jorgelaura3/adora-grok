import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, expect, it } from "vitest";
import type { Ctx } from "../src/server/contracts.ts";
import { pedidoImagen } from "../src/server/scenes/pedidos.ts";
import { escenaDeReferencia } from "../src/server/scenes/servicio.ts";
import type { EscenaVisual, PedidoEscenas, ResultadoClipEscena, ResultadoImagenEscena } from "../src/server/scenes/tipos.ts";
import type { PedidoImagen, PedidoMotor, PedidoVideo } from "../src/shared/engine.ts";
import guion from "./fixtures/guion-licuamas.json" with { type: "json" };
import { appDePrueba } from "./helpers.ts";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const carpeta = () => { const d = mkdtempSync(join(tmpdir(), "escenas-")); dirs.push(d); return d; };

const DESCRIPCION = "Vaso cilíndrico verde con tapa roscada, sin asa ni pico, un botón frontal y puerto USB-C.";
const FOTO = "foto-producto.png";
const sinFotos = { nombre: "Licuamás", descripcion: DESCRIPCION, fotos: [] };
const escenas: EscenaVisual[] = guion.escenas.map(({ numero, objetivo, queSeVe }) => ({ numero, objetivo, queSeVe, segundos: 3 }));
const pedido = (extra: Partial<PedidoEscenas> = {}): PedidoEscenas => ({
  groupId: "g", prefijo: "video-1", escenas, estiloVisual: "3D realista en corte", aspecto: "9:16",
  producto: { ...sinFotos, fotos: [FOTO] }, motor: "espia", ...extra,
});

/** Motor simulado que anota lo que recibe; `antes` puede desviar el pedido. */
interface Espia {
  pedidos: PedidoMotor[];
  imagenes(): PedidoImagen[]; clips(): PedidoVideo[];
  de(numero: number, kind: "image" | "video"): PedidoMotor[];
  antes?: (p: PedidoMotor) => string | undefined;
}
async function montar(dataDir?: string) {
  // Sin el revisor real: aquí se prueba el gancho con revisores propios.
  const s = await appDePrueba({ ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", REVISION_MAX_INTENTOS: "0" }, dataDir);
  const mock = s.ctx.engines.list().find((m) => m.id === "mock")!;
  const espia: Espia = {
    pedidos: [],
    imagenes: () => espia.pedidos.filter((p) => p.kind === "image"),
    clips: () => espia.pedidos.filter((p) => p.kind === "video"),
    de: (n, kind) => espia.pedidos.filter((p) => p.kind === kind && p.prompt.includes(escenas.find((e) => e.numero === n)!.queSeVe)),
  };
  s.ctx.engines.register({
    ...mock, id: "espia", nombre: "Espía",
    async start(p) {
      espia.pedidos.push(p);
      const externalId = espia.antes?.(p);
      return externalId ? { externalId } : mock.start(p);
    },
  });
  return { ...s, mock, espia, q: s.ctx.queue, servicio: s.ctx.services.escenas };
}
const resultado = <T>(ctx: Ctx, id: string) => ctx.queue.get(id)!.result as T;
const claveImagen = (ctx: Ctx, id: string) => resultado<ResultadoImagenEscena>(ctx, id).key;

it("seis escenas producen seis imágenes y seis clips con la foto y la misma ficha de producto", async () => {
  const { ctx, q, servicio, espia, start } = await montar();
  start();
  const { imagenes, clips } = servicio.encolar(pedido());
  expect((await q.idle("g")).map((t) => t.status)).toEqual(Array(12).fill("listo"));
  expect(new Set([...imagenes, ...clips]).size).toBe(12);
  expect([espia.imagenes().length, espia.clips().length]).toEqual([6, 6]);

  const ficha = /PRODUCTO:[^\n]*\n[^\n]*/;
  expect(new Set(espia.pedidos.map((p) => ficha.exec(p.prompt)?.[0])).size).toBe(1);
  for (const p of espia.pedidos) {
    expect(p.prompt).toContain(DESCRIPCION);
    expect(p.inputs).toContainEqual({ role: "product", key: FOTO });
    expect(p).toMatchObject({ aspect: "9:16" });
  }
  for (const p of espia.imagenes()) expect(p.prompt).toContain("3D realista en corte");
  escenas.forEach(({ numero }, i) => {
    const key = claveImagen(ctx, imagenes[i]!);
    expect(espia.de(numero, "video")[0]!.inputs![0]).toEqual({ role: "first_frame", key });
    const clip = resultado<ResultadoClipEscena>(ctx, clips[i]!);
    expect(clip).toMatchObject({ keyImagen: key, key: expect.stringMatching(/\.mp4$/) });
    expect(clip.seconds).toBeCloseTo(3, 1);
  });
  // Encolar otra vez, p. ej. tras un reinicio, no crea nada.
  expect(servicio.encolar(pedido())).toEqual({ imagenes, clips });
  expect(q.group("g")).toHaveLength(12);
});

it("si falla la 4 se rehace solo la 4, y revive lo que esperaba por ella", async () => {
  const { q, servicio, espia, start } = await montar();
  espia.antes = (p) => (espia.de(4, "image").includes(p) ? "mock-fallo-definitivo-x" : undefined);
  q.register("montaje", async () => "ok");
  start();
  const ids = servicio.encolar(pedido());
  const montaje = q.enqueue({ type: "montaje", payload: {}, groupId: "g", dependsOn: ids.clips });
  await q.idle("g");
  const estados = () => servicio.vigentes("g").map((e) => `${e.imagen.status}/${e.clip.status}`);
  expect(estados()).toEqual(["listo/listo", "listo/listo", "listo/listo", "fallido/cancelado", "listo/listo", "listo/listo"]);
  expect(q.get(montaje.id)!.status).toBe("cancelado");

  espia.antes = undefined;
  espia.pedidos = [];
  expect(servicio.repetir({ groupId: "g", numero: 4, que: "clip" })).toEqual({ imagen: ids.imagenes[3], clip: ids.clips[3] });
  await q.idle("g");
  expect(estados()).toEqual(Array(6).fill("listo/listo"));
  expect(q.get(montaje.id)!.status).toBe("listo");
  expect(espia.pedidos).toHaveLength(2);
  expect([espia.de(4, "image").length, espia.de(4, "video").length]).toEqual([1, 1]);
});

it("repetir algo terminado crea trabajos nuevos solo para esa escena", async () => {
  const { ctx, q, servicio, espia, start } = await montar();
  const dos = pedido({ escenas: escenas.slice(0, 2) });
  const v1 = servicio.encolar(dos);
  start();
  await q.idle("g");
  espia.pedidos = [];

  const clip2 = servicio.repetir({ groupId: "g", numero: 2, que: "clip" });
  expect(clip2.imagen).toBe(v1.imagenes[1]);
  expect(clip2.clip).not.toBe(v1.clips[1]);
  // Pedirlo dos veces seguidas no gasta doble.
  expect(servicio.repetir({ groupId: "g", numero: 2, que: "clip" })).toEqual(clip2);
  await q.idle("g");
  expect(espia.pedidos.map((p) => p.kind)).toEqual(["video"]);

  const imagen2 = servicio.repetir({ groupId: "g", numero: 2, que: "imagen" });
  await q.idle("g");
  expect(espia.pedidos.map((p) => p.kind)).toEqual(["video", "image", "video"]);
  const nueva = claveImagen(ctx, imagen2.imagen);
  expect(nueva).not.toBe(claveImagen(ctx, v1.imagenes[1]!));
  expect(resultado<ResultadoClipEscena>(ctx, imagen2.clip).keyImagen).toBe(nueva);
  expect(servicio.vigentes("g").map((e) => [e.imagen.id, e.clip.id])).toEqual([[v1.imagenes[0], v1.clips[0]], [imagen2.imagen, imagen2.clip]]);
  expect(() => servicio.repetir({ groupId: "g", numero: 9, que: "clip" })).toThrow("No existe la escena 9");
});

it("sin fotos, la primera escena con el producto es la referencia de las demás", async () => {
  const { ctx, q, servicio, espia, start } = await montar();
  // En el guion, la escena 3 es la primera que muestra el producto.
  const { imagenes } = servicio.encolar(pedido({ producto: sinFotos }));
  start();
  await q.idle("g");
  const key = claveImagen(ctx, imagenes[2]!);
  expect(espia.pedidos[0]).toBe(espia.de(3, "image")[0]);
  expect(espia.pedidos[0]!.inputs).toEqual([]);
  expect(espia.imagenes()).toHaveLength(6);
  for (const p of espia.imagenes().slice(1)) expect(p.inputs).toEqual([{ role: "product", key }]);
  for (const n of [1, 2, 4, 5, 6]) expect(espia.de(n, "video")[0]!.inputs).toContainEqual({ role: "product", key });
  expect(espia.de(3, "video")[0]!.inputs).toEqual([{ role: "first_frame", key }]);

  // La nueva versión de la referencia sigue mostrando el producto que copiaron las otras.
  espia.pedidos = [];
  const { imagen, clip } = servicio.repetir({ groupId: "g", numero: 3, que: "imagen" });
  await q.idle("g");
  expect(espia.pedidos).toHaveLength(2);
  expect(espia.imagenes()[0]!.inputs).toEqual([{ role: "product", key }]);
  expect(q.get(clip)!.status).toBe("listo");
  expect(claveImagen(ctx, imagen)).not.toBe(key);
});

it("si falla la referencia, repetir otra escena la reintenta primero", async () => {
  const { q, servicio, espia, start } = await montar();
  espia.antes = () => "mock-fallo-definitivo-x";
  servicio.encolar(pedido({ producto: sinFotos }));
  start();
  await q.idle("g");
  expect(espia.pedidos).toHaveLength(1);
  espia.antes = undefined;
  servicio.repetir({ groupId: "g", numero: 1, que: "imagen" });
  expect((await q.idle("g")).map((t) => t.status)).toEqual(Array(12).fill("listo"));
});

it("el clip dura lo que la voz, hacia arriba y con mínimo de 3", async () => {
  const { q, servicio, espia, start } = await montar();
  q.register("voz", async (p) => ({ key: "v.mp3", seconds: p.seconds }));
  const voz = (seconds: number) => q.enqueue({ type: "voz", payload: { seconds }, groupId: "g" }).id;
  servicio.encolar(pedido({ escenas: [
    { ...escenas[0]!, segundos: undefined, vozJobId: voz(4.03) },
    { ...escenas[1]!, segundos: undefined, vozJobId: voz(1.2) },
    { ...escenas[2]!, segundos: 4 },
  ] }));
  start();
  await q.idle("g");
  expect([1, 2, 3].map((n) => (espia.de(n, "video")[0] as PedidoVideo).seconds)).toEqual([5, 3, 4]);
  expect(espia.clips().every((p) => p.audio === false && !p.speech)).toBe(true);
});

it("las personas llegan con su etiqueta y el habla pide audio", async () => {
  const { q, servicio, espia, start } = await montar();
  const speech = { text: "Hola, pruébala", language: "es", speaker: "B" };
  servicio.encolar(pedido({
    personas: [{ label: "A", descripcion: "Mujer de 30", keys: ["a.png"] }, { label: "B", descripcion: "Hombre con barba", keys: ["b1.png", "b2.png"] }],
    escenas: [{ ...escenas[0]!, personas: ["B"], speech }],
  }));
  start();
  expect((await q.idle("g")).map((t) => t.error)).toEqual([null, null]);
  const [img] = espia.imagenes(), [clip] = espia.clips();
  expect(img!.inputs!.filter((i) => i.role === "person")).toEqual([{ role: "person", key: "b1.png", label: "B" }, { role: "person", key: "b2.png", label: "B" }]);
  expect(img!.prompt).toContain("Persona B: Hombre con barba");
  expect(img!.prompt).not.toContain("Mujer de 30");
  expect(clip).toMatchObject({ audio: true, speech });
  expect(clip!.inputs!.filter((i) => i.role === "person")).toEqual(img!.inputs!.filter((i) => i.role === "person"));
});

it("en un clip con dos personas habla solo la suya", async () => {
  const { q, servicio, espia, start } = await montar();
  servicio.encolar(pedido({
    personas: ["A", "B"].map((label) => ({ label, descripcion: `Persona ${label}`, keys: [`${label}.png`] })),
    escenas: [{ ...escenas[0]!, tono: "Voz suave.", speech: { text: "Hola", language: "es", speaker: "B" } }],
  }));
  start();
  await q.idle("g");
  expect(espia.clips()[0]!.prompt).toContain("La persona B habla con gestos naturales y los labios sincronizados. Su voz: Voz suave. La persona A escucha");
});

it("varias escenas pueden partir de la misma imagen, y rehacer una no cambia las demás", async () => {
  const { ctx, q, servicio, espia, start } = await montar();
  start();
  const base = escenas[0]!;
  const { imagenes, clips } = servicio.encolar(pedido({
    producto: sinFotos, sinReferencia: true,
    escenas: [{ ...base, fotograma: "Estudio con dos micrófonos" }, { ...base, numero: 2, imagenDe: 1 }],
  }));
  await q.idle("g");
  expect(new Set(imagenes).size).toBe(1);
  expect(espia.imagenes()).toHaveLength(1);
  expect(espia.imagenes()[0]!.prompt).toContain("ESCENA: Estudio con dos micrófonos");
  expect(espia.clips().map((p) => p.prompt.includes(base.queSeVe))).toEqual([true, true]);
  expect(servicio.vigentes("g").map((e) => e.imagen.id)).toEqual([imagenes[0], imagenes[0]]);

  const nueva = servicio.repetir({ groupId: "g", numero: 2, que: "imagen" });
  await q.idle("g");
  expect(servicio.vigentes("g").map((e) => [e.imagen.id, e.clip.id])).toEqual([[imagenes[0], clips[0]], [nueva.imagen, nueva.clip]]);
  expect(resultado<ResultadoClipEscena>(ctx, nueva.clip).keyImagen).toBe(claveImagen(ctx, nueva.imagen));

  // Al cambiar lo que se ve, el fotograma anterior ya no manda; volver a rehacer no repite el número de versión.
  const cambio = servicio.cambiar({ groupId: "g", numero: 1, escena: { queSeVe: "Una cocina con plantas" } });
  await q.idle("g");
  expect(espia.imagenes().at(-1)!.prompt).toContain("ESCENA: Una cocina con plantas");
  const otra = servicio.repetir({ groupId: "g", numero: 2, que: "imagen" });
  await q.idle("g");
  expect(espia.imagenes().at(-1)!.prompt).toContain("ESCENA: Estudio con dos micrófonos");
  expect(otra.imagen).not.toBe(nueva.imagen);
  expect(servicio.vigentes("g").map((e) => [e.imagen.id, e.clip.id])).toEqual([[cambio.imagen, cambio.clip], [otra.imagen, otra.clip]]);
  expect(() => servicio.encolar(pedido({ prefijo: "x", escenas: [{ ...base, imagenDe: 9 }] }))).toThrow("no tiene una propia");
});

it("un archivo equivocado se vuelve a pedir, sin retomar el malo", async () => {
  const { ctx, q, servicio, espia, mock, start, dir } = await montar();
  const mal = join(dir, "mal.mp4");
  await promisify(execFile)("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=s=64x36:d=1", "-pix_fmt", "yuv420p", mal]);
  await ctx.storage.put("horizontal.mp4", { path: mal }, "video/mp4");
  await ctx.storage.put("roto.png", new TextEncoder().encode("no soy una imagen"), "image/png");
  const vistos: unknown[] = [];
  ctx.engines.register({
    ...mock, id: "torpe", nombre: "Torpe",
    async start(p) {
      espia.pedidos.push(p);
      const primero = espia.pedidos.filter((x) => x.kind === p.kind).length === 1;
      return primero ? { externalId: `mal-${p.kind}` } : mock.start(p);
    },
    async poll(id, p) {
      if (!id.startsWith("mal-")) return mock.poll(id, p);
      vistos.push(id);
      return { status: "done", result: { key: p.kind === "image" ? "roto.png" : "horizontal.mp4" } };
    },
  });
  servicio.encolar(pedido({ escenas: [escenas[0]!], motor: "torpe" }));
  start();
  expect(await q.idle("g")).toMatchObject([{ status: "listo", attempts: 2 }, { status: "listo", attempts: 2 }]);
  expect(espia.pedidos.map((p) => p.kind)).toEqual(["image", "image", "video", "video"]);
  expect(vistos).toEqual(["mal-image", "mal-video"]);
});

it("el revisor hace corregir hasta 3 imágenes y se queda con la mejor", async () => {
  const { ctx, q, servicio, espia, start } = await montar();
  const notas = [4, 7, 2], vistas: string[] = [];
  ctx.services.revisorImagen = async ({ key, producto }) => {
    expect(producto.fotos).toEqual([FOTO]);
    vistas.push(key);
    return { aprobada: false, puntaje: notas[vistas.length - 1]!, motivo: `motivo ${vistas.length}` };
  };
  const { imagenes } = servicio.encolar(pedido({ escenas: [escenas[0]!] }));
  start();
  await q.idle("g");
  expect(espia.imagenes()).toHaveLength(3);
  expect(espia.imagenes()[0]!.prompt).not.toContain("CORRIGE");
  expect(espia.imagenes()[2]!.prompt).toMatch(/motivo 1[\s\S]*motivo 2/);
  expect(resultado(ctx, imagenes[0]!)).toEqual({ key: vistas[1], avisos: [expect.stringContaining("motivo 2")] });
});

it("una corrección o una revisión que fallan no pierden la imagen", async () => {
  const { ctx, q, servicio, espia, start } = await montar();
  let cae = false;
  ctx.services.revisorImagen = async () => {
    if (cae) throw new Error("revisor caído");
    return { aprobada: false, puntaje: 5, motivo: "tapa distinta" };
  };
  espia.antes = () => (espia.imagenes().length === 2 ? "mock-fallo-definitivo-x" : undefined);
  const a = servicio.encolar(pedido({ escenas: [escenas[0]!] }));
  start();
  await q.idle("g");
  expect(q.get(a.imagenes[0]!)).toMatchObject({ status: "listo", attempts: 1, result: { avisos: [expect.stringContaining("no se pudo corregir"), expect.stringContaining("tapa distinta")] } });
  cae = true;
  espia.antes = undefined;
  const b = servicio.encolar(pedido({ groupId: "h", prefijo: "video-2", escenas: [escenas[0]!] }));
  await q.idle("h");
  expect(q.get(b.imagenes[0]!)).toMatchObject({ status: "listo", attempts: 1, result: { avisos: [expect.stringContaining("revisor caído")] } });
});

it("tras reiniciar retoma la generación y no repite los intentos ya revisados", async () => {
  const dir = carpeta();
  const inicios: string[] = [];
  let lista = true, revisiones = 0;
  const lento = async () => {
    const s = await montar(dir);
    s.ctx.engines.register({
      ...s.mock, id: "lento", nombre: "Lento",
      start: async (p) => ({ externalId: `mock-lento-${inicios.push(p.kind)}` }),
      poll: async (id, p) => (lista ? s.mock.poll(id, p) : { status: "running" }),
    });
    return s;
  };
  const a = await lento();
  a.ctx.services.revisorImagen = async () => { revisiones++; lista = false; return { aprobada: false, puntaje: 3, motivo: "otra forma" }; };
  const { imagenes: [id] } = a.servicio.encolar(pedido({ escenas: [escenas[0]!], motor: "lento" }));
  a.start();
  await expect.poll(() => a.q.get(id!)!.state).toMatchObject({ externalId: "mock-lento-2", intentos: [{ puntaje: 3 }] });
  await a.cerrar();

  lista = true;
  const b = await lento();
  b.ctx.services.revisorImagen = async () => { revisiones++; return { aprobada: true, puntaje: 9, motivo: "" }; };
  b.start();
  expect((await b.q.idle("g")).map((t) => t.status)).toEqual(["listo", "listo"]);
  expect(inicios).toEqual(["image", "image", "video"]);
  expect(revisiones).toBe(2);
});

it("rechaza pedidos incompletos sin dejar trabajos a medias", async () => {
  const { q, servicio } = await montar();
  const con = (e: Partial<EscenaVisual>) => () => servicio.encolar(pedido({ escenas: [{ ...escenas[0]!, ...e }] }));
  expect(con({ segundos: undefined })).toThrow("necesita segundos o una voz");
  expect(con({ personas: ["Z"] })).toThrow("persona Z");
  expect(con({ vozJobId: "no-existe" })).toThrow("no-existe");
  expect(q.group("g")).toEqual([]);
});

/** Motor que entrega siempre el mismo clip, de la duración dada. */
async function motorDeClip(m: Awaited<ReturnType<typeof montar>>, segundos: number) {
  const ruta = join(m.dir, "corto.mp4");
  await promisify(execFile)("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `color=s=36x64:d=${segundos}`, "-pix_fmt", "yuv420p", ruta]);
  await m.ctx.storage.put("corto.mp4", { path: ruta }, "video/mp4");
  let pedidos = 0;
  m.ctx.engines.register({
    ...m.mock, id: "corto", nombre: "Corto",
    start: async (p) => (p.kind === "video" ? (pedidos++, { externalId: "corto" }) : m.mock.start(p)),
    poll: async (id, p) => (id === "corto" ? { status: "done", result: { key: "corto.mp4" } } : m.mock.poll(id, p)),
  });
  return () => pedidos;
}

it("un clip algo corto se usa con un aviso; uno de menos de la mitad se pide otra vez", async () => {
  const m = await montar();
  await motorDeClip(m, 5);
  m.start();
  m.servicio.encolar(pedido({ prefijo: "a", motor: "corto", escenas: [{ ...escenas[0]!, segundos: 7 }] }));
  const [, usable] = await m.q.idle("g");
  expect(usable).toMatchObject({ status: "listo", attempts: 1, result: { avisos: [expect.stringContaining("dura 5.0 s")] } });
  m.servicio.encolar(pedido({ groupId: "h", prefijo: "b", motor: "corto", escenas: [{ ...escenas[0]!, segundos: 12 }] }));
  expect((await m.q.idle("h"))[1]).toMatchObject({ status: "fallido", attempts: 3, error: expect.stringContaining("se pidieron 12 s") });
});

it("si falla el almacén no se genera otro clip", async () => {
  const m = await montar();
  const pedidos = await motorDeClip(m, 3);
  const { local } = m.ctx.storage;
  let fallos = 1;
  m.ctx.storage.local = async (k) => { if (k === "corto.mp4" && fallos-- > 0) throw new Error("sin conexión"); return local.call(m.ctx.storage, k); };
  m.start();
  m.servicio.encolar(pedido({ motor: "corto", escenas: [escenas[0]!] }));
  expect((await m.q.idle("g"))[1]).toMatchObject({ status: "listo", attempts: 2 });
  expect(pedidos()).toBe(1);
});

it("el clip recibe el estilo visual, sin exigir realismo", async () => {
  const { q, servicio, espia, start } = await montar();
  start();
  servicio.encolar(pedido({ estiloVisual: "plastilina cuadro a cuadro", escenas: [escenas[0]!] }));
  await q.idle("g");
  expect(espia.clips()[0]!.prompt).toContain("ESTILO: plastilina cuadro a cuadro");
  expect(espia.clips()[0]!.prompt).not.toContain("físicamente posible");
});

it("un clip pendiente que ya fue reemplazado no se genera", async () => {
  const { ctx, q, servicio, espia, start } = await montar();
  const una = pedido({ escenas: [escenas[0]!] });
  const v1 = servicio.encolar(una);
  // Imagen lista y clip aún en espera, como cuando la cola está llena.
  await ctx.storage.put("lista.png", new TextEncoder().encode("x"), "image/png");
  ctx.db.prepare("UPDATE trabajos SET status = 'listo', result = ? WHERE id = ?").run(JSON.stringify({ key: "lista.png", avisos: [] }), v1.imagenes[0]!);
  const v2 = servicio.repetir({ groupId: "g", numero: 1, que: "imagen" });
  start();
  await q.idle("g");
  expect(q.get(v1.clips[0]!)).toMatchObject({ status: "fallido", attempts: 1, error: expect.stringContaining("reemplazado") });
  expect(q.get(v2.clip)!.status).toBe("listo");
  expect(espia.clips()).toHaveLength(1);
});

it("la referencia busca el nombre como palabra completa", () => {
  const e = (numero: number, queSeVe: string): EscenaVisual => ({ numero, objetivo: "problema", queSeVe, segundos: 3 });
  expect(escenaDeReferencia([e(1, "Una consola encendida"), e(2, "La crema Sol, sobre la mesa")], "Sol")?.numero).toBe(2);
});

const ANA = { label: "Ana", descripcion: "Mujer de treinta años, pelo negro, blusa amarilla", keys: [] };
const LUIS = { label: "Luis", descripcion: "Hombre de cincuenta años, barba gris, camisa azul", keys: [] };
const conElenco = (...quienes: string[][]): EscenaVisual[] => escenas.map((e, i) => ({ ...e, nombraProducto: true, personas: quienes[i] ?? [] }));
const personasDe = (p: PedidoMotor | undefined) => (p?.inputs ?? []).filter((e) => e.role === "person");

it("una persona sin fotos sale igual en todas: copia la primera escena donde aparece", async () => {
  const { ctx, q, servicio, espia, start } = await montar();
  start();
  const { imagenes } = servicio.encolar(pedido({ personas: [ANA, LUIS], escenas: conElenco(["Ana"], ["Ana", "Luis"], [], ["Luis", "Ana"]) }));
  expect((await q.idle("g")).every((t) => t.status === "listo")).toBe(true);
  const clave = (i: number) => claveImagen(ctx, imagenes[i]!);
  const imagen = (n: number) => espia.de(n, "image")[0]!;
  expect(personasDe(imagen(1))).toEqual([]);
  expect(imagen(1).prompt).toContain(ANA.descripcion);
  // A Luis lo fija la 2, que a su vez copia a Ana de la 1.
  expect(personasDe(imagen(2))).toEqual([{ role: "person", key: clave(0), label: "Ana" }]);
  expect(imagen(2).prompt).toContain("La imagen adjunta de Ana es otra escena");
  expect(personasDe(imagen(3))).toEqual([]);
  expect(imagen(3).prompt).not.toContain(ANA.descripcion);
  expect(new Set(personasDe(imagen(4)).map((e) => `${e.label} ${e.key}`))).toEqual(new Set([`Ana ${clave(0)}`, `Luis ${clave(1)}`]));
  // El clip ya parte de su imagen: ni fotos ni ficha de más.
  for (const c of espia.clips()) expect([personasDe(c), c.prompt.includes("PERSONAS:")]).toEqual([[], false]);
});

it("dos personas que aparecen juntas comparten la imagen, y se envía una sola vez", async () => {
  const { ctx, q, servicio, espia, start } = await montar();
  start();
  const { imagenes } = servicio.encolar(pedido({ personas: [ANA, LUIS], escenas: conElenco(["Ana", "Luis"], ["Ana", "Luis"]) }));
  await q.idle("g");
  expect(personasDe(espia.de(2, "image")[0])).toEqual([{ role: "person", key: claveImagen(ctx, imagenes[0]!), label: "Ana y Luis" }]);
});

it("sin fotos de nada, el producto y las personas se copian sin esperarse en círculo", async () => {
  const { ctx, q, servicio, espia, start } = await montar();
  start();
  const todas = conElenco(...escenas.map(() => ["Ana"]));
  const { imagenes } = servicio.encolar(pedido({ producto: sinFotos, personas: [ANA], escenas: todas }));
  expect((await q.idle("g")).every((t) => t.status === "listo")).toBe(true);
  const guia = todas.indexOf(escenaDeReferencia(todas, "Licuamás")!);
  expect(guia).toBeGreaterThan(0);
  expect(personasDe(espia.de(guia + 1, "image")[0])).toEqual([{ role: "person", key: claveImagen(ctx, imagenes[0]!), label: "Ana" }]);
  const ultima = espia.de(escenas.length, "image")[0]!;
  expect(ultima.inputs).toContainEqual({ role: "product", key: claveImagen(ctx, imagenes[guia]!) });

  // Al cambiar la primera para que muestre el producto, copia a la guía y a la persona que ya era.
  const antes = claveImagen(ctx, imagenes[0]!);
  servicio.cambiar({ groupId: "g", numero: 1, escena: { queSeVe: "Ana levanta el Licuamás en la terraza" } });
  await q.idle("g");
  const nueva = espia.imagenes().at(-1)!;
  expect(nueva.inputs).toEqual([{ role: "product", key: claveImagen(ctx, imagenes[guia]!) }, { role: "person", key: antes, label: "Ana" }]);
  // Y al rehacer otra, sigue copiando la primera, no a sí misma.
  servicio.repetir({ groupId: "g", numero: guia + 1, que: "imagen" });
  await q.idle("g");
  expect(personasDe(espia.imagenes().at(-1))).toEqual([{ role: "person", key: antes, label: "Ana" }]);
});

it("con muchas fotos, la imagen lleva a las personas completas y solo las fotos que caben", () => {
  const fotos = Array.from({ length: 10 }, (_, i) => `f${i}.png`), persona = (label: string, n: number) =>
    ({ label, descripcion: "Mujer de 30", keys: Array.from({ length: n }, (_, i) => `${label}${i}.png`) });
  const roles = (personas: ReturnType<typeof persona>[]) => {
    const { inputs } = pedidoImagen({ aspecto: "9:16", escena: escenas[0]!, estiloVisual: "x", producto: { ...sinFotos, fotos }, personas } as never, fotos, []);
    return [inputs!.filter((e) => e.role === "product").map((e) => e.key), inputs!.filter((e) => e.role === "person").length];
  };
  expect(roles([])).toEqual([fotos, 0]);
  expect(roles([persona("A", 3), persona("B", 3)])).toEqual([fotos.slice(0, 4), 6]);
});
