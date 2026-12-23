import { existsSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { crearApp } from "./app.ts";

const envFile = join(import.meta.dirname, "../../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const studio = await crearApp();
const dist = join(import.meta.dirname, "../../dist");
if (existsSync(dist)) {
  studio.app.use("/*", serveStatic({ root: dist }));
  studio.app.get("/*", (c, next) => (c.req.path.startsWith("/api/") ? next() : serveStatic({ root: dist, path: "index.html" })(c, next)));
}
studio.start();
const server = serve({ fetch: studio.app.fetch, port: studio.config.port }, (i) => console.log(`Adora AI: http://localhost:${i.port}`));
for (const s of ["SIGINT", "SIGTERM"] as const)
  process.once(s, async () => { server.close(); await studio.close(); process.exit(0); });
