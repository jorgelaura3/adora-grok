import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { registrarRespuestaMock } from "../src/server/engines/mock/respuestas.ts";
import { edadPedida, problemaDePersona } from "../src/server/v2/avatar/adultos.ts";
import { TAREA_COMPROBAR, TAREA_PUNTAJE, type Comprobacion, type Puntajes } from "../src/server/v2/avatar/prompts.ts";
import { grupoDe } from "../src/server/v2/avatar/servicio.ts";
import type { Avatar } from "../src/server/v2/avatar/tipos.ts";
import type { ResultadoClipEscena } from "../src/server/scenes/tipos.ts";
import type { PedidoMotor, PedidoTexto } from "../src/shared/engine.ts";
import { appDePrueba } from "./helpers.ts";

const limpiar: (() => void)[] = [];
afterEach(() => { for (const f of limpiar.splice(0)) f(); });

const DESCRIPCION = "Mujer de 30 a 40 años, mamá de dos niños, pelo rizado";
const base = { descripcion: DESCRIPCION, marca: "Licuamás", publico: "Mamás que trabajan", motor: "espia" };

async function montar(dir?: string) {
  const s = await appDePrueba({ ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5" }, dir);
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
  const ver = async (id: string) => (await (await s.app.request(`/api/avatares/${id}`)).json()) as Avatar;
  const esperar = async (id: string) => { await s.ctx.queue.idle(grupoDe(id)); return ver(id); };
  const crear = async (extra: object = {}) => {
    const r = await s.json("/api/avatares", { ...base, ...extra });
    expect(r.status).toBe(202);
    return ((await r.json()) as { id: string }).id;
  };
  const foto = async (nombre: string) => { await s.ctx.storage.put(nombre, new Uint8Array([1]), "image/png"); return nombre; };
  const de = (kind: PedidoMotor["kind"]) => pedidos.filter((p) => p.kind === kind);
  /** Crea, elige la recomendada y espera a que esté lista. */
  const lista = async (extra: object = {}) => {
    const id = await crear(extra);
    const { recomendada } = await esperar(id);
    expect((await s.json(`/api/avatares/${id}/elegir`, { opcion: recomendada })).status).toBe(202);
    return esperar(id);
  };
  return { ...s, servicio: s.ctx.services.avatares, pedidos, espia, de, ver, esperar, crear, foto, lista };
}
const responder = (tarea: string, f: (p: PedidoTexto) => unknown) => limpiar.push(registrarRespuestaMock((p) => p.prompt.startsWith(tarea), f));
const puntuar = (...filas: [number, number, Puntajes["opciones"][number]["descarte"]?][]) => (): Puntajes => ({
  opciones: filas.map(([opcion, puntaje, descarte = "ninguno"]) => ({ opcion, puntaje, descarte, motivo: `Motivo ${opcion}`, descripcion: `Persona ${opcion}` })),
  recomendada: filas[0]![0],
});
const comprobar = (malas: string[], adulta = true): Comprobacion => ({
  adulta, descripcion: "Mujer de 35 años, pelo rizado",
  vistas: (["tres_cuartos", "medio_cuerpo"] as const).map((vista) => ({ vista, sirve: !malas.includes(vista), problemas: malas.includes(vista) ? "La nariz es otra" : "" })),
});
const opciones = (a: Avatar) => a.rondas.flatMap((r) => r.opciones);
const errorDe = async (r: Response) => { expect(r.status).toBe(400); return JSON.stringify(await r.json()); };

it("una descripción da 4 opciones distintas, puntuadas juntas y con una sola recomendada", async () => {
  const s = await montar();
  const id = await s.crear();
  expect(await s.ver(id)).toMatchObject({ estado: "creando", rondas: [{ numero: 1, estado: "creando", opciones: [] }] });
  s.start();
  const a = await s.esperar(id);
  expect(a).toMatchObject({ estado: "opciones", recomendada: 2, avisos: [], error: null, elegida: null, referencias: [], etiqueta: "A", consentimientoEn: null });
  expect(opciones(a).map((o) => o.numero)).toEqual([1, 2, 3, 4]);
  expect(opciones(a).filter((o) => o.recomendada).map((o) => o.numero)).toEqual([2]);
  for (const o of opciones(a)) expect(o).toMatchObject({ puntaje: expect.any(Number), motivo: expect.stringMatching(/\S/), key: expect.stringMatching(/\.png$/) });

  expect([s.de("image").length, s.de("text").length]).toEqual([4, 1]);
  expect(new Set(s.de("image").map((p) => p.prompt)).size).toBe(4);
  for (const p of s.de("image")) {
    expect(p).toMatchObject({ aspect: "9:16", inputs: [] });
    expect(p.prompt).toContain(DESCRIPCION);
    expect(p.prompt).toContain("Mamás que trabajan");
    expect(p.prompt).toContain("18 años o más");
    expect(p.prompt).toContain("persona inventada");
  }
  expect(s.de("text")[0]!.inputs!.map((i) => [i.role, i.key])).toEqual(opciones(a).map((o) => ["media", o.key]));
});

it("la elegida queda con tres referencias etiquetadas y en la lista; en total, 8 pedidos", async () => {
  const s = await montar();
  s.start();
  const a = await s.lista({ nombre: "Rosa", etiqueta: "B" });
  const elegida = opciones(a).find((o) => o.numero === a.elegida)!;
  expect(a).toMatchObject({ estado: "listo", elegida: 2, avisos: [] });
  expect(a.referencias).toEqual(Array(3).fill({ role: "person", label: "B", key: expect.any(String) }));
  expect(new Set(a.referencias.map((r) => r.key)).size).toBe(3);
  expect(a.referencias[0]!.key).toBe(elegida.key);
  expect(s.pedidos).toHaveLength(8);
  for (const p of s.de("image").slice(4)) expect(p.inputs).toEqual([{ role: "person", key: elegida.key }]);

  const { avatares } = (await (await s.app.request("/api/avatares")).json()) as { avatares: Avatar[] };
  expect(avatares).toEqual([expect.objectContaining({ id: a.id, nombre: "Rosa", referencias: a.referencias })]);
  // Elegir otra vez la misma no gasta nada.
  await s.json(`/api/avatares/${a.id}/elegir`, { opcion: 2 });
  await s.esperar(a.id);
  expect(s.pedidos).toHaveLength(8);
});

it("la nota llega al pedido y las rondas anteriores siguen visibles y elegibles", async () => {
  const s = await montar();
  s.start();
  const id = await s.crear();
  expect((await s.json(`/api/avatares/${id}/otras`, { nota: "x" })).status).toBe(409);
  const { rondas: [primera] } = await s.esperar(id);
  expect((await s.json(`/api/avatares/${id}/otras`, { nota: "Más seria y con lentes" })).status).toBe(202);
  await s.esperar(id);
  await s.json(`/api/avatares/${id}/otras`, { nota: "" });
  const a = await s.esperar(id);
  expect(a.rondas[0]).toEqual(primera);
  expect(a.rondas.map((r) => [r.nota, r.opciones.map((o) => o.numero)])).toEqual([["", [1, 2, 3, 4]], ["Más seria y con lentes", [5, 6, 7, 8]], ["", [9, 10, 11, 12]]]);
  expect(a.recomendada).toBe(10);
  for (const p of s.de("image").slice(4)) {
    expect(p.prompt).toContain("Más seria y con lentes");
    expect(p.prompt).toContain(primera!.opciones[0]!.descripcion);
  }
  expect(s.de("text")[1]!.prompt).toContain("Más seria y con lentes");

  await s.json(`/api/avatares/${id}/elegir`, { opcion: 3 });
  expect((await s.esperar(id)).referencias[0]!.key).toBe(primera!.opciones[2]!.key);
  expect(await errorDe(await s.json(`/api/avatares/${id}/elegir`, { opcion: 99 }))).toContain("No existe la opción 99");
});

it("fotos propias: exige consentimiento, lo guarda con fecha y usa las fotos como la persona", async () => {
  const s = await montar();
  s.start();
  const fotosPropias = [await s.foto("frente.png"), await s.foto("perfil.png")];
  for (const consentimiento of [undefined, false, "true"])
    expect(await errorDe(await s.json("/api/avatares", { ...base, fotosPropias, consentimiento }))).toContain("consentimiento");
  expect(s.pedidos).toEqual([]);

  const a = await s.lista({ fotosPropias, consentimiento: true });
  expect(a).toMatchObject({ estado: "listo", origen: "propias" });
  expect(Date.now() - Date.parse(a.consentimientoEn!)).toBeLessThan(60_000);
  const personas = fotosPropias.map((key) => ({ role: "person", key }));
  for (const p of s.pedidos) expect(p.inputs).toEqual(expect.arrayContaining(personas));
  for (const p of s.de("image").slice(0, 4)) {
    expect(p.prompt).toContain("conserva exactamente su cara");
    expect(p.prompt).not.toContain("persona inventada");
  }
});

it("la foto de inspiración solo guía el estilo: pide otra persona y la compara con ella", async () => {
  const s = await montar();
  s.start();
  const a = await s.lista({ descripcion: "", fotoInspiracion: await s.foto("idea.png") });
  expect(a.origen).toBe("inspiracion");
  for (const p of s.de("image").slice(0, 4)) {
    expect(p.inputs).toEqual([{ role: "style", key: "idea.png" }]);
    expect(p.prompt).toMatch(/solo inspiración[^]*OTRA persona[^]*no debe parecerse/);
  }
  expect(s.de("text")[0]!.inputs!.at(-1)).toEqual({ role: "style", key: "idea.png" });
  // La foto ajena no participa en las referencias.
  for (const p of s.pedidos.slice(5)) expect(JSON.stringify(p.inputs)).not.toContain("idea.png");
});

it("rechaza pedidos sin origen, con fotos que no existen o con menores, en español", async () => {
  const s = await montar();
  const pedir = async (cuerpo: object) => errorDe(await s.json("/api/avatares", cuerpo));
  expect(await pedir({})).toContain("Describe a la persona");
  expect(await pedir({ fotoInspiracion: "nada.png" })).toContain("No se encontró la foto");
  expect(await pedir({ fotoInspiracion: await s.foto("a.png"), fotosPropias: ["a.png"], consentimiento: true })).toContain("no ambas");
  expect(await pedir({ descripcion: "Una chica de 16 años" })).toContain("personas adultas");
  expect(await pedir({ descripcion: "Mujer parecida a Shakira" })).toContain("persona real");
  expect((await s.app.request("/api/avatares/x")).status).toBe(404);
  const id = await s.crear();
  s.start();
  await s.esperar(id);
  expect(await errorDe(await s.json(`/api/avatares/${id}/otras`, { nota: "que parezca una adolescente" }))).toContain("personas adultas");
  expect(s.pedidos).toHaveLength(5);
});

it.each([
  "niña con vestido azul", "un adolescente deportista", "chico de 15", "tiene quince años", "de 16 a 25 años", "menor de edad",
  "mamá adolescente", "madre de 16 años", "aparenta 14", "estudiante de secundaria", "edad: 16", "mujer que parezca de 15", "tiktoker de 16",
  "alumna de secundaria", "hija de 12 años", "mi hija de 10 años", "chica de 16 años de Lima", "mujer de 17 pero que parezca de 20", "mujer con cara de niña",
  "parecida a su hija de 15 años", "menos de 18 años", "una vendedora niña",
])("detecta a un menor: %s", (t) => expect(problemaDePersona(t)).toContain("adultas"));
it.each([
  "mamá de dos niños", "madre de un hijo de 5 años", "vendedora con 10 años de experiencia", "treinta y cinco años", "mujer de 1.60 m, 40 años",
  "que no parezca menor de edad", "joven de 18 años", "maestra de niños", "Chico de 25", "parecida a mi clienta típica", "dueña de una tienda de ropa para bebés",
  "mujer con dos hijos adolescentes", "pediatra que atiende niños", "Doctora de niños, 45 años", "madre soltera, su hijo tiene 6 años",
  "contadora con 15 años de trayectoria", "dueña de Kids Planet, 38 años", "mujer con cara de Buena gente", "mujer de 30 años con cara de niña",
])("deja pasar a un adulto: %s", (t) => expect(problemaDePersona(t)).toBeNull());

it("si el texto deja dudas pide la edad", () => {
  for (const t of ["tiktoker de 16", "mujer con cara de niña", "chef con 12 años en la cocina"]) expect(problemaDePersona(t)).toContain("Indica la edad");
  expect(problemaDePersona("chef de 40 con 12 años en la cocina")).toBeNull();
});

it("los pedidos de imagen siempre llevan una edad adulta: la dicha o 25 años o más", async () => {
  expect(edadPedida("Mamá de un hijo de 5 años, con 20 años de experiencia, de 42 años", [])).toBe("42 años");
  const s = await montar();
  s.start();
  const id = await s.crear();
  await s.esperar(id);
  await s.json(`/api/avatares/${id}/otras`, { nota: "Mayor, de unos 50" });
  await s.esperar(id);
  await s.json(`/api/avatares/${id}/elegir`, { opcion: 6 });
  await s.esperar(id);
  expect(s.de("image").map((p) => /EDAD: ([^.,]*)/.exec(p.prompt)?.[1])).toEqual([...Array(4).fill("30 a 40 años"), ...Array(6).fill("50 años")]);
  await s.lista({ descripcion: "Pelo rizado" });
  for (const p of s.de("image").slice(10)) expect(p.prompt).toContain("EDAD: 25 años o más");
});

it("elegir otra mientras se prepara una da 409 y no gasta más", async () => {
  const s = await montar();
  s.start();
  const id = await s.crear();
  await s.esperar(id);
  const estados = [];
  for (const opcion of [1, 2, 3, 4, 1]) estados.push((await s.json(`/api/avatares/${id}/elegir`, { opcion })).status);
  expect(estados).toEqual([202, 409, 409, 409, 202]);
  expect(await s.esperar(id)).toMatchObject({ estado: "listo", elegida: 1 });
  expect(s.pedidos).toHaveLength(8);
});

it.each(["técnico", "veredicto"])("tras una preparación fallida (%s), el estado sigue a la ronda nueva", async (tipo) => {
  const s = await montar();
  s.start();
  if (tipo === "veredicto") limpiar.push(registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_COMPROBAR), () => comprobar([], false)));
  else s.espia.antes = (p) => (p.prompt.startsWith(TAREA_COMPROBAR) ? "mock-fallo-definitivo-x" : undefined);
  const { id, estado } = await s.lista();
  expect(estado).toBe("fallido");
  await s.json(`/api/avatares/${id}/otras`, { nota: "" });
  expect(await s.esperar(id)).toMatchObject({ estado: "opciones", error: null, elegida: null, recomendada: 6 });
});

it("con fotos propias, una opción que no es la misma persona se descarta con su motivo", async () => {
  const s = await montar();
  responder(TAREA_PUNTAJE, puntuar([1, 7], [2, 9, "otra_persona"], [3, 6], [4, 5]));
  s.start();
  const a = await s.esperar(await s.crear({ fotosPropias: [await s.foto("yo.png")], consentimiento: true }));
  expect(a).toMatchObject({ recomendada: 1, avisos: ["La opción 2 se descartó porque no es la misma persona de las fotos"] });
  expect(s.de("text")[0]!.prompt).toContain('"otra_persona" si no es la misma persona');
  expect((await s.json(`/api/avatares/${a.id}/elegir`, { opcion: 2 })).status).toBe(409);
});

it("un fallo del almacén no repite imágenes, ni al reintentar un trabajo ya fallido", async () => {
  const s = await montar();
  const local = s.ctx.storage.local.bind(s.ctx.storage);
  let fallos = 4;
  s.ctx.storage.local = async (key) => { if (fallos > 0) { fallos--; throw new Error("almacén caído"); } return local(key); };
  s.start();
  expect(await s.esperar(await s.crear())).toMatchObject({ estado: "opciones", avisos: [] });
  expect(s.de("image")).toHaveLength(4);

  fallos = Infinity;
  const id = await s.crear();
  expect(await s.esperar(id)).toMatchObject({ estado: "fallido", error: "almacén caído" });
  fallos = 0;
  await s.json(`/api/avatares/${id}/reintentar`, {});
  expect(await s.esperar(id)).toMatchObject({ estado: "opciones", error: null });
  expect(s.de("image")).toHaveLength(8);
});

it("un archivo dañado sí se pide otra vez", async () => {
  const s = await montar();
  const local = s.ctx.storage.local.bind(s.ctx.storage);
  let danados = 1;
  s.ctx.storage.local = async (key) => (danados-- > 0 ? import.meta.filename : local(key));
  s.start();
  expect(await s.esperar(await s.crear())).toMatchObject({ estado: "opciones", avisos: [] });
  expect(s.de("image")).toHaveLength(5);
});

it("una opción fallida o descartada no pierde las demás, y avisa", async () => {
  const s = await montar();
  responder(TAREA_PUNTAJE, puntuar([1, 7], [3, 9.5, "menor"], [4, 8]));
  s.espia.antes = (p) => (p.kind === "image" && s.de("image").indexOf(p) === 1 ? "mock-fallo-definitivo-x" : undefined);
  s.start();
  const a = await s.esperar(await s.crear());
  expect(a).toMatchObject({ estado: "opciones", recomendada: 4 });
  expect(opciones(a).map((o) => [o.numero, o.puntaje, o.recomendada])).toEqual([[1, 7, false], [4, 8, true]]);
  expect(a.avisos).toEqual([expect.stringMatching(/^La opción 2 no se pudo crear/), expect.stringMatching(/^La opción 3 se descartó porque parece menor/)]);
  expect(s.pedidos).toHaveLength(5);
  for (const [opcion, motivo] of [[2, "no llegó a revisarse"], [3, "parece menor de edad"]] as const) {
    const r = await s.json(`/api/avatares/${a.id}/elegir`, { opcion });
    expect([r.status, JSON.stringify(await r.json())]).toEqual([409, expect.stringContaining(motivo)]);
  }
});

it("un fallo pasajero repite solo la opción que falló", async () => {
  const s = await montar();
  s.espia.antes = (p) => (p.kind === "image" && s.de("image").indexOf(p) === 1 ? "mock-fallo-temporal-x" : undefined);
  s.start();
  const a = await s.esperar(await s.crear());
  expect([opciones(a).length, a.avisos, s.de("image").length]).toEqual([4, [], 5]);
});

it("falla solo si ninguna sirve, y se pueden pedir otras", async () => {
  const s = await montar();
  s.espia.antes = (p) => (p.kind === "image" ? "mock-fallo-definitivo-x" : undefined);
  s.start();
  const id = await s.crear();
  expect(await s.esperar(id)).toMatchObject({ estado: "fallido", recomendada: null, error: expect.stringContaining("ninguna opción") });
  s.espia.antes = undefined;
  await s.json(`/api/avatares/${id}/otras`, { nota: "" });
  expect(await s.esperar(id)).toMatchObject({ estado: "opciones", error: null, recomendada: 6 });

  responder(TAREA_PUNTAJE, puntuar([1, 9, "menor"], [2, 9, "menor"], [3, 9, "menor"], [4, 9, "menor"]));
  const menor = await s.crear();
  expect(await s.esperar(menor)).toMatchObject({ estado: "fallido", rondas: [{ estado: "fallida" }], error: expect.stringContaining("personas adultas") });
  // El veredicto no se repite hasta que salga bien.
  expect((await s.json(`/api/avatares/${menor}/reintentar`, {})).status).toBe(409);
  expect((await s.json(`/api/avatares/${menor}/elegir`, { opcion: 1 })).status).toBe(409);
});

it.each(["definitivo", "temporal"])("sin revisión no hay opciones (fallo %s); reintentar repite solo la revisión, también tras un reinicio", async (fallo) => {
  const dir = mkdtempSync(join(tmpdir(), "avatar-"));
  try {
    const s = await montar(dir);
    s.espia.antes = (p) => (p.kind === "text" ? `mock-fallo-${fallo}-x` : undefined);
    s.start();
    const id = await s.crear();
    expect(await s.esperar(id)).toMatchObject({
      estado: "fallido", recomendada: null, error: expect.stringContaining("No se pudieron revisar"), rondas: [{ estado: "fallida", opciones: [] }],
    });
    expect((await s.json(`/api/avatares/${id}/elegir`, { opcion: 1 })).status).toBe(409);
    expect(s.de("image")).toHaveLength(4);
    await s.cerrar();

    const b = await montar(dir);
    b.start();
    expect((await b.json(`/api/avatares/${id}/reintentar`, {})).status).toBe(202);
    const a = await b.esperar(id);
    expect(a).toMatchObject({ estado: "opciones", error: null, recomendada: 2 });
    expect(b.pedidos.map((p) => p.kind)).toEqual(["text"]);
    expect(b.pedidos[0]!.inputs!.map((i) => i.key)).toEqual(opciones(a).map((o) => o.key));
    expect((await b.json(`/api/avatares/${id}/reintentar`, {})).status).toBe(409);
    await b.cerrar();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("una opción que la revisión se saltó no se puede elegir", async () => {
  const s = await montar();
  responder(TAREA_PUNTAJE, puntuar([1, 7], [2, 8], [3, 6]));
  s.start();
  const a = await s.esperar(await s.crear());
  expect(opciones(a).map((o) => o.numero)).toEqual([1, 2, 3]);
  expect(a.avisos).toEqual(["La opción 4 se descartó porque no se pudo revisar"]);
  expect((await s.json(`/api/avatares/${a.id}/elegir`, { opcion: 4 })).status).toBe(409);
});

it("sin comprobar las referencias no queda lista; reintentar repite solo la comprobación", async () => {
  const s = await montar();
  s.espia.antes = (p) => (p.prompt.startsWith(TAREA_COMPROBAR) ? "mock-fallo-definitivo-x" : undefined);
  s.start();
  const a = await s.lista();
  expect(a).toMatchObject({ estado: "fallido", referencias: [], error: expect.stringContaining("No se pudieron revisar") });
  expect(s.servicio.listar()).toEqual([]);
  expect(() => s.servicio.persona(a.id)).toThrow("aún no está lista");
  s.espia.antes = undefined;
  await s.json(`/api/avatares/${a.id}/reintentar`, {});
  expect(await s.esperar(a.id)).toMatchObject({ estado: "listo", error: null, referencias: [{}, {}, {}] });
  expect(s.de("image")).toHaveLength(6);
});

it("si falla la comprobación de una vista corregida, tampoco queda lista ni se rehace la imagen", async () => {
  const s = await montar();
  let veces = 0;
  responder(TAREA_COMPROBAR, () => comprobar(veces++ ? [] : ["tres_cuartos"]));
  s.espia.antes = (p) => (p.prompt.startsWith(TAREA_COMPROBAR) && veces === 1 ? "mock-fallo-definitivo-x" : undefined);
  s.start();
  const a = await s.lista();
  expect(a).toMatchObject({ estado: "fallido", referencias: [] });
  s.espia.antes = undefined;
  s.servicio.elegir(a.id, a.elegida!);
  expect(await s.esperar(a.id)).toMatchObject({ estado: "listo", avisos: [], referencias: [{}, {}, {}] });
  expect(s.de("image")).toHaveLength(7);
});

it("una referencia que es otra persona se rehace una vez; si sigue mal, se quita", async () => {
  const s = await montar();
  responder(TAREA_COMPROBAR, () => comprobar(["tres_cuartos"]));
  s.start();
  const a = await s.lista();
  expect(a).toMatchObject({ estado: "listo", avisos: [expect.stringMatching(/Se quitó la referencia de tres cuartos.*La nariz es otra/)] });
  expect(a.referencias).toHaveLength(2);
  // Tope de un avatar sin fallos técnicos: 4 + 1 y luego 2 + 1 + 1 + 1.
  expect(s.pedidos).toHaveLength(10);
  expect(s.de("image")[6]!.prompt).toContain("La nariz es otra");
});

it("si las referencias parecen de un menor, esa opción ya no se puede elegir pero otra sí", async () => {
  const s = await montar();
  s.start();
  const quitar = registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_COMPROBAR), () => comprobar([], false));
  const a = await s.lista();
  quitar();
  expect(a).toMatchObject({ estado: "fallido", referencias: [], error: expect.stringContaining("menor de edad") });
  expect(() => s.servicio.persona(a.id)).toThrow("aún no está lista");
  expect((await s.json(`/api/avatares/${a.id}/reintentar`, {})).status).toBe(409);
  expect((await s.json(`/api/avatares/${a.id}/elegir`, { opcion: 2 })).status).toBe(409);
  await s.json(`/api/avatares/${a.id}/elegir`, { opcion: 3 });
  expect(await s.esperar(a.id)).toMatchObject({ estado: "listo", elegida: 3, error: null });
});

it("un reinicio conserva las imágenes terminadas y retoma la que estaba en curso", async () => {
  const dir = mkdtempSync(join(tmpdir(), "avatar-"));
  try {
    const a = await montar(dir);
    a.espia.lista = (p) => p.kind !== "image" || a.de("image").indexOf(p) !== 3;
    const id = await a.crear();
    a.start();
    const imagenes = () => (a.ctx.queue.group(grupoDe(id))[0]!.state as { imagenes: { key?: string; externalId?: string }[] } | null)?.imagenes ?? [];
    await expect.poll(() => [imagenes().filter((i) => i.key).length, imagenes().filter((i) => i.externalId).length]).toEqual([3, 4]);
    const hechas = imagenes().slice(0, 3).map((i) => i.key);
    await a.cerrar();

    const b = await montar(dir);
    b.start();
    const v = await b.esperar(id);
    expect(b.pedidos.map((p) => p.kind)).toEqual(["text"]);
    expect(opciones(v).slice(0, 3).map((o) => o.key)).toEqual(hechas);
    expect(opciones(v)).toHaveLength(4);

    b.espia.lista = (p) => p.kind !== "text" || !p.prompt.startsWith(TAREA_COMPROBAR);
    b.servicio.elegir(id, 1);
    await expect.poll(() => b.pedidos.length).toBe(4);
    await b.cerrar();

    const c = await montar(dir);
    c.start();
    expect(await c.esperar(id)).toMatchObject({ estado: "listo", referencias: [{}, {}, {}] });
    expect(c.pedidos).toEqual([]);
    await c.cerrar();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("dos personas elegidas sirven en una escena hablada y se distinguen por etiqueta", async () => {
  const s = await montar();
  s.start();
  const [a, b] = await Promise.all([s.lista(), s.lista()]);
  const personas = s.servicio.personas([a.id, b.id]);
  expect(personas.map((p) => [p.label, p.keys.length])).toEqual([["A", 3], ["B", 3]]);
  expect(() => s.servicio.personas([a.id, a.id])).toThrow("distintas");
  s.pedidos.length = 0;

  const { clips } = s.ctx.services.escenas.encolar({
    groupId: "video", prefijo: "v", aspecto: "9:16", motor: "espia", estiloVisual: "Natural", personas,
    producto: { nombre: "Licuamás", descripcion: "Vaso verde", fotos: ["vaso.png"] },
    escenas: [{ numero: 1, objetivo: "gancho", queSeVe: "Dos amigas conversan en la cocina", segundos: 3, speech: { text: "¿Ya lo probaste?", language: "es", speaker: "B" } }],
  });
  await s.ctx.queue.idle("video");
  expect(s.de("image")[0]!.inputs!.filter((i) => i.role === "person"))
    .toEqual([...s.servicio.referencias(a.id, "A"), ...s.servicio.referencias(b.id, "B")]);
  expect(s.de("video")[0]).toMatchObject({ audio: true, speech: { text: "¿Ya lo probaste?", speaker: "B" } });
  expect(s.de("video")[0]!.prompt).toContain(`Persona B: ${b.descripcion}`);
  expect(s.ctx.queue.get(clips[0]!)!.result as ResultadoClipEscena).toMatchObject({ key: expect.stringMatching(/\.mp4$/) });
});
