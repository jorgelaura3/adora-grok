import { expect, test } from "vitest";
import { EJEMPLOS } from "../src/server/ejemplos/lista.ts";
import { claveValida } from "../src/server/storage/claves.ts";
import { appDePrueba } from "./helpers.ts";

test("solo muestra los ejemplos cuyo archivo existe, también los que llegan después", async () => {
  const { app, storage } = await appDePrueba();
  const pedir = async () => ((await (await app.request("/api/ejemplos")).json()) as { id: string }[]).map((e) => e.id);
  expect(await pedir()).toEqual([]);
  await storage.put(EJEMPLOS[1]!.key, new Uint8Array(10), "video/mp4");
  expect(await pedir()).toEqual([EJEMPLOS[1]!.id]);
  await storage.put(EJEMPLOS[0]!.key, new Uint8Array(10), "video/mp4");
  expect(await pedir()).toEqual([EJEMPLOS[0]!.id, EJEMPLOS[1]!.id]);
});

test("cada ejemplo tiene una clave propia que el almacén acepta, y los videos llevan portada", () => {
  const claves = EJEMPLOS.flatMap((e) => [e.key, ...(e.portada ? [e.portada] : [])]);
  expect(claves.filter((k) => !claveValida(k))).toEqual([]);
  expect(new Set(claves).size).toBe(claves.length);
  expect(EJEMPLOS.filter((e) => e.key.endsWith(".mp4") && !e.portada)).toEqual([]);
  // Quien mira un video completo quiere saber qué modelo hizo cada parte.
  expect(EJEMPLOS.filter((e) => e.clase === "completo" && !(e.modelos?.Clips && e.modelos.Imágenes && e.modelos.Guion))).toEqual([]);
});
