import { ErrorDefinitivo, type Modulo } from "../contracts.ts";
import { generarCancion } from "./cancion.ts";
import { crearDisponibilidad, TABLA } from "./disponibilidad.ts";
import { pedidoMusica, type PedidoCancion } from "./pedido.ts";

export type { ResultadoCancion } from "./cancion.ts";
export type { PedidoCancion, Seccion } from "./pedido.ts";

export const TIPO_CANCION = "cancion.generar";

export interface ServicioCanciones {
  /** Lanza ErrorDefinitivo, con un mensaje para la persona, si el motor no puede cantar, o no tanto. No gasta nada. */
  comprobar(motor?: string, segundos?: number): void;
  /** Olvida que el motor respondió que no podía, para volver a probarlo. */
  permitir(motor?: string): void;
  /** Una sola canción para todo el video. La misma `clave` devuelve el mismo trabajo. Resultado: `ResultadoCancion`. */
  encolar(p: PedidoCancion & { groupId: string; clave: string }): string;
}
declare module "../contracts.ts" { interface Servicios { canciones: ServicioCanciones } }

export default {
  name: "music",
  order: 10,
  schema: TABLA,
  setup(ctx) {
    const disponibilidad = crearDisponibilidad(ctx);
    ctx.queue.register(TIPO_CANCION, generarCancion(ctx, disponibilidad));
    ctx.services.canciones = {
      comprobar(motor, segundos) { disponibilidad.comprobar(motor, segundos); },
      permitir(motor) {
        // El que canta puede no ser el elegido. Si no hay quien cante, lo dirá el propio trabajo.
        try { disponibilidad.olvidar(ctx.engines.resolve("music", motor).id); } catch { /* nada que olvidar */ }
      },
      encolar({ groupId, clave, ...p }) {
        if (p.secciones.length < 2) throw new ErrorDefinitivo("La canción necesita al menos una escena y el cierre.");
        pedidoMusica(ctx, p);
        return ctx.queue.enqueue({ type: TIPO_CANCION, groupId, key: `${TIPO_CANCION}:${groupId}:${clave}`, payload: p }).id;
      },
    };
  },
} satisfies Modulo;
