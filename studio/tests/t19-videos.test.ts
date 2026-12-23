import { describe, expect, it } from "vitest";
import type { Estimacion, VistaVideo } from "../src/server/v1/tipos.ts";
import type { Motor, PedidoMotor, TipoMotor } from "../src/shared/engine.ts";
import { TAREA_REVISION } from "../src/server/review/imagen.ts";
import { appDePrueba } from "./helpers.ts";

const brief = {
  marca: "Licuamás", queVende: "Licuadora portátil", publico: "Personas apuradas", dolor: "Salen sin desayunar", oferta: "Envío gratis", pais: "PE", prohibido: "milagro",
};

/** Un video terminado, con un motor que cuenta lo que se le pide. */
async function conVideo(tematica = "mecanismo-3d") {
  const espia = { pedidos: [] as PedidoMotor[], fallar: (_: PedidoMotor): boolean => false, retener: false };
  const app = await appDePrueba({ ENGINE_POLL_MS: "10", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320", MOTOR: "espia" });
  const mock = app.ctx.engines.resolve("text", "mock");
  app.ctx.engines.register({
    ...mock, id: "espia", nombre: "Espía",
    async start(p, signal) {
      espia.pedidos.push(p);
      return espia.fallar(p) ? { externalId: "roto" } : mock.start(p, signal);
    },
    poll: async (id, p) => (id === "roto" ? { status: "failed", error: "fallo de prueba", retryable: false } : espia.retener ? { status: "running" } : mock.poll(id, p)),
  } satisfies Motor);
  // Lo que recibe el montaje dice qué piezas y qué textos lleva el video.
  const montajes: { texto: string; clipKey: string; vozKey?: string }[][] = [];
  const { montar } = app.ctx.services.montaje;
  app.ctx.services.montaje = { montar: (e, o) => { montajes.push(e.escenas); return montar(e, o); } };
  app.start();
  const r = await app.json("/api/videos", { brief, carrito: [{ tematica, clips: 3 }] });
  const { videos: [{ id }] } = (await r.json()) as any;
  const pedir = async (ruta: string, body: unknown, method = "POST") => {
    const x = await app.json(`/api/videos/${id}${ruta}`, body, method);
    return { status: x.status, body: (await x.json()) as VistaVideo & { error: string } };
  };
  const ver = async () => (await (await app.app.request(`/api/videos/${id}`)).json()) as VistaVideo;
  const terminar = async () => { await app.ctx.queue.idle(id); return ver(); };
  const cambiar = (n: number, cambio: object) => pedir(`/escenas/${n}`, cambio, "PATCH");
  /** Tipos de lo pedido al motor desde la última vez. */
  // Las revisiones de imagen también son pedidos de texto; no cuentan como guiones.
  const gastado = (): TipoMotor[] => espia.pedidos.splice(0)
    .filter((p) => !(p.kind === "text" && p.prompt.startsWith(TAREA_REVISION))).map((p) => p.kind).sort();
  const antes = await terminar();
  expect(antes.estado).toBe("completado");
  gastado();
  return { app, espia, id, montajes, pedir, ver, terminar, cambiar, gastado, antes };
}
const iguales = (a: VistaVideo, b: VistaVideo, k: "imagenKey" | "clipKey") => a.escenas.map((e, i) => e[k] === b.escenas[i]![k]);

const LARGO = "Prepara tu batido en la oficina, lava el vaso en segundos y sigue con tu día sin perder tiempo en la cocina ni ensuciar nada";

describe("cambiar el guion de una escena", () => {
  it("texto nuevo más largo: graba solo esa voz y anima solo ese clip, y el video anterior sigue hasta entonces", async () => {
    const { espia, montajes, terminar, cambiar, gastado, antes } = await conVideo();
    espia.retener = true;
    const { status, body } = await cambiar(2, { voz: `  ${LARGO}  ` });
    expect(status).toBe(200);
    expect(body).toMatchObject({ estado: "produciendo", etapa: "voz", videoKey: antes.videoKey });
    expect(body.guion!.escenas[1]!.voz).toBe(LARGO);
    // Con el cambio en marcha, el mismo pedido no repite nada y otro distinto espera.
    expect((await cambiar(2, { voz: LARGO })).status).toBe(200);
    expect(await cambiar(3, { voz: "Otra cosa" })).toMatchObject({ status: 409, body: { error: expect.stringContaining("en marcha") } });
    espia.retener = false;

    const fin = await terminar();
    expect(fin).toMatchObject({ estado: "completado", progreso: 1 });
    expect(fin.error).toBeUndefined();
    expect(fin.videoKey).not.toBe(antes.videoKey);
    expect(espia.pedidos.find((p) => p.kind === "voice")!.prompt).toBe(LARGO);
    expect(gastado()).toEqual(["video", "voice"]);
    expect(iguales(fin, antes, "imagenKey")).toEqual([true, true, true]);
    expect(iguales(fin, antes, "clipKey")).toEqual([true, false, true]);
    const [viejo, nuevo] = montajes;
    expect(nuevo!.map((e) => e.texto)).toEqual([viejo![0]!.texto, LARGO, viejo![2]!.texto]);
    expect(nuevo!.map((e, i) => e.vozKey === viejo![i]!.vozKey)).toEqual([true, false, true]);
    expect(fin.guion!.cierre.voz).toBe(antes.guion!.cierre.voz);
  });

  it("si la voz nueva dura lo mismo se aprovecha el clip, y rehacerlo después sí genera otro", async () => {
    const { montajes, pedir, terminar, cambiar, gastado, antes } = await conVideo();
    const voz = antes.guion!.escenas[0]!.voz;
    const parecido = voz.split(" ").reverse().join(" ");
    await cambiar(1, { voz: parecido });
    const fin = await terminar();
    expect(gastado()).toEqual(["voice"]);
    expect(iguales(fin, antes, "clipKey")).toEqual([true, true, true]);
    expect(montajes.at(-1)![0]!.texto).toBe(parecido);
    expect(fin.videoKey).not.toBe(antes.videoKey);

    await pedir("/escenas/1/rehacer", { que: "clip" });
    const otro = await terminar();
    expect(gastado()).toEqual(["video"]);
    expect(iguales(otro, antes, "clipKey")).toEqual([false, true, true]);
    expect(montajes.at(-1)![0]!.texto).toBe(parecido);
  });

  it("otra descripción rehace imagen y clip, sin tocar la voz; sin cambios no hace nada", async () => {
    const { espia, terminar, cambiar, gastado, antes } = await conVideo();
    const { voz, queSeVe } = antes.guion!.escenas[1]!;
    expect((await cambiar(2, { voz, queSeVe })).body).toMatchObject({ estado: "completado", videoKey: antes.videoKey });
    await cambiar(2, { queSeVe: "Una mano sirve jugo de fresa" });
    const fin = await terminar();
    expect(espia.pedidos.every((p) => p.prompt.includes("jugo de fresa"))).toBe(true);
    expect(gastado()).toEqual(["image", "video"]);
    expect(iguales(fin, antes, "imagenKey")).toEqual([true, false, true]);
    expect(fin.guion!.escenas[1]).toMatchObject({ voz, queSeVe: "Una mano sirve jugo de fresa" });

    // Volver atrás usa lo que ya estaba hecho.
    await cambiar(2, { queSeVe });
    expect((await terminar()).escenas).toEqual(antes.escenas);
    expect(gastado()).toEqual([]);
  });

  it("una persona que habla: su texto va en el clip, sin grabar voz aparte", async () => {
    const { espia, terminar, cambiar, gastado } = await conVideo("entrevista-callejera");
    await cambiar(1, { voz: "¿Y tú qué desayunas?" });
    const fin = await terminar();
    expect(espia.pedidos[0]).toMatchObject({ kind: "video", speech: { text: "¿Y tú qué desayunas?" } });
    expect(gastado()).toEqual(["video"]);
    expect(fin.estado).toBe("completado");
  });

  it("los avisos de esa escena se calculan otra vez", async () => {
    const { terminar, cambiar } = await conVideo();
    await cambiar(2, { voz: "Es un milagro" });
    const milagro = expect.stringMatching(/^Escena 2: .*milagro/);
    expect((await terminar()).avisos).toContainEqual(milagro);
    await cambiar(2, { voz: "Es muy práctico" });
    expect((await terminar()).avisos).not.toContainEqual(milagro);
  });

  it("si no sale, el video anterior sigue; cambiar otra escena vuelve a intentarlo y el video dice lo mismo que el guion", async () => {
    const { espia, montajes, terminar, cambiar, pedir, gastado, antes } = await conVideo();
    espia.fallar = (p) => p.kind === "voice";
    await cambiar(2, { voz: LARGO });
    const roto = await terminar();
    expect(roto).toMatchObject({ estado: "completado", videoKey: antes.videoKey, escenas: antes.escenas });
    expect(roto.error).toMatch(/video anterior sigue disponible.*voz.*fallo de prueba/);
    expect(roto.guion!.escenas[1]!.voz).toBe(LARGO);
    gastado();

    espia.fallar = () => false;
    await pedir("/escenas/3/rehacer", { que: "clip" });
    const fin = await terminar();
    expect(fin.error).toBeUndefined();
    expect(gastado()).toEqual(["video", "video", "voice"]);
    expect(montajes.at(-1)!.map((e) => e.texto)).toEqual(fin.guion!.escenas.map((e) => e.voz));
    expect(iguales(fin, antes, "clipKey")).toEqual([true, false, false]);
  });

  it("cancelado se puede continuar", async () => {
    const { espia, terminar, cambiar, pedir, gastado, antes } = await conVideo();
    espia.retener = true;
    await cambiar(2, { voz: LARGO, queSeVe: "Una mesa azul" });
    expect((await pedir("/cancelar", {})).body).toMatchObject({ estado: "completado", videoKey: antes.videoKey, error: expect.stringContaining("canceló") });
    espia.retener = false;
    await terminar();
    gastado();
    await pedir("/reintentar", {});
    const fin = await terminar();
    expect(fin.error).toBeUndefined();
    expect(fin.videoKey).not.toBe(antes.videoKey);
    expect(gastado()).toEqual(["image", "video", "voice"]);
  });

  it("tras una imagen que no salió, cambiar el texto usa la que ya estaba y luego se puede rehacer todo", async () => {
    const { espia, terminar, cambiar, pedir, gastado, antes } = await conVideo();
    espia.fallar = (p) => p.kind === "image";
    await pedir("/escenas/2/rehacer", { que: "imagen" });
    expect((await terminar()).error).toContain("imagen de la escena 2");
    gastado();
    await cambiar(2, { voz: LARGO });
    const fin = await terminar();
    expect(fin.error).toBeUndefined();
    expect(gastado()).toEqual(["video", "voice"]);
    expect(iguales(fin, antes, "imagenKey")).toEqual([true, true, true]);

    espia.fallar = () => false;
    await pedir("/escenas/2/rehacer", { que: "clip" });
    await terminar();
    expect(gastado()).toEqual(["video"]);
    await pedir("/escenas/2/rehacer", { que: "imagen" });
    const ultimo = await terminar();
    expect(gastado()).toEqual(["image", "video"]);
    expect(iguales(ultimo, antes, "imagenKey")).toEqual([true, false, true]);
  });

  it("explica lo que no se puede cambiar, y borrar quita también las voces sueltas", async () => {
    const { app, id, terminar, cambiar, pedir } = await conVideo();
    expect((await cambiar(9, { voz: "Hola" })).status).toBe(404);
    expect((await cambiar(1, { voz: "  " })).status).toBe(400);
    expect((await cambiar(1, { voz: "..." })).body.error).toBe("Escribe lo que se dice en la escena.");
    await cambiar(1, { voz: "Hola a todos" });
    await terminar();
    const voz = app.ctx.queue.group(id).find((t) => t.type === "voz.escena")!.result as { key: string; original: string };
    expect(await app.ctx.storage.head(voz.original)).not.toBeNull();
    await pedir("", {}, "DELETE");
    for (const k of [voz.key, voz.original]) expect(await app.ctx.storage.head(k)).toBeNull();
  });

  it("los avisos son los del video que se ve, también si el cambio no sale", async () => {
    const { espia, terminar, cambiar, pedir } = await conVideo();
    const milagro = expect.stringContaining("«milagro»");
    await cambiar(2, { voz: "Es un milagro" });
    expect((await terminar()).avisos).toContainEqual(milagro);
    espia.fallar = (p) => p.kind === "voice";
    expect((await cambiar(2, { voz: "Es muy práctico de usar" })).body.avisos).toContainEqual(milagro);
    expect((await terminar()).avisos).toContainEqual(milagro);
    espia.fallar = () => false;
    await pedir("/reintentar", {});
    expect((await terminar()).avisos).not.toContainEqual(milagro);
  });

  it("la imagen que se muestra es la del clip que se muestra", async () => {
    const { espia, terminar, cambiar, antes } = await conVideo();
    espia.fallar = (p) => p.kind === "video";
    await cambiar(2, { queSeVe: "Una mesa azul" });
    const fin = await terminar();
    expect(fin.videoKey).toBe(antes.videoKey);
    expect(fin.escenas).toEqual(antes.escenas);
  });

  it("antes de tener un video, pide esperar", async () => {
    const app = await appDePrueba();
    const { videos: [{ id }] } = (await (await app.json("/api/videos", { brief, carrito: [{ tematica: "mecanismo-3d", clips: 3 }] })).json()) as any;
    expect((await app.json(`/api/videos/${id}/escenas/1`, { voz: "Hola" }, "PATCH")).status).toBe(409);
  });
});

describe("estimación", () => {
  type Ctx = Awaited<ReturnType<typeof conVideo>>;
  const rehacer = (que: string) => ({ ruta: (n: number) => `/escenas/${n}/rehacer`, body: { que }, method: "POST" });
  const editar = (body: object) => ({ ruta: (n: number) => `/escenas/${n}`, body, method: "PATCH" });
  /** Estima, comprueba que estimar no hizo nada, lo hace y compara con lo que se pidió al motor. */
  async function comprobar({ espia, pedir, ver, terminar, app, id }: Ctx, n: number, { ruta, body, method }: ReturnType<typeof editar>) {
    const foto = async () => JSON.stringify([await ver(), app.ctx.queue.group(id)]);
    const previo = await foto();
    const r = await pedir(`${ruta(n)}?estimar=1`, body, method);
    expect(r.status).toBe(200);
    await new Promise((ok) => setTimeout(ok, 50));
    expect(await foto()).toBe(previo);
    espia.pedidos.length = 0;
    expect((await pedir(ruta(n), body, method)).status).toBe(200);
    const fin = await terminar();
    expect(fin.error).toBeUndefined();
    const e = r.body as unknown as Estimacion;
    expect(espia.pedidos.length).toBeGreaterThanOrEqual(e.minimo);
    expect(espia.pedidos.length).toBeLessThanOrEqual(e.maximo);
    return { ...e, fin };
  }

  it("coincide con lo que se pide al motor", async () => {
    const v = await conVideo();
    expect(await comprobar(v, 1, rehacer("clip"))).toMatchObject({ minimo: 1, maximo: 1, puedeCorregir: false });
    expect(await comprobar(v, 1, rehacer("imagen"))).toMatchObject({ minimo: 3, maximo: 3, puedeCorregir: true });
    expect(await comprobar(v, 2, editar({ voz: LARGO }))).toMatchObject({ minimo: 1, maximo: 2, escenas: [{ numero: 2, voz: true, imagen: false, clip: false }] });
    expect(await comprobar(v, 2, editar({ voz: "Otra", queSeVe: "Una mesa azul" }))).toMatchObject({ minimo: 4, maximo: 4 });
  });

  it("incluye los cambios anteriores que no se terminaron", async () => {
    const v = await conVideo();
    v.espia.retener = true;
    await v.cambiar(2, { voz: LARGO, queSeVe: "Una mesa azul" });
    await v.pedir("/cancelar", {});
    v.espia.retener = false;
    await v.terminar();
    const e = await comprobar(v, 3, editar({ voz: "Otra frase corta para el final" }));
    expect(e.escenas.map((x) => [x.numero, x.imagen, x.voz])).toEqual([[2, true, true], [3, false, true]]);
    expect(e.maximo).toBe(6);
  });

  it("otro clip tras una imagen que no salió, con otro cambio en medio, usa 1 ejecución y la misma imagen", async () => {
    const v = await conVideo();
    v.espia.fallar = (p) => p.kind === "image";
    await v.pedir("/escenas/2/rehacer", { que: "imagen" });
    await v.terminar();
    v.espia.fallar = () => false;
    await v.cambiar(3, { voz: LARGO });
    expect((await v.terminar()).error).toBeUndefined();
    const { fin, maximo } = await comprobar(v, 2, rehacer("clip"));
    expect(maximo).toBe(1);
    expect(iguales(fin, v.antes, "imagenKey")).toEqual([true, true, true]);
    expect(iguales(fin, v.antes, "clipKey")[1]).toBe(false);
  });
});
