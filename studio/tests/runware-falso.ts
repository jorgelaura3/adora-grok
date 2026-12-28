// Imita https://api.runware.ai/v1 y rechaza cualquier tarea que no cumpla el esquema oficial de su modelo.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import esquemas from "./fixtures/runware-esquemas.json" with { type: "json" };
import { incumple } from "./json-schema.ts";

const crearArchivos = () => {
  const dir = mkdtempSync(join(tmpdir(), "runware-"));
  const ff = (nombre: string, ...args: string[]) => {
    execFileSync("ffmpeg", ["-v", "error", ...args, join(dir, nombre)]);
    return readFileSync(join(dir, nombre));
  };
  const imagen = ["-f", "lavfi", "-i", "testsrc=s=64x112:d=1:r=10"], tono = ["-f", "lavfi", "-i", "sine=d=1"];
  const r = { png: ff("a.png", ...imagen, "-frames:v", "1"), mp4: ff("a.mp4", ...imagen, ...tono, "-pix_fmt", "yuv420p", "-shortest"), wav: ff("a.wav", ...tono), mp3: ff("a.mp3", ...tono) };
  rmSync(dir, { recursive: true, force: true });
  return r;
};
let archivos: ReturnType<typeof crearArchivos> | undefined;

type Respuesta = { status?: number; json?: unknown; texto?: string; headers?: Record<string, string> } | "colgar" | "cortar" | "cortar-tras-crear";
type Paso = "crear" | "consultar" | "archivo";
export const fallo = (code: string, message: string, extra: object = {}) => ({ errors: [{ code, message, ...extra }] });

export async function falsoRunware(respuestas: Partial<Record<Paso, Respuesta | Respuesta[]>> = {}) {
  archivos ??= crearArchivos();
  const a = archivos, tareas: any[] = [], consultas: string[] = [], claves = new Set<string | undefined>(), hechas = new Map<string, any>();
  let url = "", textoModelo = '```json\n{"titular":"Batidos donde quieras"}\n```';
  const responder = (res: ServerResponse, r: Exclude<Respuesta, string>) => void res.writeHead(r.status ?? 200, r.headers).end(r.texto ?? JSON.stringify(r.json));
  const server = createServer(async (req, res) => {
    const partes: Buffer[] = [];
    try { for await (const b of req) partes.push(b as Buffer); } catch { return; }
    const tarea = req.method === "POST" ? JSON.parse(Buffer.concat(partes).toString())[0] : undefined;
    const paso: Paso = !tarea ? "archivo" : tarea.taskType === "getResponse" ? "consultar" : "crear";
    if (paso !== "archivo") claves.add(req.headers.authorization);
    if (paso === "crear") tareas.push(tarea);
    if (paso === "consultar") consultas.push(tarea.taskUUID);
    const propia = respuestas[paso], r = Array.isArray(propia) ? propia.shift() : propia;
    if (r === "colgar") return;
    if (r === "cortar") return void res.destroy();
    if (r && r !== "cortar-tras-crear") return responder(res, r);
    if (paso === "archivo") return void res.end(a[req.url!.split(".")[1] as keyof typeof a]);
    const id = tarea.taskUUID;
    if (paso === "crear") {
      const esquema = (esquemas as Record<string, any>)[tarea.model];
      const mal = esquema ? incumple(esquema, tarea) : [`modelo desconocido ${tarea.model}`];
      // El servicio real lo exige aunque su esquema publicado no lo diga.
      if (tarea.outputFormat === "JSON" && tarea.jsonSchema?.strict !== false) mal.push("Missing required parameter: 'jsonSchema'");
      if (mal.length) return responder(res, { status: 400, json: fallo("invalidParameter", mal.join("; "), { taskUUID: id }) });
      if (hechas.has(id)) return responder(res, { status: 400, json: fallo("conflictTaskUUID", "Task UUID already in use", { taskUUID: id }) });
      hechas.set(id, tarea);
      return r === "cortar-tras-crear" ? void res.destroy() : responder(res, { json: { data: [{ taskType: tarea.taskType, taskUUID: id }] } });
    }
    const t = hechas.get(id);
    if (!t) return responder(res, { status: 400, json: fallo("taskNotFound", "Task not found", { taskUUID: id }) });
    const comun = { taskType: t.taskType, taskUUID: id, status: "success", ...(t.includeCost && { cost: 0.0123 }) };
    responder(res, { json: { data: [t.taskType === "textInference" ? { ...comun, text: textoModelo, finishReason: "stop" }
      : t.taskType === "imageInference" ? { ...comun, imageURL: `${url}/a.png` }
      : t.taskType === "videoInference" ? { ...comun, videoURL: `${url}/a.mp4` }
      : { ...comun, audioURL: `${url}/a.${t.outputFormat.toLowerCase()}` }] } });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, tareas, consultas, claves, respuestas, creadas: hechas, responderTexto(t: string) { textoModelo = t; }, cerrar() { server.closeAllConnections(); server.close(); } };
}
