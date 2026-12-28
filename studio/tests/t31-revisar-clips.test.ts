import { afterEach, expect, it } from "vitest";
import { registrarRespuestaMock } from "../src/server/engines/mock/respuestas.ts";
// Antes que las respuestas de estas pruebas: la última registrada gana.
import "../src/server/review/mock.ts";
import { TAREA_CLIP, revisaPiezas } from "../src/server/review/clip.ts";
import type { VistaVideo } from "../src/server/v1/tipos.ts";
import type { Motor, PedidoMotor } from "../src/shared/engine.ts";
import { appDePrueba } from "./helpers.ts";

const DEFECTO = { grave: true, donde: "", momentos: [2, 3], certeza: 95 };
const quitar: (() => void)[] = [];
afterEach(() => { for (const q of quitar.splice(0)) q(); });

async function abrir() {
  const pedidos: PedidoMotor[] = [];
  const s = await appDePrueba({ ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320", MOTOR: "espia", REVISAR_CLIPS: "" });
  const mock = s.ctx.engines.resolve("text", "mock");
  s.ctx.engines.register({ ...mock, id: "espia", nombre: "Espía", async start(p, signal) { pedidos.push(p); return mock.start(p, signal); } } satisfies Motor);
  s.start();
  const brief = { marca: "Licuamás", queVende: "Licuadora portátil", publico: "Oficinistas", dolor: "Sin desayuno", oferta: "Envío gratis" };
  const carrito = [{ tematica: "mecanismo-3d", clips: 3 }];
  const costo = await (await s.json("/api/costos/videos", { brief, carrito })).json() as any;
  const { videos: [v] } = await (await s.json("/api/videos", { brief, carrito })).json() as { videos: { id: string }[] };
  const terminar = async () => { await s.ctx.queue.idle(v!.id); return await (await s.app.request(`/api/videos/${v!.id}`)).json() as VistaVideo; };
  return { ...s, id: v!.id, pedidos, costo, terminar, revisiones: () => pedidos.filter((p) => p.prompt.startsWith(TAREA_CLIP)) };
}

it("un clip que se deformó se avisa, no se rehace solo, y al rehacerlo el motor sabe qué salió mal", async () => {
  // El simulador puede consultar la respuesta más de una vez por pedido: se decide por la escena.
  let mala: string | undefined, arreglado = false;
  quitar.push(registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_CLIP) && p.prompt.includes("Licuamás"), ({ prompt }) =>
    ({ problemas: (mala ??= prompt) === prompt && !arreglado ? [
      { ...DEFECTO, detalle: "Al hombre le salen heridas en la cara.", donde: "al centro" }, { ...DEFECTO, detalle: "Fondo algo borroso", grave: false },
      // El aviso falso del video de TORTILÍN: dudoso, o visto en un solo momento.
      { ...DEFECTO, detalle: "Dedos fusionados", certeza: 60 }, { ...DEFECTO, detalle: "Mano borrosa", momentos: [2, 2, 9] },
    ] : [] })));
  const s = await abrir(), v = await s.terminar();
  expect([v.estado, s.revisiones().length, s.pedidos.filter((p) => p.kind === "video").length]).toEqual(["completado", 3, 3]);
  expect(s.revisiones()[0]!.inputs!.map((e) => e.role)).toEqual(["first_frame", "media", "media", "media"]);
  // Los cuadros eran solo para mirar.
  for (const { key } of s.revisiones()[0]!.inputs!.slice(1)) expect(await s.ctx.storage.head(key)).toBeNull();
  const aviso = v.avisos.filter((a) => a.includes("mira el clip"));
  expect(aviso).toEqual([expect.stringMatching(/^Escena \d: mira el clip antes de publicar: Al hombre le salen heridas en la cara \(al centro\)\. Puedes/)]);

  const numero = Number(/\d/.exec(aviso[0]!)![0]), ruta = `/api/videos/${s.id}/escenas/${numero}/rehacer`;
  arreglado = true;
  const antes = s.pedidos.length, e = await (await s.json(`${ruta}?estimar=1`, { que: "clip" })).json() as { minimo: number; maximo: number };
  await s.json(ruta, { que: "clip" });
  expect((await s.terminar()).avisos.filter((a) => a.includes("mira el clip"))).toEqual([]);
  expect([e.minimo, e.maximo]).toEqual([s.pedidos.length - antes, 2]);
  expect(s.pedidos.slice(antes).find((p) => p.kind === "video")!.prompt).toContain("CORRIGE lo que falló antes:\n- Al hombre le salen heridas en la cara");
});

it("si la revisión falla, el clip se entrega igual; y lo previsto cubre lo pedido", async () => {
  quitar.push(registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_CLIP), () => ({ nada: true })));
  const s = await abrir(), v = await s.terminar();
  expect(v.estado).toBe("completado");
  expect(v.avisos.filter((a) => a.includes("clip antes"))).toEqual([]);
  // Cada respuesta mala se pide una vez más: es una entrega que falla, y esas no se cuentan.
  const pedidos = s.pedidos.length - s.revisiones().length / 2, { minimo, maximo } = s.costo.motores?.[0]?.pedidos ?? s.costo.costo.motores[0].pedidos;
  expect([minimo <= pedidos, pedidos <= maximo]).toEqual([true, true]);
});

it("con Grok Bot no se gasta cuota en revisar piezas", async () => {
  const s = await appDePrueba({ REVISAR_CLIPS: "" });
  expect([revisaPiezas(s.ctx, "grokbot"), revisaPiezas(s.ctx, "mock")]).toEqual([false, true]);
});
