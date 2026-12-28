// Motor simulado: crea archivos reales con FFmpeg, sin red ni costo.
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as dormir } from "node:timers/promises";
import type { EstadoMotor, Motor, PedidoMotor, ResultadoMotor } from "../../../shared/engine.ts";
import { CALIDADES } from "../../../shared/schemas.ts";
import type { Almacen } from "../../contracts.ts";
import { crearArchivo, FORMATO } from "./archivos.ts";
import { ejemploDeEsquema } from "./esquema.ts";
import { respuestaRegistrada } from "./respuestas.ts";

const FALLO = "[[fallo]]";
const FALLO_UNA_VEZ = /\[\[fallo-una-vez:([^\]]+)\]\]/;

interface Trabajo { estado: EstadoMotor; fin: Promise<void>; corte: AbortController }

/** El almacén se pide al usarlo porque otro módulo lo asigna. */
export function crearMotorMock(almacen: () => Almacen): Motor {
  const trabajos = new Map<string, Trabajo>();
  const yaFallaron = new Set<string>();

  async function producir(pedido: PedidoMotor, signal: AbortSignal): Promise<ResultadoMotor> {
    const model = pedido.model ?? "mock";
    if (pedido.kind === "text") {
      const propia = await respuestaRegistrada(pedido);
      const json = propia ? propia.valor : ejemploDeEsquema(pedido.jsonSchema, semilla(pedido.prompt));
      return { json: JSON.parse(JSON.stringify(json)), model };
    }
    const dir = await mkdtemp(join(tmpdir(), "motor-mock-"));
    try {
      const { ext, contentType } = FORMATO[pedido.kind];
      const path = join(dir, `salida.${ext}`);
      const { duration, words } = await crearArchivo(pedido, path, signal);
      const key = almacen().nuevaClave(ext);
      await almacen().put(key, { path }, contentType);
      return { key, model, ...(duration && { duration }), ...(words && { words }) };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  function lanzar(id: string, pedido: PedidoMotor): Trabajo {
    const corte = new AbortController();
    const t: Trabajo = { estado: { status: "running" }, corte, fin: Promise.resolve() };
    if (id.startsWith("mock-fallo-definitivo-")) t.estado = { status: "failed", error: "fallo simulado", retryable: false };
    else if (id.startsWith("mock-fallo-temporal-")) t.estado = { status: "failed", error: "fallo simulado por una sola vez", retryable: true };
    else t.fin = producir(pedido, corte.signal).then(
      (result) => { t.estado = { status: "done", result }; },
      (e: Error) => { t.estado = { status: "failed", error: corte.signal.aborted ? "generación cancelada" : e.message, retryable: true }; },
    );
    trabajos.set(id, t);
    return t;
  }

  return {
    id: "mock",
    nombre: "Simulado",
    kinds: ["text", "image", "video", "voice", "music"],
    falta: () => null,
    costo: () => 0,
    calidades: () => CALIDADES,
    async start(pedido) {
      const una = FALLO_UNA_VEZ.exec(pedido.prompt)?.[1];
      let clase = "";
      if (pedido.prompt.includes(FALLO)) clase = "fallo-definitivo-";
      else if (una && !yaFallaron.has(una)) { yaFallaron.add(una); clase = "fallo-temporal-"; }
      const externalId = `mock-${clase}${randomUUID()}`;
      lanzar(externalId, pedido);
      return { externalId };
    },
    async poll(externalId, pedido) {
      if (!externalId.startsWith("mock-")) return { status: "failed", error: `no existe el pedido ${externalId}`, retryable: false };
      // Tras un reinicio la memoria está vacía; como es una simulación, se rehace con el mismo id.
      const t = trabajos.get(externalId) ?? lanzar(externalId, pedido);
      // Espera un poco para que las pruebas no dependan del intervalo entre consultas.
      const corte = new AbortController();
      await Promise.race([t.fin, dormir(1000, undefined, { signal: corte.signal }).catch(() => {})]);
      corte.abort();
      return t.estado;
    },
    async cancel(externalId) {
      const t = trabajos.get(externalId);
      t?.corte.abort();
      await t?.fin;
    },
  };
}

export const semilla = (texto: string) => createHash("sha256").update(texto).digest().readUInt32BE(0);
