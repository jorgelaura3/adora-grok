import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { registrarRespuestaMock } from "../src/server/engines/mock/respuestas.ts";
import { leerBloque } from "../src/server/script/pedir.ts";
import { TAREA } from "../src/server/script/prompts.ts";
import { agregado, comoTematica, crearRevisor, daPorHecho } from "../src/server/v2/projects/contexto.ts";
import { medidas } from "../src/server/v2/projects/medidas.ts";
import { TAREA_ESTRATEGIA } from "../src/server/v2/projects/estrategia.ts";
import { ORDEN, type VistaPaso, type VistaProyecto } from "../src/server/v2/projects/tipos.ts";
import type { PedidoTexto } from "../src/shared/engine.ts";
import { Brief, Guion } from "../src/shared/schemas.ts";
import { appDePrueba } from "./helpers.ts";

const env = { ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5" };
const brief = {
  marca: "Licuamás", queVende: "licuadora portátil de 400 ml", publico: "Quienes trabajan fuera de casa",
  dolor: "Salen sin desayunar", oferta: "Envío gratis en Lima", beneficios: ["Se carga por USB-C"], pais: "PE" as const,
};
const datos = { formato: "ugc-sin-producto", brief };

const quitar: (() => void)[] = [];
afterEach(() => { for (const q of quitar.splice(0)) q(); });
const responder = (tarea: string, f: (p: PedidoTexto) => unknown) => { quitar.push(registrarRespuestaMock((p) => p.prompt.startsWith(tarea), f)); };

type App = Awaited<ReturnType<typeof appDePrueba>>;
/** Motor simulado que anota lo que se le pide: cada entrada es una ejecución que gastaría cupo. */
function contar(s: App) {
  const pedidos: string[] = [];
  const mock = s.ctx.engines.resolve("text", "mock");
  s.ctx.engines.register({ ...mock, id: "contador", start: (p, signal) => { pedidos.push(p.prompt); return mock.start(p, signal); } });
  return pedidos;
}
async function abrir(dir?: string) {
  const s = await appDePrueba(env, dir);
  const pedidos = contar(s);
  s.start();
  return { ...s, pedidos, ...cliente(s) };
}
function cliente(s: App) {
  const pedir = async (path: string, body?: unknown, method = "POST") => {
    const r = await s.json(`/api/proyectos${path}`, body ?? {}, method);
    return { status: r.status, cuerpo: (r.status === 204 ? null : await r.json()) as any };
  };
  const ver = async (id: string): Promise<VistaProyecto> => (await s.app.request(`/api/proyectos/${id}`)).json() as any;
  const paso = async <K extends "datos" | "estrategia" | "angulos" | "guiones">(id: string, k: K) => (await ver(id)).pasos.find((p) => p.id === k) as VistaPaso<K>;
  const bien = async (r: ReturnType<typeof pedir>) => { const x = await r; expect(x.cuerpo?.error).toBeUndefined(); return x.cuerpo as VistaProyecto; };
  const quieto = (id: string) => s.ctx.queue.idle(id, 5000);
  const crear = async (extra: object = {}) => (await bien(pedir("", { ...datos, motor: "contador", ...extra }))).id;
  const aprobar = async (id: string, k: "datos" | "estrategia" | "angulos" | "guiones", extra: object = {}) =>
    pedir(`/${id}/pasos/${k}/aprobar`, { version: (await paso(id, k)).version, ...extra });
  const generar = async (id: string, k: string, body?: object) => { await bien(pedir(`/${id}/pasos/${k}/ejecutar`, body)); await quieto(id); };
  const editar = async (id: string, k: "datos" | "estrategia" | "angulos" | "guiones", cambio: unknown) =>
    pedir(`/${id}/pasos/${k}`, { version: (await paso(id, k)).version, cambio }, "PUT");
  /** Deja aprobado hasta ese paso, con `n` ángulos. */
  async function hasta(id: string, k: "datos" | "estrategia" | "angulos" | "guiones", n = 3) {
    await bien(aprobar(id, "datos"));
    if (k === "datos") return;
    await generar(id, "estrategia"); await bien(aprobar(id, "estrategia"));
    if (k === "estrategia") return;
    await generar(id, "angulos");
    const { propuestos } = (await paso(id, "angulos")).datos!;
    await bien(editar(id, "angulos", { elegidos: propuestos.slice(0, n).map((a) => a.id) }));
    await bien(aprobar(id, "angulos"));
    if (k === "angulos") return;
    await generar(id, "guiones"); await bien(aprobar(id, "guiones"));
  }
  return { pedir, ver, paso, bien, quieto, crear, aprobar, generar, editar, hasta };
}
const de = (pedidos: string[], tarea: string) => pedidos.filter((p) => p.startsWith(tarea));

describe("recorrido", () => {
  it("no avanza sin aprobación", async () => {
    const s = await abrir();
    const id = await s.crear();
    expect((await s.ver(id)).actual).toBe("datos");
    expect(await s.pedir(`/${id}/pasos/estrategia/ejecutar`)).toMatchObject({ status: 409, cuerpo: { error: "Primero aprueba «Datos»." } });
    await s.bien(s.aprobar(id, "datos"));
    expect((await s.aprobar(id, "estrategia")).status).toBe(409);
    await s.generar(id, "estrategia");
    expect((await s.pedir(`/${id}/pasos/angulos/ejecutar`)).status).toBe(409);
    expect((await s.editar(id, "angulos", { elegidos: [] })).status).toBe(409);
    expect((await s.pedir(`/${id}/pasos/guiones/ejecutar`)).status).toBe(409);
    expect(() => s.ctx.services.proyectos.exigir(id, "estrategia")).toThrow("Primero aprueba «Estrategia».");
    await s.bien(s.aprobar(id, "estrategia"));
    await s.generar(id, "angulos");
    expect(await s.aprobar(id, "angulos")).toMatchObject({ status: 409, cuerpo: { error: "Elige al menos un ángulo." } });
    expect(de(s.pedidos, TAREA.guion)).toHaveLength(0);
  });

  it("tres ángulos producen tres guiones a la medida del formato, con 5 pedidos en total", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "guiones");
    const v = await s.ver(id);
    expect(v).toMatchObject({ actual: "avatar", nombre: "Licuamás" });
    expect(v.pasos.slice(0, 4).map((p) => p.estado)).toEqual(Array(4).fill("aprobado"));
    const { guiones } = (await s.paso(id, "guiones")).datos!;
    const { elegidos } = (await s.paso(id, "angulos")).datos!;
    expect(guiones.map((g) => g.id)).toEqual(elegidos);
    expect(new Set(guiones.map((g) => g.guion.escenas[0]!.voz)).size).toBe(3);
    for (const g of guiones) {
      expect(g.avisos).toEqual([]);
      expect(Guion.parse(g.guion).escenas).toHaveLength(9);
      expect(new Set(g.guion.escenas.map((e) => e.hablante)).size).toBe(1);
      expect(g.guion.escenas[0]!.tipo).toBe("dialogo");
    }
    expect(s.pedidos).toHaveLength(5);
    for (const t of ["Persona a cámara", "peruano, tuteo", "exactamente 9 escenas"]) expect(de(s.pedidos, TAREA.guion)[0]).toContain(t);
    expect((await s.pedir(`/${id}/pasos/angulos`, { version: 99, cambio: { elegidos: ["a", "b", "c", "d"] } }, "PUT")).status).toBe(400);
  });

  it("lista, repite el mismo alta sin duplicar y borra", async () => {
    const s = await abrir();
    const a = await s.crear({ pedidoId: "p1" });
    expect(await s.crear({ pedidoId: "p1" })).toBe(a);
    const b = await s.crear();
    const lista = async (q = "") => (await (await s.app.request(`/api/proyectos${q}`)).json()) as any;
    expect((await lista()).proyectos).toMatchObject([{ id: b, actual: "datos", estado: "listo" }, { id: a }]);
    const { siguiente } = await lista("?limite=1");
    expect((await lista(`?limite=1&antes=${siguiente}`)).proyectos.map((p: any) => p.id)).toEqual([a]);
    expect((await s.pedir(`/${b}`, {}, "DELETE")).status).toBe(204);
    expect((await s.pedir(`/${b}`, {}, "DELETE")).status).toBe(404);
    expect((await lista()).proyectos).toHaveLength(1);
  });

  it("borrar a mitad de una generación la cancela", async () => {
    const s = await abrir();
    responder(TAREA_ESTRATEGIA, () => new Promise((r) => setTimeout(() => r(estrategia()), 200)));
    const id = await s.crear();
    await s.hasta(id, "datos");
    await s.bien(s.pedir(`/${id}/pasos/estrategia/ejecutar`));
    await expect.poll(() => s.pedidos.length).toBe(1);
    expect((await s.pedir(`/${id}`, {}, "DELETE")).status).toBe(204);
    expect(s.ctx.queue.group(id).map((t) => t.status)).toEqual(["cancelado"]);
  });

  it("rechaza datos que el formato no admite y archivos que faltan", async () => {
    const s = await abrir();
    const error = async (d: object) => { const r = await s.pedir("", { ...datos, ...d }); expect(r.status).toBe(400); return r.cuerpo.error; };
    expect(await error({ formato: "nada" })).toContain("No existe el formato");
    expect(await error({ duracion: 181 })).toContain("de 10 a 180 segundos");
    expect(await error({ opciones: { estiloGrafico: "neon" } })).toContain("no usa la opción");
    expect(await error({ opciones: { gancho: "nada" } })).toContain("No existe");
    expect(await error({ motor: "nada" })).toContain("no existe");
    const app = await s.crear({ formato: "app" });
    expect((await s.aprobar(app, "datos")).cuerpo.error).toContain("grabación de pantalla");
    await s.ctx.storage.put("grabacion.mp4", new Uint8Array([1]), "video/mp4");
    await s.bien(s.editar(app, "datos", { ...datos, formato: "app", video: "grabacion.mp4" }));
    expect((await s.aprobar(app, "datos")).cuerpo.error).toBe("Tu grabación de pantalla no se puede usar: no tiene imagen o está dañada. Sube otra.");
    const ruta = await s.ctx.storage.local("grabacion.mp4");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "color=red:s=64x64:d=1.5", "-pix_fmt", "yuv420p", ruta]);
    await s.bien(s.aprobar(app, "datos"));
    const foto = await s.crear({ brief: { ...brief, fotosProducto: ["no-existe.png"] } });
    expect((await s.aprobar(foto, "datos")).cuerpo.error).toContain("Súbelo otra vez");
  });

  it.each(["podcast", "historia-simple", "voz-en-off"])("sirve para %s", async (formato) => {
    const s = await abrir();
    const id = await s.crear({ formato });
    await s.hasta(id, "guiones", 1);
    const [g] = (await s.paso(id, "guiones")).datos!.guiones;
    expect(new Set(g!.guion.escenas.map((e) => e.hablante)).size).toBe(formato === "podcast" ? 2 : 1);
    expect(g!.guion.escenas[0]!.tipo).toBe(formato === "podcast" ? "dialogo" : "narrador");
  });
});

const idea = (texto: string, ...supuestos: string[]) => ({ texto, supuestos });
const estrategia = (extra: object = {}) => ({
  supuestos: [{ id: "s1", texto: "La batería dura 8 horas" }, { id: "s2", texto: "El vaso es irrompible" }],
  dolores: [idea("Sale sin desayunar")], deseos: [idea("Quiere que aguante la jornada de 8 horas", "s1")], objeciones: [idea("¿Y si se me cae?", "s2")],
  mecanismo: { problema: idea("La licuadora grande no sale de casa"), solucion: idea("Cabe en la mochila") }, ...extra,
});

describe("supuestos", () => {
  it("muestra lo que la IA supuso, y lo no confirmado nunca llega como dato", async () => {
    const s = await abrir();
    responder(TAREA_ESTRATEGIA, () => estrategia());
    const id = await s.crear();
    await s.hasta(id, "guiones", 1);
    const e = (await s.paso(id, "estrategia")).datos!;
    expect(e.supuestos.map((x) => [x.texto, x.estado])).toEqual([["La batería dura 8 horas", "sin_confirmar"], ["El vaso es irrompible", "sin_confirmar"]]);
    expect(e.objeciones[0]!.supuestos).toEqual([e.supuestos[1]!.id]);
    for (const p of [de(s.pedidos, TAREA.angulos)[0]!, de(s.pedidos, TAREA.guion)[0]!]) {
      expect(leerBloque(p, "sin_confirmar")).toEqual(["La batería dura 8 horas", "El vaso es irrompible"]);
      expect(leerBloque(p, "estrategia")).toMatchObject({ dolores: ["Sale sin desayunar"], deseos: [], objeciones: [] });
      expect(JSON.stringify(leerBloque(p, "ficha"))).not.toMatch(/bater|irrompible/);
    }
  });

  it("un supuesto corregido llega al guion como dato y el original deja de valer", async () => {
    const s = await abrir();
    responder(TAREA_ESTRATEGIA, () => estrategia());
    const id = await s.crear();
    await s.hasta(id, "datos");
    await s.generar(id, "estrategia");
    const [bateria, vaso] = (await s.paso(id, "estrategia")).datos!.supuestos;
    expect((await s.editar(id, "estrategia", { supuesto: { id: bateria!.id, estado: "corregido" } })).status).toBe(400);
    await s.bien(s.editar(id, "estrategia", { supuesto: { id: bateria!.id, estado: "corregido", correccion: "La batería dura 3 horas" } }));
    await s.bien(s.editar(id, "estrategia", { supuesto: { id: vaso!.id, estado: "confirmado" } }));
    await s.bien(s.aprobar(id, "estrategia"));
    await s.generar(id, "angulos");
    const { propuestos } = (await s.paso(id, "angulos")).datos!;
    await s.bien(s.editar(id, "angulos", { elegidos: [propuestos[0]!.id] }));
    await s.bien(s.aprobar(id, "angulos"));
    responder(TAREA.guion, (p) => {
      const n = leerBloque<unknown[]>(p.prompt, "escenas")!.length;
      return guionCon(n, "La batería dura 3 horas y es irrompible.");
    });
    await s.generar(id, "guiones");
    const p = de(s.pedidos, TAREA.guion)[0]!;
    const { comoFunciona } = leerBloque<any>(p, "ficha");
    expect(comoFunciona).toContain("La batería dura 3 horas");
    expect(comoFunciona).toContain("irrompible");
    expect(leerBloque(p, "sin_confirmar")).toEqual(["La batería dura 8 horas"]);
    expect(leerBloque(p, "estrategia")).toMatchObject({ deseos: [], objeciones: ["¿Y si se me cae?"] });
    expect((await s.paso(id, "guiones")).datos!.guiones[0]!.avisos).toEqual([]);
    expect(s.ctx.services.proyectos.brief(id).comoFunciona).toContain("3 horas");
    // Rehacer la estrategia no olvida lo que la persona ya respondió.
    await s.bien(s.pedir(`/${id}/pasos/estrategia/ejecutar`, { desde: (await s.paso(id, "estrategia")).version }));
    await s.quieto(id);
    expect((await s.paso(id, "estrategia")).datos!.supuestos.slice(0, 2)).toMatchObject([{ estado: "corregido" }, { estado: "confirmado" }]);
    expect(leerBloque<any>(de(s.pedidos, TAREA_ESTRATEGIA)[1]!, "ficha").comoFunciona).toContain("3 horas");
  });

  it("si el guion afirma algo sin confirmar se pide corregir, se avisa y no se aprueba sin aceptarlo", async () => {
    const s = await abrir();
    responder(TAREA_ESTRATEGIA, () => estrategia());
    responder(TAREA.guion, (p) => guionCon(leerBloque<unknown[]>(p.prompt, "escenas")!.length, "Su vaso irrompible aguanta todo."));
    const id = await s.crear();
    await s.hasta(id, "angulos", 1);
    await s.generar(id, "guiones");
    expect(de(s.pedidos, TAREA.guion)).toHaveLength(2);
    expect((await s.paso(id, "guiones")).datos!.guiones[0]!.avisos).toEqual([expect.stringContaining("da por hecho «El vaso es irrompible»")]);
    expect((await s.aprobar(id, "guiones")).cuerpo.error).toContain("no está confirmado");
    await s.bien(s.aprobar(id, "guiones", { aceptarAvisos: true }));
  });

  it("lo que la IA no declaró pasa a supuesto, y lo prohibido se quita", async () => {
    const s = await abrir();
    responder(TAREA_ESTRATEGIA, () => estrategia({
      supuestos: [{ id: "s1", texto: "Cura la gastritis" }],
      dolores: [idea("Pierde 40 minutos cada mañana"), idea("Quiere curar su gastritis"), idea("Sale sin desayunar")], deseos: [idea("Sentirse bien", "s1")], objeciones: [idea("Es cara", "s9")],
    }));
    const id = await s.crear();
    await s.hasta(id, "datos");
    await s.generar(id, "estrategia");
    const e = (await s.paso(id, "estrategia")).datos!;
    expect(e.supuestos.map((x) => x.texto)).toEqual(["Pierde 40 minutos cada mañana", "Es cara"]);
    expect(e.dolores.map((d) => d.texto)).toEqual(["Pierde 40 minutos cada mañana", "Quiere curar su gastritis", "Sale sin desayunar"]);
    expect(e.dolores[0]!.supuestos).toEqual([e.supuestos[0]!.id]);
    expect(e.deseos).toEqual([]);
    expect(s.pedidos).toHaveLength(2);
  });

  it("solo lo escrito en el mecanismo es un dato; un dolor, deseo u objeción nunca", async () => {
    const s = await abrir();
    responder(TAREA_ESTRATEGIA, () => estrategia({ deseos: [idea("Quiere verse bien"), idea("Quiere que la batería dure 8 horas en la oficina", "s1")] }));
    const id = await s.crear();
    await s.hasta(id, "datos");
    await s.generar(id, "estrategia");
    const { deseos } = (await s.paso(id, "estrategia")).datos!;
    await s.bien(s.editar(id, "estrategia", { objeciones: ["Se malogra a los 2 meses"], deseos: [{ id: deseos[1]!.id, texto: "Que la batería le dure 8 horas en la oficina" }] }));
    let e = (await s.paso(id, "estrategia")).datos!;
    expect(e.deseos).toEqual([{ id: deseos[1]!.id, texto: "Que la batería le dure 8 horas en la oficina", supuestos: [e.supuestos[0]!.id], propia: true }]);
    expect(s.ctx.services.proyectos.brief(id).comoFunciona).toBe("");
    expect((await s.editar(id, "estrategia", { deseos: [{ id: "nada", texto: "x" }] })).status).toBe(404);
    const solucion = async (t: string) => { await s.bien(s.editar(id, "estrategia", { mecanismo: { solucion: t } })); return (await s.paso(id, "estrategia")).datos!.escrito; };
    expect(await solucion("Cabe en la mochila y pesa 300 gramos")).toEqual(["y pesa 300 gramos"]);
    expect(await solucion("Cabe en la mochila")).toEqual([]);
    e = (await s.paso(id, "estrategia")).datos!;
    expect(e.mecanismo.solucion.propia).toBe(true);
  });

  it("rehacer la estrategia conserva lo respondido, sin repetirlo, y lo que escribió la persona", async () => {
    const s = await abrir();
    responder(TAREA_ESTRATEGIA, () => estrategia());
    const id = await s.crear();
    await s.hasta(id, "datos");
    await s.generar(id, "estrategia");
    const [bateria, vaso] = (await s.paso(id, "estrategia")).datos!.supuestos;
    await s.bien(s.editar(id, "estrategia", { supuesto: { id: bateria!.id, estado: "confirmado" } }));
    await s.bien(s.editar(id, "estrategia", { supuesto: { id: vaso!.id, estado: "descartado" } }));
    await s.bien(s.editar(id, "estrategia", { dolores: ["La leche se corta"], mecanismo: { solucion: "Se lava sola" } }));
    await s.generar(id, "estrategia", { desde: (await s.paso(id, "estrategia")).version });
    const e = (await s.paso(id, "estrategia")).datos!;
    expect(e.supuestos.map((x) => [x.id, x.estado])).toEqual([[bateria!.id, "confirmado"], [vaso!.id, "descartado"]]);
    expect(e.dolores.map((d) => d.texto)).toEqual(["La leche se corta", "Sale sin desayunar"]);
    expect(e.mecanismo.solucion.texto).toBe("Se lava sola");
    expect(e.deseos[0]!.supuestos).toEqual([bateria!.id]);
  });

  it("las palabras del comprador no son promesas de salud; el mecanismo sí", async () => {
    const s = await abrir();
    responder(TAREA_ESTRATEGIA, () => estrategia({ deseos: [idea("Quiere bajar de peso sin pasar hambre")], objeciones: [idea("Ya intentó adelgazar")], mecanismo: { problema: idea("Se desanima"), solucion: idea("Te hace adelgazar") } }));
    const id = await s.crear();
    await s.hasta(id, "datos");
    await s.generar(id, "estrategia");
    const e = (await s.paso(id, "estrategia")).datos!;
    expect([e.deseos.length, e.objeciones.length, e.mecanismo.solucion.texto]).toEqual([1, 1, ""]);
  });

  const revisor = (supuestos: object[], dichos: string[] = [], publico = "") =>
    crearRevisor({ ...estrategia(), escrito: [], supuestos } as any, Brief.parse({ ...brief, publico }), dichos);
  const vaso = { id: "v", texto: "El vaso es irrompible" }, bateria = { id: "b", texto: "La batería dura 8 horas" };
  it("lo negado no pasa por sabido", () => {
    const seguros = (r: ReturnType<typeof revisor>, t: string) => r(t).seguros;
    const corregido = revisor([{ ...vaso, estado: "corregido", correccion: "El vaso no es irrompible, es de plástico resistente" }]);
    expect(seguros(corregido, "Su vaso es irrompible.")).toEqual([vaso.texto]);
    expect(seguros(corregido, "Su vaso no es irrompible, es de plástico resistente.")).toEqual([]);
    expect(seguros(revisor([{ ...bateria, estado: "corregido", correccion: "No dura 8 horas, dura 3" }]), "La batería dura ocho horas.")).toEqual([bateria.texto]);
    for (const estado of ["sin_confirmar", "confirmado"])
      for (const nota of ["El vaso no es irrompible, quita esa frase", "No digas que es irrompible, no es cierto", "Quita lo de irrompible"])
        expect(seguros(revisor([{ ...vaso, estado }], [nota]), "Es irrompible.")).toEqual([vaso.texto]);
    // Vale lo último que dijo, y afirmarlo es confirmarlo.
    expect(seguros(revisor([{ ...vaso, estado: "sin_confirmar" }], ["Quita lo de irrompible", "Sí es irrompible, dilo"]), "Su vaso es irrompible.")).toEqual([]);
    expect(seguros(revisor([{ id: "d", texto: "El tratamiento no duele", estado: "corregido", correccion: "El tratamiento duele un poco" }]), "Es un tratamiento que no duele.")).toEqual(["El tratamiento no duele"]);
  });
  it.each(["Dura ocho horas la batería", "Su batería dura 8 horas.", "¿Su batería? ¡Ocho horas!"])("reconoce la cifra en letras o números: %s", (t) =>
    expect(revisor([{ ...bateria, estado: "sin_confirmar" }])(t).seguros).toEqual([bateria.texto]));
  it("lo que solo cuenta la vida del comprador se avisa, pero no frena", () => {
    const r = revisor([{ id: "t", texto: "El dueño tiene poco tiempo", estado: "sin_confirmar" }, { id: "o", texto: "El cliente trabaja en oficina", estado: "sin_confirmar" }], [], "dueños de perros");
    expect(r("Tengo poco tiempo y él no quiere salir.")).toEqual({ seguros: [], dudosos: ["El dueño tiene poco tiempo"] });
    expect(r("Trabajas todo el día en la oficina.")).toEqual({ seguros: [], dudosos: ["El cliente trabaja en oficina"] });
    expect(r("Mira la costura de cerca.")).toEqual({ seguros: [], dudosos: [] });
  });
  it("un aviso dudoso cita el supuesto, no gasta otro pedido y deja aprobar", async () => {
    const s = await abrir();
    responder(TAREA_ESTRATEGIA, () => estrategia({ supuestos: [{ id: "s1", texto: "El cliente trabaja en oficina" }], deseos: [idea("a")], objeciones: [idea("b")] }));
    responder(TAREA.guion, (p) => guionCon(leerBloque<unknown[]>(p.prompt, "escenas")!.length, "Trabajas todo el día en la oficina."));
    const id = await s.crear();
    await s.hasta(id, "guiones", 1);
    expect(de(s.pedidos, TAREA.guion)).toHaveLength(1);
    expect((await s.paso(id, "guiones")).datos!.guiones[0]!.avisos).toEqual([expect.stringContaining("«El cliente trabaja en oficina»")]);
  });

  it("detecta un supuesto con otras palabras, sin confundirlo con lo que ya se sabe", () => {
    const s = ["La batería dura 8 horas", "El vaso es irrompible"];
    expect(daPorHecho("Con baterías que duran 8 horas", s)).toEqual([s[0]]);
    expect(daPorHecho("La batería dura 3 horas", s, "La batería dura 3 horas")).toEqual([]);
    expect(daPorHecho("Un vaso grande", s)).toEqual([]);
    expect(daPorHecho("Es irrompible", s, "vaso de 400 ml")).toEqual([s[1]]);
    expect(agregado("Trae 5 piezas y cable", "Trae 7 piezas y un cable")).toEqual(["7 piezas", "un cable"]);
    expect(agregado("El vaso es irrompible", "El vaso no es irrompible, dura")).toEqual(["no es irrompible,", "dura"]);
    expect(agregado("", "Trae 7 piezas")).toEqual(["Trae 7 piezas"]);
  });
});

function guionCon(n: number, voz: string) {
  return {
    titulo: "T", angulo: "A",
    escenas: Array.from({ length: n }, (_, i) => ({ objetivo: i === 0 ? "gancho" : i === n - 1 ? "oferta" : "producto", hablante: "Ana", voz: i === 1 ? voz : "Mira esto.", queSeVe: "Plano de Licuamás sobre una mesa." })),
    cierre: { titular: "Licuamás", oferta: "", detalle: "", llamado: "x", voz: "Pide la tuya." },
    copy: { titulo: "Licuamás", textoPrincipal: "Pide la tuya.", mensajePrecargado: "" },
  };
}

describe("cambios en un paso anterior", () => {
  it("quien ya leyó que cambió un paso anterior aprueba lo que sigue de una vez", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "guiones");
    const { supuestos } = (await s.paso(id, "estrategia")).datos!;
    await s.bien(s.editar(id, "estrategia", { supuesto: { id: supuestos[0]!.id, estado: "confirmado" } }));
    await s.bien(s.aprobar(id, "estrategia"));
    for (const k of ["angulos", "guiones"] as const) {
      expect((await s.aprobar(id, k)).status).toBe(409);
      await s.bien(s.aprobar(id, k, { aceptarCambio: true }));
      expect((await s.paso(id, k)).estado).toBe("aprobado");
    }
  });

  it("marca lo que sigue como desactualizado, no lo borra ni lo rehace solo", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "guiones");
    const antes = (await s.paso(id, "guiones")).datos;
    const { supuestos } = (await s.paso(id, "estrategia")).datos!;
    await s.bien(s.editar(id, "estrategia", { supuesto: { id: supuestos[0]!.id, estado: "confirmado" } }));
    const v = await s.ver(id);
    expect(v.actual).toBe("estrategia");
    expect(v.pasos.slice(0, 4).map((p) => p.estado)).toEqual(["aprobado", "listo", "desactualizado", "desactualizado"]);
    expect((await s.paso(id, "guiones")).datos).toEqual(antes);
    await s.bien(s.aprobar(id, "estrategia"));
    await s.quieto(id);
    expect(s.pedidos).toHaveLength(5);
    expect((await s.pedir(`/${id}/pasos/guiones/ejecutar`)).cuerpo.error).toContain("desactualizado");
    // La persona puede darlo por bueno, pero lo tiene que decir.
    expect((await s.aprobar(id, "angulos")).status).toBe(409);
    await s.bien(s.aprobar(id, "angulos", { aceptarAvisos: true }));
    expect((await s.aprobar(id, "guiones")).cuerpo.error).toContain("se escribió con datos anteriores");
    const g = antes!.guiones[0]!;
    expect((await s.pedir(`/${id}/guiones/${g.id}/ajustar`, { nota: "Escena 2", version: g.version })).status).toBe(409);
    await s.generar(id, "guiones");
    expect(s.pedidos).toHaveLength(8);
    expect((await s.paso(id, "guiones")).estado).toBe("listo");
  });

  it("volver atrás sin cambiar nada no desactualiza", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "guiones", 1);
    expect((await s.bien(s.pedir(`/${id}/pasos/estrategia/volver`))).actual).toBe("estrategia");
    expect((await s.pedir(`/${id}/pasos/guiones/ejecutar`)).status).toBe(409);
    expect((await s.bien(s.aprobar(id, "estrategia"))).actual).toBe("avatar");
  });

  it("cambiar un ángulo elegido solo escribe el guion nuevo y conserva los otros", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "guiones", 2);
    const { propuestos } = (await s.paso(id, "angulos")).datos!;
    const antes = (await s.paso(id, "guiones")).datos!.guiones;
    await s.bien(s.editar(id, "angulos", { elegidos: [propuestos[3]!.id, propuestos[1]!.id] }));
    await s.bien(s.aprobar(id, "angulos"));
    await s.generar(id, "guiones");
    const despues = (await s.paso(id, "guiones")).datos!.guiones;
    expect(despues.map((g) => g.id)).toEqual([propuestos[3]!.id, propuestos[1]!.id]);
    expect(despues[1]).toEqual(antes[1]);
    expect(de(s.pedidos, TAREA.guion)).toHaveLength(3);
    // Quitar uno no necesita a la IA.
    await s.bien(s.editar(id, "angulos", { elegidos: [propuestos[1]!.id] }));
    await s.bien(s.aprobar(id, "angulos"));
    await s.generar(id, "guiones");
    expect(await s.paso(id, "guiones")).toMatchObject({ estado: "listo", datos: { guiones: [{ id: propuestos[1]!.id }] } });
    expect(de(s.pedidos, TAREA.guion)).toHaveLength(3);
  });

  it("dar por buenos los guiones conserva los editados a mano al cambiar otro ángulo", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "guiones", 2);
    const g = (await s.paso(id, "guiones")).datos!.guiones[0]!;
    const guion = structuredClone(g.guion);
    guion.escenas[1]!.voz = "Esto lo escribí yo.";
    await s.bien(s.editar(id, "guiones", { id: g.id, guion }));
    const { supuestos } = (await s.paso(id, "estrategia")).datos!;
    await s.bien(s.editar(id, "estrategia", { supuesto: { id: supuestos[0]!.id, estado: "confirmado" } }));
    await s.bien(s.aprobar(id, "estrategia"));
    for (const k of ["angulos", "guiones"] as const) await s.bien(s.aprobar(id, k, { aceptarAvisos: true }));
    await s.bien(s.pedir(`/${id}/pasos/guiones/volver`));
    await s.bien(s.aprobar(id, "guiones"));
    const { propuestos, elegidos } = (await s.paso(id, "angulos")).datos!;
    await s.bien(s.editar(id, "angulos", { elegidos: [elegidos[0], propuestos[4]!.id] }));
    await s.bien(s.aprobar(id, "angulos"));
    await s.generar(id, "guiones");
    expect(de(s.pedidos, TAREA.guion)).toHaveLength(3);
    expect((await s.paso(id, "guiones")).datos!.guiones[0]!.guion.escenas[1]!.voz).toBe("Esto lo escribí yo.");
  });

  it("un guion retomado tras un reinicio no pasa por escrito con los datos nuevos", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "angulos", 1);
    const soltar = registrarRespuestaMock((p) => p.prompt.startsWith(TAREA.guion), () => new Promise(() => {}));
    quitar.push(soltar);
    await s.bien(s.pedir(`/${id}/pasos/guiones/ejecutar`));
    await expect.poll(() => (s.ctx.queue.group(id).at(-1)!.state as any)?.externalId).toBeTruthy();
    const { supuestos } = (await s.paso(id, "estrategia")).datos!;
    await s.bien(s.editar(id, "estrategia", { supuesto: { id: supuestos[0]!.id, estado: "corregido", correccion: "Trae un manual de 3 pasos" } }));
    await s.cerrar();
    soltar();
    const r = await abrir(s.dir);
    await r.quieto(id);
    await r.bien(r.aprobar(id, "estrategia"));
    await r.bien(r.aprobar(id, "angulos", { aceptarAvisos: true }));
    expect((await r.aprobar(id, "guiones")).cuerpo.error).toContain("se escribió con datos anteriores");
    await r.generar(id, "guiones");
    expect(de(r.pedidos, TAREA.guion)).toHaveLength(1);
  });

  it("si cambia algo mientras se genera, el resultado llega desactualizado", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "datos");
    let soltar = () => {};
    responder(TAREA_ESTRATEGIA, () => new Promise((r) => { soltar = () => r(estrategia()); }));
    await s.bien(s.pedir(`/${id}/pasos/estrategia/ejecutar`));
    await expect.poll(() => s.pedidos.length).toBe(1);
    await s.bien(s.editar(id, "datos", { ...datos, brief: { ...brief, oferta: "Dos por uno" } }));
    soltar();
    await s.quieto(id);
    expect((await s.paso(id, "estrategia")).estado).toBe("desactualizado");
  });
});

describe("ángulos y ajustes", () => {
  it("más ideas conserva las elegidas; un ángulo propio también sirve", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "estrategia");
    await s.generar(id, "angulos");
    const { propuestos } = (await s.paso(id, "angulos")).datos!;
    await s.bien(s.editar(id, "angulos", { elegidos: [propuestos[1]!.id], angulo: { nombre: "Kit completo", gancho: "Trae 17 piezas" } }));
    const { version } = await s.paso(id, "angulos");
    await s.generar(id, "angulos", { desde: version });
    await s.generar(id, "angulos", { desde: version });
    expect(s.pedidos).toHaveLength(3);
    const { propuestos: ahora, elegidos } = (await s.paso(id, "angulos")).datos!;
    expect(elegidos).toEqual([propuestos[1]!.id]);
    expect(ahora.map((a) => a.nombre).slice(0, 2)).toEqual([propuestos[1]!.nombre, "Kit completo"]);
    expect(ahora).toHaveLength(7);
    expect(new Set(ahora.map((a) => a.nombre)).size).toBe(7);
    // Lo que la persona escribió autoriza su cifra; el mismo texto de la IA no lo haría.
    await s.bien(s.editar(id, "angulos", { elegidos: [ahora[1]!.id] }));
    await s.bien(s.aprobar(id, "angulos"));
    await s.generar(id, "guiones");
    const [g] = (await s.paso(id, "guiones")).datos!.guiones;
    expect(g!.guion.escenas[0]!.voz).toBe("Trae 17 piezas");
    expect(g!.avisos).toEqual([]);
  });

  it("ajusta un solo guion, no aplica dos veces la misma nota y pide aprobar de nuevo", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "guiones");
    const [a, b, c] = (await s.paso(id, "guiones")).datos!.guiones;
    const ruta = `/${id}/guiones/${b!.id}/ajustar`, nota = { nota: "Cambia la escena 2", version: b!.version };
    const [r1, r2, otra] = await Promise.all([s.pedir(ruta, nota), s.pedir(ruta, nota), s.pedir(ruta, { ...nota, nota: "Otra cosa" })]);
    expect([r1.status, r2.status, otra.status]).toEqual([202, 202, 409]);
    await s.quieto(id);
    expect((await s.pedir(ruta, nota)).status).toBe(202);
    await s.quieto(id);
    expect(de(s.pedidos, TAREA.ajuste)).toHaveLength(1);
    expect(de(s.pedidos, TAREA.ajuste)[0]).toContain("Persona a cámara");
    const p = await s.paso(id, "guiones");
    expect(p.estado).toBe("listo");
    expect([p.datos!.guiones[0], p.datos!.guiones[2]]).toEqual([a, c]);
    expect(p.datos!.guiones[1]!.guion.escenas[1]!.voz).not.toBe(b!.guion.escenas[1]!.voz);
    expect((await s.pedir(ruta, { ...nota, nota: "Otra cosa" })).status).toBe(409);
    expect((await s.pedir(`/${id}/guiones/nada/ajustar`, nota)).status).toBe(404);
  });

  it("dos guiones se pueden ajustar a la vez, y un ajuste fallido no pierde nada", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "guiones", 2);
    const antes = (await s.paso(id, "guiones")).datos!.guiones;
    const [a, b] = antes;
    await s.bien(s.pedir(`/${id}/guiones/${a!.id}/ajustar`, { nota: "Escena 1 más corta", version: a!.version }));
    await s.bien(s.pedir(`/${id}/guiones/${b!.id}/ajustar`, { nota: "[[fallo]]", version: b!.version }));
    await s.quieto(id);
    const p = await s.paso(id, "guiones");
    expect(p).toMatchObject({ estado: "fallido", error: expect.stringContaining("fallo simulado"), partes: { [b!.id]: { estado: "fallido" } } });
    expect(p.datos!.guiones[1]).toEqual(b);
    expect(p.datos!.guiones[0]!.version).toBeGreaterThan(a!.version);
    expect(await s.bien(s.aprobar(id, "guiones"))).toMatchObject({ actual: "avatar" });
    expect((await s.paso(id, "guiones")).error).toBeNull();
  });

  it("editar a mano recalcula tiempos y avisos, y lo escrito vale como dato", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "guiones", 1);
    const p = await s.paso(id, "guiones");
    const g = p.datos!.guiones[0]!;
    const guion = structuredClone(g.guion);
    guion.escenas[1]!.voz = "Trae 17 piezas.";
    guion.escenas[2]!.voz = "";
    guion.escenas[3]!.voz = "Una frase muy larga que de ninguna manera cabe en una escena tan corta como esta.";
    const cambio = { id: g.id, guion };
    await s.bien(s.editar(id, "guiones", cambio));
    const nuevo = (await s.paso(id, "guiones")).datos!.guiones[0]!;
    expect(nuevo.avisos).toEqual([expect.stringMatching(/^Escena 4: tiene/)]);
    expect(nuevo.guion.escenas[2]!.tipo).toBe("mudo");
    expect(nuevo.guion.escenas[4]!.inicio).toBeGreaterThan(g.guion.escenas[4]!.inicio!);
    // El mismo envío con la versión vieja no es un conflicto; uno distinto, sí.
    expect((await s.pedir(`/${id}/pasos/guiones`, { version: p.version, cambio }, "PUT")).status).toBe(200);
    guion.titulo = "Otro";
    expect((await s.pedir(`/${id}/pasos/guiones`, { version: p.version, cambio }, "PUT")).status).toBe(409);
    expect((await s.pedir(`/${id}/pasos/guiones/aprobar`, { version: p.version })).status).toBe(409);
  });
});

describe("sin gastar dos veces", () => {
  it("clics repetidos o una respuesta perdida no generan otra vez", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "datos");
    const ruta = `/${id}/pasos/estrategia/ejecutar`;
    const r = await Promise.all([s.pedir(ruta), s.pedir(ruta), s.pedir(ruta)]);
    expect(r.map((x) => x.status)).toEqual([202, 202, 202]);
    expect(r[0]!.cuerpo.pasos[1].estado).toBe("generando");
    await s.quieto(id);
    await s.generar(id, "estrategia");
    expect(s.pedidos).toHaveLength(1);
    const { version } = await s.paso(id, "estrategia");
    await s.generar(id, "estrategia", { desde: version });
    await s.generar(id, "estrategia", { desde: version });
    expect(s.pedidos).toHaveLength(2);
    expect((await s.pedir(ruta, { desde: 0 })).status).toBe(409);
  });

  it("un guion fallido se reintenta sin rehacer los terminados", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "angulos");
    let roto = true;
    const { elegidos, propuestos } = (await s.paso(id, "angulos")).datos!;
    const segundo = propuestos.find((a) => a.id === elegidos[1])!;
    quitar.push(registrarRespuestaMock(
      (p) => roto && p.prompt.startsWith(TAREA.guion) && leerBloque<any>(p.prompt, "angulo").nombre === segundo.nombre,
      () => { throw new Error("se cortó"); },
    ));
    await s.generar(id, "guiones");
    const p = await s.paso(id, "guiones");
    expect(p).toMatchObject({ estado: "fallido", partes: { [segundo.id]: { estado: "fallido", error: expect.stringContaining("se cortó") } } });
    expect(p.datos!.guiones).toHaveLength(2);
    expect((await s.aprobar(id, "guiones")).cuerpo.error).toBe(`Falta el guion de «${segundo.nombre}».`);
    const llevaba = s.pedidos.length;
    roto = false;
    await s.generar(id, "guiones");
    expect(s.pedidos).toHaveLength(llevaba + 1);
    const { guiones } = (await s.paso(id, "guiones")).datos!;
    expect(guiones.map((g) => g.id)).toEqual(elegidos);
    expect([guiones[0], guiones[2]]).toEqual(p.datos!.guiones);
    await s.bien(s.aprobar(id, "guiones"));
  });

  it("sobrevive a un reinicio a mitad de una generación sin pedirla otra vez", async () => {
    const s = await abrir();
    const id = await s.crear();
    await s.hasta(id, "datos");
    const soltar = registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_ESTRATEGIA), () => new Promise(() => {}));
    quitar.push(soltar);
    await s.bien(s.pedir(`/${id}/pasos/estrategia/ejecutar`));
    await expect.poll(() => (s.ctx.queue.group(id)[0]!.state as any)?.externalId).toBeTruthy();
    await s.cerrar();
    soltar();
    const r = await abrir(s.dir);
    expect((await r.ver(id)).actual).toBe("estrategia");
    await r.quieto(id);
    expect((await r.paso(id, "estrategia")).estado).toBe("listo");
    expect(r.pedidos).toHaveLength(0);
    await r.bien(r.aprobar(id, "estrategia"));
    await r.generar(id, "angulos");
    expect(r.pedidos).toHaveLength(1);
  });
});

describe("pasos de otras carpetas", () => {
  it("se registran con su lugar, sus trabajos y su condición", async () => {
    const s = await abrir();
    const { proyectos } = s.ctx.services;
    proyectos.registrarTrabajo("prueba" as any, "prueba.paso", async ({ carga }) => ((antes: any) => ({ opciones: [...(antes?.opciones ?? []), (carga as any).nota] })) as any);
    proyectos.registrarPaso({
      id: "prueba" as any, nombre: "Persona", orden: ORDEN.guiones + 1, aplica: (d) => s.ctx.services.catalogo.formato(d.formato).avatar,
      parametros: z.object({ nota: z.string().default("") }),
      ejecutar: ({ parametros, encolar }) => { encolar("opciones", { type: "prueba.paso", payload: parametros }); },
    });
    const id = await s.crear();
    expect((await s.pedir(`/${id}/pasos/prueba/ejecutar`)).status).toBe(409);
    await s.hasta(id, "guiones", 1);
    expect((await s.ver(id)).actual).toBe("prueba");
    await s.generar(id, "prueba", { parametros: { nota: "con gorra" } });
    await s.generar(id, "prueba", { parametros: { nota: "con gorra" } });
    expect(proyectos.leer(id, "prueba" as any)).toEqual({ opciones: ["con gorra"] });
    const sin = await s.crear({ formato: "historia-simple" });
    expect((await s.ver(sin)).pasos.map((p) => p.id)).toEqual(["datos", "estrategia", "angulos", "guiones", "produccion"]);
  });
  it("todos los formatos caben en su duración", async () => {
    const { catalogo } = (await appDePrueba(env)).ctx.services;
    for (const f of catalogo.todo.formatos) {
      const { clips, segundosPorEscena } = medidas(f, f.duracion[1]);
      expect(Math.abs(clips * segundosPorEscena + 5 - f.duracion[1])).toBeLessThan(1.5);
      expect(segundosPorEscena).toBeGreaterThanOrEqual(f.segundosPorEscena[0]);
      expect(comoTematica(catalogo, { formato: f.id, opciones: {}, duracion: 1, brief: brief as any }).resumen).toContain(f.direccion);
    }
  });
});
