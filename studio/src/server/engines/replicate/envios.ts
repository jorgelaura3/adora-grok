// Anota cada creación antes de enviarla. Replicate no tiene claves de idempotencia: si se pierde la
// respuesta, el siguiente intento busca aquí y en la lista de predicciones antes de pagar otra vez.
import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Api } from "./api.ts";

export const ESQUEMA = `CREATE TABLE IF NOT EXISTS replicate_envios (
  id TEXT PRIMARY KEY, huella TEXT NOT NULL, modelo TEXT NOT NULL, input TEXT NOT NULL,
  creado INTEGER NOT NULL, prediccion TEXT, entregado INTEGER NOT NULL DEFAULT 0,
  terminado INTEGER NOT NULL DEFAULT 0, rechazado INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS replicate_envios_huella ON replicate_envios (huella);
CREATE INDEX IF NOT EXISTS replicate_envios_prediccion ON replicate_envios (prediccion);`;

/** Replicate borra entradas y resultados al cabo de una hora: después no hay nada que recuperar. */
export const VIGENCIA_MS = 60 * 60_000;
/** Margen por si los relojes no coinciden. */
const DESFASE_MS = 2 * 60_000;
const MAX_PAGINAS = 5;
/** Lo que se recuerda un envío para reconocer predicciones ajenas, abandonadas o rechazadas. */
const MEMORIA_MS = 24 * 60 * 60_000;

export interface Envio { id: string; modelo: string; input: string; creado: number; prediccion: string | null }
export const huellaDe = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

export function crearEnvios(db: DatabaseSync) {
  /** Los de este proceso que aún esperan respuesta: no son envíos perdidos. */
  const enCurso = new Set<string>();
  return {
    enCurso,
    /** Envíos iguales cuya respuesta no llegó a quien los pidió. */
    pendientes(huella: string): Envio[] {
      db.prepare("DELETE FROM replicate_envios WHERE creado < ?").run(Date.now() - MEMORIA_MS);
      return (db.prepare("SELECT * FROM replicate_envios WHERE huella = ? AND entregado = 0 AND creado >= ? ORDER BY creado").all(huella, Date.now() - VIGENCIA_MS) as unknown as Envio[])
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
    /** Entregados hace más de `edadMs` que nunca se vieron terminar. */
    sinTerminar: (huella: string, edadMs: number) =>
      (db.prepare("SELECT * FROM replicate_envios WHERE huella = ? AND entregado = 1 AND terminado = 0 AND creado <= ? ORDER BY creado")
        .all(huella, Date.now() - edadMs) as unknown as (Envio & { prediccion: string })[]).filter((e) => !enCurso.has(e.id)),
    terminado: (prediccion: string) => void db.prepare("UPDATE replicate_envios SET terminado = 1 WHERE prediccion = ?").run(prediccion),
    /** Anota un resultado pagado que no sirvió. Devuelve si queda un intento más para ese pedido. */
    rechazar(prediccion: string): boolean {
      db.prepare("UPDATE replicate_envios SET rechazado = 1 WHERE prediccion = ?").run(prediccion);
      const de = "huella = (SELECT huella FROM replicate_envios WHERE prediccion = ?) AND rechazado = 1";
      const { n } = db.prepare(`SELECT count(*) n FROM replicate_envios WHERE ${de}`).get(prediccion) as { n: number };
      if (n === 1) return true;
      // La cuenta empieza de nuevo por si la persona decide repetirlo.
      db.prepare(`UPDATE replicate_envios SET rechazado = 0 WHERE ${de}`).run(prediccion);
      return false;
    },
    /** Entradas de los demás envíos que esperan respuesta. */
    otrasSinRespuesta: (id: string) =>
      (db.prepare("SELECT input FROM replicate_envios WHERE prediccion IS NULL AND id <> ?").all(id) as { input: string }[]).map((e) => JSON.parse(e.input) as Record<string, unknown>),
    borrar: (id: string) => void db.prepare("DELETE FROM replicate_envios WHERE id = ?").run(id),
    conocida: (prediccion: string) => !!db.prepare("SELECT 1 FROM replicate_envios WHERE prediccion = ?").get(prediccion),
  };
}
export type Envios = ReturnType<typeof crearEnvios>;

const esEnlace = (v: unknown) => typeof v === "string" && /^(https?|data):/.test(v);
/** Todo menos los archivos. */
const sinArchivos = (input: Record<string, unknown>) =>
  Object.entries(input).filter(([, v]) => !esEnlace(v) && !(Array.isArray(v) && v.some(esEnlace)));
const archivos = (input: Record<string, unknown>) => JSON.stringify(Object.values(input).flat().filter(esEnlace).sort());

const mismoTexto = (a: Record<string, unknown>, remota: Record<string, unknown>) => sinArchivos(a).every(([k, v]) => remota[k] === v);
const misma = (a: Record<string, unknown>, remota: Record<string, unknown>) => mismoTexto(a, remota) && archivos(a) === archivos(remota);

/** `dudosa`: hay una que podría ser, pero también de otro pedido. */
export type Busqueda = { id: string } | "ninguna" | "dudosa";

/** Busca en la cuenta la predicción de un envío sin respuesta. Solo acepta la que coincide en todo, archivos incluidos. */
export async function buscarPerdida(api: Api, envios: Envios, envio: Envio, ms: number): Promise<Busqueda> {
  const input = JSON.parse(envio.input) as Record<string, unknown>;
  const candidatas: { id: string; input: Record<string, unknown> }[] = [];
  let query = `?${new URLSearchParams({ created_after: new Date(envio.creado - DESFASE_MS).toISOString() })}`;
  for (let i = 0; ; i++) {
    const pagina = (await api.pedir(`/predictions${query}`, {}, ms)) as { results?: unknown; next?: unknown } | undefined;
    if (!Array.isArray(pagina?.results)) throw new Error("Replicate envió una lista de predicciones que no se entiende.");
    for (const p of pagina.results as { id?: unknown; model?: unknown; source?: unknown; input?: Record<string, unknown> | null }[]) {
      if (typeof p?.id !== "string" || p.model !== envio.modelo || p.source === "web" || !p.input) continue;
      if (mismoTexto(input, p.input)) candidatas.push({ id: p.id, input: p.input });
    }
    // Solo se usa la consulta de `next`: el servidor es siempre el configurado.
    const siguiente = typeof pagina.next === "string" ? URL.parse(pagina.next, "https://api.replicate.com")?.search : "";
    if (!siguiente) break;
    if (i + 1 >= MAX_PAGINAS) return "dudosa";
    query = siguiente;
  }
  // Se mira al final: mientras llegaba la lista, otro envío pudo recibir su respuesta.
  const otras = envios.otrasSinRespuesta(envio.id);
  const libres = candidatas.filter((c) => !envios.conocida(c.id));
  const exactas = libres.filter((c) => misma(input, c.input));
  if (exactas.length === 1 && !otras.some((o) => misma(o, exactas[0]!.input))) return { id: exactas[0]!.id };
  // Con otros archivos solo se descarta si se sabe de quién es.
  return libres.some((c) => misma(input, c.input) || !otras.some((o) => misma(o, c.input))) ? "dudosa" : "ninguna";
}
