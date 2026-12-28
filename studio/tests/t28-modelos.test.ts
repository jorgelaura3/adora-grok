import { describe, expect, it } from "vitest";
import { CATALOGO, USOS } from "../src/server/engines/modelos/catalogo.ts";
import type { TablaModelos } from "../src/server/engines/modelos/module.ts";
import { crearMotorModelos, crearTabla } from "../src/server/engines/modelos/motor.ts";
import { crearMotores } from "../src/server/engines/registry.ts";
import type { Motor, PedidoMotor, TipoMotor } from "../src/shared/engine.ts";
import { PEDIDOS } from "./engine-contract.ts";
import { muestraProducto, pedidoClip, pedidoImagen } from "../src/server/scenes/pedidos.ts";
import type { CargaImagen } from "../src/server/scenes/tipos.ts";
import { appDePrueba } from "./helpers.ts";

const TIPOS: TipoMotor[] = ["text", "image", "video", "voice", "music"];
const CLAVES = { MOTOR: "modelos", RUNWARE_API_KEY: "x" };
const leer = async (r: Response | Promise<Response>) => (await (await r).json()) as TablaModelos;
const mudo: PedidoMotor = { ...PEDIDOS.video, audio: false };

async function montar() {
  const s = await appDePrueba();
  const pedidos: [string, PedidoMotor][] = [], consultas: [string, string, string | undefined][] = [];
  const falso = (id: string, falta: string | null = null): Motor => ({
    id, nombre: id.toUpperCase(), kinds: TIPOS, falta: () => falta, costo: () => (id === "runware" ? 1 : 2), ...(id === "grokbot" && { segundosAudio: 15, segundosVoz: 35 }),
    async start(p) { pedidos.push([id, p]); return { externalId: `${id}#a|b` }; },
    async poll(x, p) { consultas.push([id, x, p.model]); return { status: "done", result: { key: `${id}.png` } }; },
  });
  const motores = crearMotores({ env: { MOTOR: "modelos", ENGINE_POLL_MS: "5" } });
  const tabla = crearTabla(s.ctx.db);
  for (const id of ["runware", "replicate", "grokbot"]) motores.register(falso(id));
  motores.register(falso("fal", "falta configurar FAL_KEY"));
  motores.register(crearMotorModelos(tabla, () => motores.list()));
  return { motores, tabla, pedidos, consultas };
}

describe("tabla", () => {
  it("todo empieza en Runware y cada proveedor conoce el modelo con ese nombre", async () => {
    const s = await appDePrueba({ ...CLAVES, FAL_KEY: "x", REPLICATE_API_TOKEN: "x" });
    const t = await leer(s.app.request("/api/modelos"));
    for (const u of t.usos) expect(t.modelos.find((m) => m.id === u.modelo)!.proveedor, u.id).toBe("runware");
    for (const m of t.modelos) {
      if (m.id !== "grok") expect(m.proveedor, m.id).toBe("runware");
      // Un nombre mal escrito dejaría el precio sin calcular.
      for (const p of m.proveedores) expect(p.precio, `${m.id} en ${p.id}`).not.toBeNull();
    }
    for (const u of t.usos) expect(CATALOGO.find((m) => m.id === u.modelo)!.usos).toContain(u.id);
    expect(t.usos.map((u) => u.id)).toEqual(Object.keys(USOS));
  });

  it("guarda lo elegido y rechaza lo que no existe", async () => {
    const s = await appDePrueba(CLAVES);
    const proveedor = (b: object) => s.json("/api/modelos/proveedor", b, "PUT"), uso = (b: object) => s.json("/api/modelos/uso", b, "PUT");
    const t = await leer(proveedor({ modelo: "nano-banana-2", proveedor: "replicate" }));
    expect(t.modelos.find((m) => m.id === "nano-banana-2")).toMatchObject({ proveedor: "replicate" });
    expect((await leer(uso({ uso: "video", modelo: "h3-lite" }))).usos.find((u) => u.id === "video")!.modelo).toBe("h3-lite");
    expect((await proveedor({ modelo: "otro", proveedor: "fal" })).status).toBe(404);
    expect((await proveedor({ modelo: "h3-lite", proveedor: "fal" })).status).toBe(400);
    expect((await proveedor({ modelo: "h3-lite", proveedor: "toString" })).status).toBe(400);
    expect((await uso({ uso: "video-voz", modelo: "h3-lite" })).status).toBe(400);
    expect((await uso({ uso: "otro", modelo: "h3-lite" })).status).toBe(400);
    expect(() => s.engines.resolve("image", "modelos")).toThrow(/Replicate.*REPLICATE_API_TOKEN/);
    expect(() => s.engines.resolve("text", "modelos")).not.toThrow();
  });

  it("sin clave dice cuál falta", async () => {
    const s = await appDePrueba({ MOTOR: "modelos" });
    expect(() => s.engines.resolve("text")).toThrow(/RUNWARE_API_KEY/);
  });
});

describe("reparto", () => {
  it("manda cada pedido al proveedor elegido, con el nombre que ese proveedor usa", async () => {
    const { motores, tabla, pedidos } = await montar();
    await motores.run(PEDIDOS.image);
    await motores.run(mudo);
    await motores.run(PEDIDOS.video);
    tabla.fijarProveedor("nano-banana-2", "replicate");
    await motores.run(PEDIDOS.image);
    tabla.fijarUso("image", "grok");
    await motores.run(PEDIDOS.image);
    expect(pedidos.map(([id, p]) => [id, p.model])).toEqual([
      ["runware", "nano-banana-2"], ["runware", "seedance-1-pro-fast"], ["runware", "pixverse-v7"], ["replicate", "google/nano-banana-2"], ["grokbot", undefined],
    ]);
  });

  it("un pedido en marcha termina donde empezó aunque la tabla cambie", async () => {
    const { motores, tabla, pedidos, consultas } = await montar();
    let id = "";
    await motores.run(PEDIDOS.image, { onStart: (x) => { id = x; } });
    tabla.fijarProveedor("nano-banana-2", "replicate");
    expect((await motores.run(PEDIDOS.image, { resumeId: id })).key).toBe("runware.png");
    expect(pedidos).toHaveLength(1);
    expect(consultas[1]).toEqual(["runware", "runware#a|b", "nano-banana-2"]);
  });

  it("aplica el tope de audio solo si canta o narra quien lo tiene", async () => {
    const { motores, tabla } = await montar();
    expect(motores.resolve("music").segundosAudio).toBeUndefined();
    tabla.fijarUso("music", "grok");
    expect(motores.resolve("music")).toMatchObject({ id: "modelos", nombre: "GROKBOT", segundosAudio: 15 });
    expect(motores.resolve("voice").segundosAudio).toBeUndefined();
    tabla.fijarUso("voice", "grok");
    expect(motores.resolve("voice")).toMatchObject({ nombre: "GROKBOT", segundosAudio: 35 });
  });

  it("lo guardado que ya no existe no rompe nada", async () => {
    const { motores, tabla, pedidos } = await montar();
    tabla.fijarProveedor("nano-banana-2", "cerrado");
    tabla.fijarUso("image", "retirado");
    await motores.run(PEDIDOS.image);
    expect(pedidos[0]![0]).toBe("runware");
  });
});

it("el costo se muestra a nombre de quien cobra", async () => {
  const s = await appDePrueba({ ...CLAVES, REPLICATE_API_TOKEN: "x" });
  await s.json("/api/modelos/proveedor", { modelo: "nano-banana-2", proveedor: "replicate" }, "PUT");
  const { motores } = s.ctx.services.costos.calcular([
    { pedido: PEDIDOS.image, minimo: 2, maximo: 3 }, { pedido: mudo, minimo: 1, maximo: 1 },
  ]);
  expect(motores.map((m) => [m.motor, m.pedidos.maximo]).sort()).toEqual([["replicate", 3], ["runware", 1]]);
  for (const m of motores) expect(m.usd!.maximo).toBeGreaterThan(0);
});

it("cada temática se puede presupuestar con los modelos reales, y sin eso no se crea", async () => {
  const s = await appDePrueba(CLAVES);
  const { tematicas } = (await (await s.app.request("/api/catalog")).json()) as { tematicas: { id: string; grupo: string }[] };
  const ids = tematicas.filter((t) => t.grupo !== "referencia").map((t) => t.id);
  expect(ids.length).toBeGreaterThan(5);
  for (const tematica of ids) {
    const r = await s.json("/api/costos/videos", { brief: { marca: "Licuo", queVende: "Licuadora portátil", publico: "Familias", dolor: "Poco tiempo", oferta: "Bs 99" }, carrito: [{ tematica, clips: 4 }] });
    expect(r.status, `${tematica}: ${await r.clone().text()}`).toBe(200);
  }
});

it("en un video rápido, las fotos del producto solo van a las escenas que lo nombran", () => {
  const carga = (queSeVe: string, nombraProducto?: boolean) => ({
    escena: { numero: 1, queSeVe, objetivo: "problema", nombraProducto }, producto: { nombre: "SÚMAQ", descripcion: "Termo", fotos: ["a.png"] }, personas: [], aspecto: "9:16", estiloVisual: "",
  }) as unknown as CargaImagen;
  expect(muestraProducto(carga("Un muñeco con frío", true))).toBe(false);
  expect(muestraProducto(carga("El termo Sumaq sobre la mesa", true))).toBe(true);
  expect(muestraProducto(carga("Viste las prendas de las fotos"))).toBe(true);
  expect(pedidoImagen(carga("Un muñeco con frío", true), [], []).prompt).not.toContain("Termo");
});

it("la imagen y el clip aclaran que la marca es solo un nombre: «ZUMBI» convirtió a una persona en zombi", () => {
  const c = {
    aspecto: "9:16", personas: [], estiloVisual: "Realista", producto: { nombre: "ZUMBI", descripcion: "Licuadora rosa", fotos: [] },
    escena: { numero: 5, objetivo: "oferta", queSeVe: "Un joven sostiene la ZUMBI", nombraProducto: true },
  } as never;
  for (const { prompt } of [pedidoImagen(c, [], []), pedidoClip(c, "i.png", [], 3)]) expect(prompt).toContain("«ZUMBI» es solo el nombre de la marca");
  expect(pedidoClip(c, "i.png", [], 3).prompt).toContain("terminan con la misma cara");
});

it("con dos personas descritas y una corrección, los pedidos caben en el modelo que menos texto admite", async () => {
  const s = await appDePrueba(CLAVES);
  const { tematicas } = (await (await s.app.request("/api/catalog")).json()) as { tematicas: { estiloVisual?: string }[] };
  const estiloVisual = tematicas.map((t) => t.estiloVisual ?? "").sort((a, b) => b.length - a.length)[0]!;
  const descripcion = "Mujer de treinta y cinco años, piel morena clara, pelo castaño oscuro recogido en una coleta, chaqueta de mezclilla azul, playera blanca y pantalón negro.";
  const carga = {
    aspecto: "9:16", estiloVisual,
    producto: { nombre: "TORTILÍN", descripcion: "Tortilladora eléctrica que aplasta y cuece la tortilla en un minuto, con platos antiadherentes, tapa verde menta y asa crema. Se conecta a la corriente y avisa con una luz.", fotos: ["a.png"] },
    personas: ["Entrevistadora", "Entrevistado"].map((label) => ({ label, descripcion, keys: ["b.png"], imagenJobId: "1" })),
    escena: { numero: 4, objetivo: "producto", nombraProducto: true, queSeVe: "Plano medio de la entrevistada de treinta y cinco años con coleta y chaqueta de mezclilla, mostrando con orgullo la tortilladora eléctrica TORTILÍN, un aparato redondo de color verde menta con dos platos negros antiadherentes y un asa de color crema en el frente." },
  } as never;
  const correccion = ["El producto tiene otra asa y la marca es ilegible (el asa es negra y debería ser crema; la marca dice «TORTLIN»)"];
  // Seedream 4.5 y Seedance 1 Pro Fast: 3.000 caracteres, y el motor añade la lista de imágenes.
  expect(pedidoImagen(carga, ["a.png"], correccion).prompt.length).toBeLessThan(2800);
  expect(pedidoClip(carga, "i.png", ["a.png"], 5).prompt.length).toBeLessThan(2800);
});
