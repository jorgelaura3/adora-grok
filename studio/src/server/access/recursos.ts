// De quién es cada cosa. Lo que no está anotado es del administrador.
import type { DatabaseSync } from "node:sqlite";
import { quien, type Persona } from "./sesion.ts";

export type TipoRecurso = "video" | "proyecto" | "persona" | "analisis" | "consulta" | "muestra" | "musica";
export const ESQUEMA = `CREATE TABLE IF NOT EXISTS recursos (
    id TEXT PRIMARY KEY, persona TEXT NOT NULL, tipo TEXT NOT NULL, titulo TEXT NOT NULL, creado TEXT NOT NULL
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS recursos_persona ON recursos (persona, tipo, creado);
  CREATE TABLE IF NOT EXISTS personas (id TEXT PRIMARY KEY, nombre TEXT NOT NULL) WITHOUT ROWID;`;

export interface ServicioRecursos {
  /** A nombre de quien lo pide. `id` es el grupo de la cola. Sigue anotado después de borrarlo, para poder cobrarlo. */
  anotar(id: string, tipo: TipoRecurso, titulo: string): void;
  /** El administrador ve todo; un invitado, solo lo suyo. */
  esVisible(id: string): boolean;
  /** Para el administrador: el nombre del invitado que lo pidió. */
  pedidoPor(id: string): string | undefined;
  conocer(p: Persona): void;
  nombreDe(persona: string): string;
}
declare module "../contracts.ts" { interface Servicios { recursos: ServicioRecursos } }

export function crearRecursos(db: DatabaseSync): ServicioRecursos {
  const q = {
    anotar: db.prepare("INSERT OR IGNORE INTO recursos (id, persona, tipo, titulo, creado) VALUES (?, ?, ?, ?, ?)"),
    dueno: db.prepare("SELECT persona FROM recursos WHERE id = ?"),
    conocer: db.prepare("INSERT INTO personas (id, nombre) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET nombre = excluded.nombre"),
    nombre: db.prepare("SELECT nombre FROM personas WHERE id = ?"),
  };
  const dueno = (id: string) => (q.dueno.get(id)?.persona as string | undefined) ?? "";
  const nombreDe = (id: string) => (id ? (q.nombre.get(id)?.nombre as string | undefined) ?? id : "Administrador");
  return {
    anotar(id, tipo, titulo) { q.anotar.run(id, quien().id, tipo, titulo, new Date().toISOString()); },
    esVisible: (id) => !quien().id || dueno(id) === quien().id,
    pedidoPor(id) { const suyo = quien().id ? "" : dueno(id); return suyo ? nombreDe(suyo) : undefined; },
    conocer({ id, nombre }) { q.conocer.run(id, nombre); },
    nombreDe,
  };
}

/** Para agregar una columna a una tabla que ya tiene datos. */
export function agregarColumna(db: DatabaseSync, tabla: string, columna: string, tipo: string) {
  if (!db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = ?").get(tabla, columna)) db.exec(`ALTER TABLE ${tabla} ADD COLUMN ${columna} ${tipo}`);
}
