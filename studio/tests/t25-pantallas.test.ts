import { afterEach, expect, it, vi } from "vitest";
import type { VistaProyecto } from "../src/server/v2/projects/tipos.ts";
import { api, nombreCampo } from "../src/web/v2/campos.ts";
import { huerfanos } from "../src/web/v2/comun.ts";

afterEach(() => { vi.unstubAllGlobals(); });

it("reconoce los borradores de algo que ya no existe, y ninguno más", () => {
  const idea = (id: string) => ({ id, texto: id, supuestos: [] });
  const pasos = (estado = "listo") => [
    { id: "estrategia", estado, datos: { supuestos: [{ id: "s1" }], dolores: [idea("d1")], deseos: [idea("e1")], objeciones: [] } },
    { id: "angulos", estado, datos: { propuestos: [{ id: "a1" }], elegidos: [] } }, { id: "guiones", estado, datos: { guiones: [{ id: "a1" }] } },
  ];
  const de = (clave: string) => ({ "estrategia.dolores": [{ id: "viejo", texto: "x" }], "estrategia.deseos": [{ id: "e1", texto: "x" }, { texto: "nueva" }] })[clave] as any;
  const vivos = ["ficha", "elegidos", "estrategia.supuesto-s1", "estrategia.deseos", "estrategia.mecanismo", "angulos.a1", "angulos.nuevo", "guiones.a1.nota", "avatar.A.nueva"];
  const sueltos = ["estrategia.supuesto-s9", "estrategia.dolores", "angulos.a9", "guiones.a9.texto"];
  const claves = [...vivos, ...sueltos];
  expect(huerfanos({ pasos: pasos() } as unknown as VistaProyecto, { claves, de }).map((x) => x.clave)).toEqual(sueltos);
  // Mientras se hace otra vez, o si todavía no hay nada, no se quita lo escrito.
  expect(huerfanos({ pasos: pasos("generando") } as unknown as VistaProyecto, { claves, de })).toEqual([]);
  expect(huerfanos({ pasos: pasos().map((x) => ({ ...x, datos: null })) } as unknown as VistaProyecto, { claves, de })).toEqual([]);
});

it("los errores usan el nombre que se ve en pantalla", async () => {
  expect(["brief.marca", "guion.escenas.1.queSeVe", "guion.cierre.llamado", "guion.copy.titulo", "dolores.0.texto", "version"].map(nombreCampo))
    .toEqual(["Marca o producto", "Escena 2, Qué se ve", "Botón", "Título de la publicación", "Molestia 1", ""]);
  vi.stubGlobal("fetch", async () => Response.json({ error: "Datos no válidos", detalles: [{ campo: "descripcion", mensaje: "Describe a una persona adulta." }, { campo: "version", mensaje: "Falta" }] }, { status: 400 }));
  await expect(api("/x")).rejects.toMatchObject({ status: 400, message: "Cómo es la persona: Describe a una persona adulta. Falta.", detalles: [] });
});
