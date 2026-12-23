// Qué motores pueden cantar. Que un motor no puede solo se sabe cuando lo responde, así que se recuerda un tiempo.
import { ErrorDefinitivo, type Ctx } from "../contracts.ts";
import { SEGUNDOS_POR_ESCENA } from "../script/revision.ts";
import { ENTRADA, salidaDe } from "./pedido.ts";

/** Lo que se pide para el video más corto: entrada, tres escenas y la tarjeta final sin cantar. */
const CANCION_CORTA = ENTRADA + 3 * SEGUNDOS_POR_ESCENA + salidaDe([{ id: "", texto: "" }]);
const RECORDAR_MS = 24 * 3_600_000;

export const TABLA = "CREATE TABLE IF NOT EXISTS motores_sin_canto (motor TEXT PRIMARY KEY, at INTEGER NOT NULL)";

export type Disponibilidad = ReturnType<typeof crearDisponibilidad>;
export function crearDisponibilidad(ctx: Ctx) {
  const buscar = ctx.db.prepare("SELECT 1 FROM motores_sin_canto WHERE motor = ? AND at > ?");
  const anotar = ctx.db.prepare("INSERT OR REPLACE INTO motores_sin_canto (motor, at) VALUES (?, ?)");
  const olvidar = ctx.db.prepare("DELETE FROM motores_sin_canto WHERE motor = ?");
  const explicar = (id: string) => `${ctx.engines.list().find((m) => m.id === id)?.nombre ?? id} respondió que no puede crear canciones.`;
  return {
    explicar,
    /** Id del motor que cantará. Lanza ErrorDefinitivo, con un mensaje para la persona, si no hay. */
    comprobar(motor?: string, segundos = CANCION_CORTA): string {
      const { id, nombre, segundosAudio = Infinity } = ctx.engines.resolve("music", motor);
      if (segundos > segundosAudio)
        throw new ErrorDefinitivo(`${nombre} hace canciones de hasta ${segundosAudio} segundos y esta necesita unos ${segundos}. Elige otra temática u otro motor.`);
      if (buscar.get(id, Date.now() - RECORDAR_MS))
        throw new ErrorDefinitivo(`${explicar(id)} Elige otra temática u otro motor. Puedes volver a probar en un día, o antes con «Reintentar» en el video que falló.`);
      return id;
    },
    anotar(id: string) { anotar.run(id, Date.now()); },
    olvidar(id: string) { olvidar.run(id); },
  };
}
