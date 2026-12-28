import type { DatabaseSync } from "node:sqlite";
import { quien } from "../access/sesion.ts";
import type { Calidad, CierreMedida, Guion } from "../../shared/schemas.ts";
import type { FilaVideo, PedidoVideoV1 } from "./tipos.ts";

export const ESQUEMA = `
  CREATE TABLE IF NOT EXISTS videos (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE, lote TEXT NOT NULL, creado TEXT NOT NULL,
    pedido TEXT NOT NULL, guion TEXT, avisos TEXT NOT NULL DEFAULT '[]', video_key TEXT,
    cancelado INTEGER NOT NULL DEFAULT 0, progreso REAL NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS videos_lote ON videos (lote);
  CREATE TABLE IF NOT EXISTS pedidos_v1 (id TEXT PRIMARY KEY, lote TEXT NOT NULL);
`;

const aFila = (f: Record<string, any>): FilaVideo => ({
  id: f.id, seq: f.seq, lote: f.lote, creado: f.creado, pedido: JSON.parse(f.pedido),
  guion: f.guion && JSON.parse(f.guion), avisos: JSON.parse(f.avisos),
  videoKey: f.video_key, cancelado: !!f.cancelado, progreso: f.progreso,
});

export type Tabla = ReturnType<typeof crearTabla>;
export function crearTabla(db: DatabaseSync) {
  const q = {
    crear: db.prepare("INSERT INTO videos (id, lote, creado, pedido) VALUES (?, ?, ?, ?)"),
    porId: db.prepare("SELECT * FROM videos WHERE id = ?"),
    porLote: db.prepare("SELECT * FROM videos WHERE lote = ? ORDER BY seq"),
    recientes: db.prepare("SELECT * FROM videos WHERE seq < :antes AND (:persona = '' OR id IN (SELECT id FROM recursos WHERE persona = :persona)) ORDER BY seq DESC LIMIT :limite"),
    guion: db.prepare("UPDATE videos SET guion = ?, avisos = ? WHERE id = ?"),
    video: db.prepare("UPDATE videos SET video_key = ?, avisos = ? WHERE id = ?"),
    cierre: db.prepare("UPDATE videos SET pedido = json_set(pedido, '$.brief.cierre', json(?)) WHERE id = ?"),
    sinCierre: db.prepare("UPDATE videos SET pedido = json_remove(pedido, '$.brief.cierre') WHERE id = ?"),
    calidad: db.prepare("UPDATE videos SET pedido = json_set(pedido, '$.calidad', ?) WHERE id = ?"),
    cancelar: db.prepare("UPDATE videos SET cancelado = 1 WHERE id = ?"),
    reanudar: db.prepare("UPDATE videos SET cancelado = 0, progreso = 0 WHERE id = ?"),
    avanzar: db.prepare("UPDATE videos SET progreso = ? WHERE id = ?"),
    borrar: db.prepare("DELETE FROM videos WHERE id = ?"),
    pedido: db.prepare("SELECT lote FROM pedidos_v1 WHERE id = ?"),
    anotarPedido: db.prepare("INSERT OR REPLACE INTO pedidos_v1 (id, lote) VALUES (?, ?)"),
    sinMotor: db.prepare("SELECT id FROM videos WHERE json_extract(pedido, '$.motor') IS NULL"),
    motor: db.prepare("UPDATE videos SET pedido = json_set(pedido, '$.motor', ?, '$.motorDeducido', json('true')) WHERE id = ?"),
    enUso: db.prepare(`SELECT EXISTS (SELECT 1 FROM videos WHERE id <> :id AND instr(pedido, :key))
      OR EXISTS (SELECT 1 FROM trabajos WHERE group_id <> :id AND (instr(payload, :key) OR instr(result, :key))) AS si`),
  };
  return {
    /** Todo o nada, también dentro de otra transacción. */
    atomico<T>(fn: () => T): T {
      db.exec("SAVEPOINT v1");
      try {
        const r = fn();
        db.exec("RELEASE v1");
        return r;
      } catch (e) {
        db.exec("ROLLBACK TO v1; RELEASE v1");
        throw e;
      }
    },
    /** Hace los cambios, mira el resultado y los deshace. `fn` no puede esperar nada: la cola no debe llegar a verlos. */
    ensayar<T>(fn: () => T): T {
      db.exec("SAVEPOINT ensayo");
      try { return fn(); } finally { db.exec("ROLLBACK TO ensayo; RELEASE ensayo"); }
    },
    crear(id: string, lote: string, pedido: PedidoVideoV1) { q.crear.run(id, lote, new Date().toISOString(), JSON.stringify(pedido)); },
    get(id: string): FilaVideo | null { const f = q.porId.get(id); return f ? aFila(f) : null; },
    lote: (lote: string) => q.porLote.all(lote).map(aFila),
    /** Un invitado solo recorre los suyos. */
    recientes: (antes: number, limite: number) => q.recientes.all({ antes, limite, persona: quien().id }).map(aFila),
    guardarGuion(id: string, guion: Guion, avisos: string[]) { q.guion.run(JSON.stringify(guion), JSON.stringify(avisos), id); },
    /** Los avisos describen al video que se ve: cambian con él. */
    guardarVideo(id: string, key: string, avisos: string[]) { q.video.run(key, JSON.stringify(avisos), id); },
    guardarCierre(id: string, cierre?: CierreMedida) { if (cierre) q.cierre.run(JSON.stringify(cierre), id); else q.sinCierre.run(id); },
    guardarCalidad(id: string, calidad: Calidad) { q.calidad.run(calidad, id); },
    cancelar(id: string) { q.cancelar.run(id); },
    /** Empieza otra pasada: el progreso puede volver a contar desde menos. */
    reanudar(id: string) { q.reanudar.run(id); },
    avanzar(id: string, progreso: number) { q.avanzar.run(progreso, id); },
    sinMotor: () => q.sinMotor.all().map((f) => f.id as string),
    /** El de un video que no lo tenía guardado. */
    deducirMotor(id: string, motor: string) { q.motor.run(motor, id); },
    borrar(id: string) { q.borrar.run(id); },
    /** Los videos del lote que creó ese pedido, si alguno sigue existiendo. */
    delPedido(pedidoId: string): FilaVideo[] {
      const f = q.pedido.get(pedidoId);
      return f ? q.porLote.all(f.lote as string).map(aFila) : [];
    },
    anotarPedido(pedidoId: string, lote: string) { q.anotarPedido.run(pedidoId, lote); },
    /** true si otro video o trabajo nombra el archivo. */
    enUsoPorOtro: (id: string, key: string) => !!q.enUso.get({ id, key })!.si,
  };
}
