import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { cargarCatalogo, crearCatalogo } from "../src/server/catalog/module.ts";
import { PAISES, VOCES } from "../src/shared/schemas.ts";
import { appDePrueba } from "./helpers.ts";

const V1 = ["entrevista-callejera", "gancho-fantastico", "objeto-habla", "esqueleto", "plastilina", "crochet", "documental-3d", "bloques", "mecanismo-3d", "microhistoria", "musical", "historia-musical", "clonar"];
const V2 = ["ugc-con-producto", "ugc-sin-producto", "pantalla-dividida", "moda", "app", "voz-en-off", "podcast", "dualcast", "sketch", "producto-solo", "historia-simple", "explicado", "animados", "trend"];

it("GET /api/catalog trae las 13 temáticas y los 14 formatos documentados", async () => {
  const s = await appDePrueba();
  const c = await (await s.app.request("/api/catalog")).json();
  expect(c.tematicas.map((t: { id: string }) => t.id).sort()).toEqual([...V1].sort());
  expect(c.formatos.map((f: { id: string }) => f.id).sort()).toEqual([...V2].sort());
  expect(c.opciones.estilo).toHaveLength(6);
  expect(c.opciones.gancho).toHaveLength(11);
});
it("cubre todos los países y voces, sin identificadores repetidos", () => {
  const c = cargarCatalogo();
  expect(c.paises.map((p) => p.id).sort()).toEqual([...PAISES].sort());
  expect(c.voces.map((v) => v.id).sort()).toEqual([...VOCES].sort());
  for (const lista of [c.tematicas, c.formatos, ...Object.values(c.opciones)])
    expect(new Set(lista.map((x) => x.id)).size).toBe(lista.length);
});
it("toda temática tiene relato, de gancho a oferta, salvo clonar", () => {
  for (const t of cargarCatalogo().tematicas.filter((x) => x.id !== "clonar")) {
    expect(t.estructura[0].objetivo, t.id).toBe("gancho");
    expect(t.estructura.at(-1)!.objetivo, t.id).toBe("oferta");
    expect(t.estiloVisual, t.id).not.toBe("");
  }
});
it("se agrega una temática editando solo los datos, y se rechaza una incompleta", () => {
  const dir = mkdtempSync(join(tmpdir(), "cat-"));
  try {
    cpSync(join(import.meta.dirname, "../src/server/catalog/data"), dir, { recursive: true });
    const f = join(dir, "tematicas.json");
    const lista = JSON.parse(readFileSync(f, "utf8"));
    writeFileSync(f, JSON.stringify([...lista, { ...lista[0], id: "nueva" }]));
    expect(crearCatalogo(cargarCatalogo(dir)).tematica("nueva").nombre).toBe(lista[0].nombre);
    writeFileSync(f, JSON.stringify([{ id: "mala" }]));
    expect(() => cargarCatalogo(dir)).toThrow();
  } finally { rmSync(dir, { recursive: true }); }
});
it("un identificador inexistente da un error claro", () =>
  expect(() => crearCatalogo(cargarCatalogo()).tematica("nada")).toThrow("No existe la temática «nada»."));
