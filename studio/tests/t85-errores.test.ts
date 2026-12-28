// Lo que falló en los videos de bajo costo: subtítulos sobre la marca y letreros inventados.
import { afterEach, describe, expect, it } from "vitest";
import { registrarRespuestaMock } from "../src/server/engines/mock/respuestas.ts";
// Antes que las respuestas de estas pruebas: la última registrada gana.
import "../src/server/review/mock.ts";
import { elegirFranja, type Zona } from "../src/server/montage/franja.ts";
import type { EntradaMontaje } from "../src/server/montage/montar.ts";
import { ESTILOS } from "../src/server/montage/styles/index.ts";
import { TAREA_REVISION } from "../src/server/review/imagen.ts";
import type { ResultadoClipEscena } from "../src/server/scenes/tipos.ts";
import { TIPO_TOMA } from "../src/server/v2/production/trabajos.ts";
import type { PedidoMotor } from "../src/shared/engine.ts";
import { appDePrueba } from "./helpers.ts";

const quitar: (() => void)[] = [];
afterEach(() => { for (const q of quitar.splice(0)) q(); });

const zona = (que: Zona["que"], desde: number, hasta: number): Zona => ({ que, desde, hasta });
/** Medido en los cuadros de las escenas 2 y 3 del video de TORTILÍN. */
const TORTILIN = [
  [zona("marca", 0.59, 0.63), zona("producto", 0.47, 0.87), zona("cara", 0.29, 0.42)],
  [zona("marca", 0.565, 0.61), zona("producto", 0.44, 0.88), zona("cara", 0.27, 0.4)],
];
const HABITUAL = ESTILOS.clasico!.subtitulos.franja;

describe("altura de los subtítulos", () => {
  it("se quedan donde siempre si no se sabe nada, si no tapan nada o si moverlos no mejora", () => {
    expect(elegirFranja(HABITUAL)).toBe(HABITUAL);
    expect(elegirFranja(HABITUAL, [zona("cara", 0.2, 0.45)])).toBe(HABITUAL);
    expect(elegirFranja(HABITUAL, [zona("producto", 0, 1)])).toBe(HABITUAL);
  });
  it.each(TORTILIN.map((zonas) => [zonas]))("no tapan la marca ni la cara del video de TORTILÍN", (zonas) => {
    const { desde, hasta } = elegirFranja(HABITUAL, zonas), aire = (hasta - desde) * 0.22;
    expect(desde).not.toBe(HABITUAL.desde);
    for (const z of zonas.filter((x) => x.que !== "producto")) expect(z.hasta <= desde + aire || z.desde >= hasta - aire, z.que).toBe(true);
  });
  it("si lo libre es la cara, tapan lo que menos molesta", () => {
    expect(elegirFranja(HABITUAL, [zona("producto", 0.5, 0.95), zona("cara", 0.14, 0.5)])).toBe(HABITUAL);
  });
  it.each(Object.entries(ESTILOS))("%s: nunca salen de la zona segura ni cambian de tamaño", (_, { subtitulos: { franja } }) => {
    for (const desde of [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]) {
      const f = elegirFranja(franja, [zona("marca", desde, desde + 0.1), zona("cara", desde + 0.1, desde + 0.3)]);
      expect(f.hasta - f.desde).toBeCloseTo(franja.hasta - franja.desde);
      expect([f.desde >= 0.14, f.hasta <= 0.7901]).toEqual([true, true]);
    }
  });
});

const brief = { marca: "Licuamás", queVende: "Licuadora portátil", publico: "Oficinistas", dolor: "Sin desayuno", oferta: "Envío gratis" };

it("lo que ve la revisión de la imagen llega al montaje sin pedidos de más, y se descarta lo que no tiene sentido", async () => {
  let zonas: unknown = [{ que: "marca", desde: 600, hasta: 650 }, { que: "cara", desde: 700, hasta: 300 }, { que: "producto", desde: 500, hasta: 1400 }];
  quitar.push(registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_REVISION), () => ({ problemas: [], motivo: "", puntaje: 9, zonas })));
  const s = await appDePrueba({ ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320" });
  const entradas: EntradaMontaje[] = [], pedidos: PedidoMotor[] = [], { montar } = s.ctx.services.montaje, correr = s.ctx.engines.run.bind(s.ctx.engines);
  s.ctx.services.montaje.montar = (e, o) => { entradas.push(e); return montar(e, o); };
  s.ctx.engines.run = (p, o) => { pedidos.push(p); return correr(p, o); };
  s.start();
  const crear = async () => {
    const { videos: [v] } = await (await s.json("/api/videos", { brief, carrito: [{ tematica: "mecanismo-3d", clips: 3 }] })).json() as { videos: { id: string }[] };
    await s.ctx.queue.idle(v!.id);
    return entradas.at(-1)!.escenas.map((e) => e.zonas);
  };
  expect(await crear()).toEqual(Array(3).fill([zona("marca", 0.6, 0.65)]));
  const revisiones = () => pedidos.filter((p) => p.prompt.startsWith(TAREA_REVISION)).length;
  expect(revisiones()).toBe(3);
  // Una respuesta sin zonas útiles no gasta otra revisión.
  zonas = "arriba";
  expect(await crear()).toEqual([undefined, undefined, undefined]);
  expect(revisiones()).toBe(6);
  const { prompt } = pedidos.find((p) => p.kind === "image")!;
  expect(prompt).toContain("Los letreros, carteles y fachadas del fondo van lisos o desenfocados");
  expect(pedidos.find((p) => p.kind === "video")!.prompt).toContain("Los letreros del fondo siguen lisos o desenfocados");
  expect(pedidos.find((p) => p.prompt.startsWith(TAREA_REVISION))!.prompt).toContain("rótulos lejanos del fondo que no se leen");
});

it("una toma de un solo clip conserva las zonas; con la pantalla partida ya no valen", async () => {
  const s = await appDePrueba({ ENGINE_POLL_MS: "5", VIDEO_SALIDA: "180x320" });
  const { key } = await s.ctx.engines.run({ kind: "video", prompt: "x", aspect: "9:16", seconds: 3, audio: true });
  const zonas = TORTILIN[0]!;
  s.ctx.queue.register("prueba.clip", async (): Promise<ResultadoClipEscena> => ({ key: key!, seconds: 3, keyImagen: "i.png", avisos: [], zonas }));
  s.start();
  const encolar = (type: string, k: string, payload: object, dependsOn: string[] = []) => s.ctx.queue.enqueue({ type, groupId: "g", key: k, payload, dependsOn }).id;
  const clip = encolar("prueba.clip", "c", {});
  const una = encolar(TIPO_TOMA, "t1", { cuadros: [clip], segundos: 1 }, [clip]), dos = encolar(TIPO_TOMA, "t2", { cuadros: [clip, clip], segundos: 1 }, [clip]);
  await s.ctx.queue.idle("g");
  expect([una, dos].map((id) => (s.ctx.queue.get(id)!.result as { zonas?: Zona[] }).zonas)).toEqual([zonas, undefined]);
});
