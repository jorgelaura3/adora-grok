// Anota cada creación antes de enviarla. Replicate no tiene claves de idempotencia: si se pierde la
// respuesta, el siguiente intento busca aquí y en la lista de predicciones antes de pagar otra vez.
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Api } from "./api.ts";

export const ESQUEMA = `CREATE TABLE IF NOT EXISTS replicate_envios (
  id TEXT PRIMARY KEY, huella TEXT NOT NULL, modelo TEXT NOT NULL, input TEXT NOT NULL,
  creado INTEGER NOT NULL, prediccion TEXT, entregado INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS replicate_envios_huella ON replicate_envios (huella);
CREATE INDEX IF NOT EXISTS replicate_envios_prediccion ON replicate_envios (prediccion);`;

/** Replicate borra entradas y resultados al cabo de una hora: después no hay nada que recuperar. */
export const VIGENCIA_MS = 60 * 60_000;
/** Margen por si los relojes no coinciden. */
const DESFASE_MS = 2 * 60_000;
const MAX_PAGINAS = 5;

export interface Envio { id: string; modelo: string; input: string; creado: number; prediccion: string | null }
export const huellaDe = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

export function crearEnvios(db: DatabaseSync) {
  /** Los de este proceso que aún esperan respuesta: no son envíos perdidos. */
  const enCurso = new Set<string>();
  return {
    enCurso,
    /** Envíos iguales cuya respuesta no llegó a quien los pidió. */
    pendientes(huella: string): Envio[] {
      db.prepare("DELETE FROM replicate_envios WHERE creado < ?").run(Date.now() - VIGENCIA_MS);
      return (db.prepare("SELECT * FROM replicate_envios WHERE huella = ? AND entregado = 0 ORDER BY creado").all(huella) as unknown as Envio[])
        .filter((e) => !enCurso.has(e.id));
    },
    anotar(huella: string, modelo: string, input: Record<string, unknown>): Envio {
      const e = { id: randomUUID(), modelo, input: JSON.stringify(input), creado: Date.now(), prediccion: null };
      db.prepare("INSERT INTO replicate_envios (id, huella, modelo, input, creado) VALUES (?, ?, ?, ?, ?)").run(e.id, huella, modelo, e.input, e.creado);
      return e;
    },
    resolver: (id: string, prediccion: string, entregado: boolean) =>
      void db.prepare("UPDATE replicate_envios SET prediccion = ?, entregado = ? WHERE id = ?").run(prediccion, Number(entregado), id),
    entregado: (prediccion: string) =>
      void db.prepare("UPDATE replicate_envios SET entregado = 1 WHERE prediccion = ? AND entregado = 0").run(prediccion),
    borrar: (id: string) => void db.prepare("DELETE FROM replicate_envios WHERE id = ?").run(id),
    conocida: (prediccion: string) => !!db.prepare("SELECT 1 FROM replicate_envios WHERE prediccion = ?").get(prediccion),
  };
}
export type Envios = ReturnType<typeof crearEnvios>;

const esEnlace = (v: unknown) => typeof v === "string" && /^(https?|data):/.test(v);
/** Deja fuera los archivos: Replicate podría devolver sus direcciones escritas de otra forma. */
const sinArchivos = (input: Record<string, unknown>) =>
  Object.entries(input).filter(([, v]) => !esEnlace(v) && !(Array.isArray(v) && v.some(esEnlace)));
const archivos = (input: Record<string, unknown>) => JSON.stringify(Object.values(input).flat().filter(esEnlace).sort());

/** Busca en la cuenta la predicción de un envío sin respuesta; null si no llegó a crearse. */
export async function buscarPerdida(api: Api, envios: Envios, envio: Envio, ms: number): Promise<string | null> {
  const input = JSON.parse(envio.input) as Record<string, unknown>;
  const candidatas: { id: string; input: Record<string, unknown> }[] = [];
  let query = `?${new URLSearchParams({ created_after: new Date(envio.creado - DESFASE_MS).toISOString() })}`;
  for (let i = 0; i < MAX_PAGINAS; i++) {
    const pagina = (await api.pedir(`/predictions${query}`, {}, ms)) as { results?: unknown; next?: unknown } | undefined;
    if (!Array.isArray(pagina?.results)) throw new Error("Replicate envió una lista de predicciones que no se entiende.");
    for (const p of pagina.results as { id?: unknown; model?: unknown; input?: Record<string, unknown> | null }[]) {
      if (typeof p?.id !== "string" || p.model !== envio.modelo || !p.input || envios.conocida(p.id)) continue;
      if (sinArchivos(input).every(([k, v]) => p.input![k] === v)) candidatas.push({ id: p.id, input: p.input });
    }
    // Solo se usa la consulta de `next`: el servidor es siempre el configurado.
    const siguiente = typeof pagina.next === "string" ? URL.parse(pagina.next, "https://api.replicate.com")?.search : "";
    if (!siguiente) break;
    query = siguiente;
  }
  const exacta = candidatas.find((c) => archivos(c.input) === archivos(input));
  return (exacta ?? (candidatas.length === 1 ? candidatas[0] : undefined))?.id ?? null;
}
