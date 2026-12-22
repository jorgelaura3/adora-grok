import { globSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import type { Config, Ctx, Modulo } from "./contracts.ts";

/** Cada carpeta con un `module.ts` se carga sola; no hay lista central que editar. */
export async function cargarModulos(): Promise<Modulo[]> {
  const files = globSync("**/module.ts", { cwd: import.meta.dirname });
  const mods = await Promise.all(files.map(async (f) => (await import(pathToFileURL(join(import.meta.dirname, f)).href)).default as Modulo));
  return mods.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

export function leerConfig(env: Record<string, string | undefined> = process.env): Config {
  return { dataDir: env.DATA_DIR || join(import.meta.dirname, "../../data"), port: Number(env.PORT || 8790), env };
}

export async function crearApp(config: Config = leerConfig()) {
  mkdirSync(config.dataDir, { recursive: true });
  const db = new DatabaseSync(join(config.dataDir, "studio.db"));
  db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const app = new Hono();
  app.onError((err, c) => {
    if (err instanceof ZodError)
      return c.json({ error: "Datos no válidos", detalles: err.issues.map((i) => ({ campo: i.path.join("."), mensaje: i.message })) }, 400);
    if (err instanceof SyntaxError) return c.json({ error: "El cuerpo debe ser JSON válido" }, 400);
    if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: "Error interno" }, 500);
  });
  // Almacén, cola y motores los asigna el módulo correspondiente en setup().
  const ctx = { app, db, config, services: {} } as Ctx;
  const mods = await cargarModulos();
  for (const m of mods) {
    if (m.schema) db.exec(m.schema);
    await m.setup(ctx);
  }
  return {
    ...ctx, app, ctx,
    start: () => ctx.queue?.start(),
    async close() {
      await ctx.queue?.stop();
      for (const m of [...mods].reverse()) await m.close?.(ctx);
      db.close();
    },
  };
}
