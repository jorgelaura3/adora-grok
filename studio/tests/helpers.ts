import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";
import { crearApp } from "../src/server/app.ts";

const abiertos: (() => Promise<void>)[] = [];
afterEach(async () => { for (const c of abiertos.splice(0)) await c(); });

/** App aislada, sin mirar los clips salvo que se pida con `REVISAR_CLIPS`, con motor simulado y carpeta temporal que se borra al terminar. */
export async function appDePrueba(env: Record<string, string> = {}, dataDir?: string) {
  const dir = dataDir ?? mkdtempSync(join(tmpdir(), "studio-"));
  const studio = await crearApp({ dataDir: dir, port: 0, env: { MOTOR: "mock", REVISAR_CLIPS: "0", MUSICA_DIR: join(dir, "sin-musica"), ...env } });
  let cerrado = false;
  const cerrar = async () => { if (!cerrado) { cerrado = true; await studio.close(); } };
  abiertos.push(async () => { await cerrar(); if (!dataDir) rmSync(dir, { recursive: true, force: true }); });
  const json = (path: string, body: unknown, method = "POST") =>
    studio.app.request(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ...studio, dir, json, cerrar };
}
