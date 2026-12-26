// Videos y proyectos creados antes de guardar su motor: se averigua con cuál se hicieron.
import type { Ctx } from "../contracts.ts";
import { COMPLETO, motorPorDefecto, SIMULADO } from "../engines/registry.ts";

/** Cada motor nombra sus archivos y pedidos a su manera. */
function motorDelId(id: unknown): string | undefined {
  if (typeof id !== "string") return;
  if (/^fal-|#/.test(id)) return "fal";
  if (id.startsWith("runware-")) return "runware";
  if (id.startsWith("mock-")) return SIMULADO;
  return /^[a-z0-9]{20,64}(\.\w+)?$/i.test(id) ? "replicate" : undefined;
}

export function crearAnteriores(ctx: Ctx) {
  // Las imágenes y los clips dicen cuál se eligió: lo demás pudo hacerlo quien lo completa.
  const usado = ctx.db.prepare("SELECT motor FROM usos_motor WHERE grupo = ? AND tipo IN ('image', 'video') ORDER BY creado LIMIT 1");
  const fijar = ctx.db.prepare(`UPDATE trabajos SET payload = json_set(payload, '$.motor', ?) WHERE group_id = ? AND json_extract(payload, '$.motor') IS NULL
    AND type IN ('escena.imagen', 'escena.clip', 'voz.narracion', 'voz.escena', 'cancion.generar', 'musica.generar')`);

  function conocido(grupo: string): string | undefined {
    const u = usado.get(grupo) as { motor: string } | undefined;
    if (u) return u.motor;
    const trabajos = ctx.queue.group(grupo);
    const escrito = trabajos.map((t) => (t.payload as { motor?: string }).motor).find(Boolean);
    if (escrito) return escrito;
    for (const t of trabajos) {
      if (t.type !== "escena.imagen" && t.type !== "escena.clip") continue;
      const r = t.result as { key?: string } | null, s = t.state as { externalId?: string; porRevisar?: string } | null;
      const id = motorDelId(r?.key) ?? motorDelId(s?.externalId) ?? motorDelId(s?.porRevisar);
      if (id) return id;
    }
  }

  /** Si no usaría ya el que le toca, lo deja escrito en sus trabajos y lo devuelve. Sin saber cuál fue, nunca elige uno de pago. */
  return (grupo: string): string | undefined => {
    const motores = ctx.engines.list(), defecto = motores.find((m) => m.id === motorPorDefecto(ctx.config.env));
    if (!defecto) return;
    const antes = conocido(grupo);
    const motor = motores.some((m) => m.id === antes) ? antes! : !defecto.costo || defecto.id === SIMULADO ? defecto.id : COMPLETO;
    if (motor === defecto.id) return;
    fijar.run(motor, grupo);
    return motor;
  };
}
