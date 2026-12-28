import type { DatabaseSync } from "node:sqlite";
import { quien } from "../../access/sesion.ts";

export const ESQUEMA = `
  CREATE TABLE IF NOT EXISTS proyectos (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE, pedido_id TEXT UNIQUE, motor TEXT,
    creado TEXT NOT NULL, actualizado TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS proyectos_pasos (
    proyecto_id TEXT NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
    paso TEXT NOT NULL, contenido TEXT NOT NULL,
    PRIMARY KEY (proyecto_id, paso)
  ) WITHOUT ROWID;
`;

export interface FilaProyecto { seq: number; id: string; motor?: string; creado: string; actualizado: string }
export interface FilaPaso {
  datos: unknown; version: number; aprobado: boolean;
  /** Versiones de los pasos anteriores con que se hizo el resultado; null si aún no está entero. */
  base: string | null;
  /** Última generación: qué se pidió, desde qué versión y con qué base. */
  ejecucion: { numero: number; pedido: string; desde: number | null; base: string } | null;
  /** Parte → trabajo vigente. */
  trabajos: Record<string, string>;
  /** Parte → último trabajo ya guardado. */
  aplicados: Record<string, string>;
}
const VACIA: FilaPaso = { datos: null, version: 0, aprobado: false, base: null, ejecucion: null, trabajos: {}, aplicados: {} };

const aFila = (f: Record<string, any>): FilaProyecto => ({ seq: f.seq, id: f.id, motor: f.motor ?? undefined, creado: f.creado, actualizado: f.actualizado });

export type Tabla = ReturnType<typeof crearTabla>;
export function crearTabla(db: DatabaseSync) {
  const q = {
    crear: db.prepare("INSERT INTO proyectos (id, pedido_id, motor, creado, actualizado) VALUES (?, ?, ?, ?, ?)"),
    porId: db.prepare("SELECT * FROM proyectos WHERE id = ?"),
    porPedido: db.prepare("SELECT * FROM proyectos WHERE pedido_id = ?"),
    recientes: db.prepare("SELECT * FROM proyectos WHERE seq < :antes AND (:persona = '' OR id IN (SELECT id FROM recursos WHERE persona = :persona)) ORDER BY seq DESC LIMIT :limite"),
    tocar: db.prepare("UPDATE proyectos SET actualizado = ? WHERE id = ?"),
    sinMotor: db.prepare("SELECT id FROM proyectos WHERE motor IS NULL"),
    motor: db.prepare("UPDATE proyectos SET motor = ? WHERE id = ?"),
    borrar: db.prepare("DELETE FROM proyectos WHERE id = ?"),
    paso: db.prepare("SELECT contenido FROM proyectos_pasos WHERE proyecto_id = ? AND paso = ?"),
    guardar: db.prepare("INSERT OR REPLACE INTO proyectos_pasos (proyecto_id, paso, contenido) VALUES (?, ?, ?)"),
  };
  const uno = (f: Record<string, any> | undefined) => (f ? aFila(f) : null);
  return {
    /** Todo o nada, también dentro de otra transacción. */
    atomico<T>(fn: () => T): T {
      db.exec("SAVEPOINT proyectos");
      try {
        const r = fn();
        db.exec("RELEASE proyectos");
        return r;
      } catch (e) {
        db.exec("ROLLBACK TO proyectos; RELEASE proyectos");
        throw e;
      }
    },
    crear(id: string, pedidoId?: string, motor?: string) {
      const t = new Date().toISOString();
      q.crear.run(id, pedidoId ?? null, motor ?? null, t, t);
    },
    get: (id: string) => uno(q.porId.get(id)),
    delPedido: (pedidoId: string) => uno(q.porPedido.get(pedidoId)),
    /** Un invitado solo recorre los suyos. */
    recientes: (antes: number, limite: number) => q.recientes.all({ antes, limite, persona: quien().id }).map(aFila),
    sinMotor: () => q.sinMotor.all().map((f) => f.id as string),
    ponerMotor(id: string, motor: string) { q.motor.run(motor, id); },
    borrar(id: string) { q.borrar.run(id); },
    paso(id: string, paso: string): FilaPaso {
      const f = q.paso.get(id, paso);
      return f ? { ...VACIA, ...JSON.parse(f.contenido as string) } : structuredClone(VACIA);
    },
    guardarPaso(id: string, paso: string, fila: FilaPaso) {
      q.guardar.run(id, paso, JSON.stringify(fila));
      q.tocar.run(new Date().toISOString(), id);
    },
  };
}
