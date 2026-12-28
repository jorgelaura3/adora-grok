// Cuánto costaría un trabajo antes de hacerlo y cuánto se pidió de verdad.
import type { Motor, PedidoMotor, TipoMotor } from "../../shared/engine.ts";
import { agregarColumna } from "../access/recursos.ts";
import { quien } from "../access/sesion.ts";
import { crearAnteriores } from "./anteriores.ts";
import { ErrorDefinitivo, type Modulo } from "../contracts.ts";
import { crearPrevision } from "./prever.ts";
import type { Costo, Previsto, Uso } from "./tipos.ts";

export type { Costo, CostoMotor, Previsto, Rango, Uso } from "./tipos.ts";

const CADA: Record<TipoMotor, string> = { text: "texto", image: "imagen", video: "clip", voice: "voz", music: "canción" };
/** 0 si no cobra por pedido. Un precio que no se sabe no es cero: no se gasta a ciegas. */
function precioDe(motor: Motor, pedido: PedidoMotor): number {
  if (!motor.costo) return 0;
  let usd: number | null;
  try { usd = motor.costo(pedido); } catch (e) {
    if (e instanceof ErrorDefinitivo) throw new ErrorDefinitivo(e.message.replace(/unsupported:\s*/i, ""));
    throw e;
  }
  if (usd === null || !(usd >= 0)) throw new ErrorDefinitivo(`No se sabe cuánto cobra ${motor.nombre} por cada ${CADA[pedido.kind]}. Elige otro motor o cambia su modelo.`);
  return usd;
}
const redondo = (n: number) => Math.round(n * 1e4) / 1e4;

export default {
  name: "costos",
  order: 10,
  schema: `CREATE TABLE IF NOT EXISTS usos_motor (
    motor TEXT NOT NULL, externo TEXT NOT NULL, grupo TEXT NOT NULL, tipo TEXT NOT NULL, usd REAL, creado TEXT NOT NULL,
    PRIMARY KEY (motor, externo)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS usos_motor_grupo ON usos_motor (grupo);`,
  setup(ctx) {
    agregarColumna(ctx.db, "usos_motor", "persona", "TEXT NOT NULL DEFAULT ''");
    // `usd` es lo previsto al pedirlo; `cobrado`, lo que dijo el servicio al terminar.
    agregarColumna(ctx.db, "usos_motor", "cobrado", "REAL");
    ctx.db.exec("CREATE INDEX IF NOT EXISTS usos_motor_externo ON usos_motor (externo)");
    const q = {
      // Un pedido recuperado tras un corte vuelve con el mismo id: se cuenta una vez.
      anotar: ctx.db.prepare("INSERT OR IGNORE INTO usos_motor (motor, externo, grupo, tipo, usd, creado, persona) VALUES (?, ?, ?, ?, ?, ?, ?)"),
      sumar: ctx.db.prepare("SELECT motor, tipo, COUNT(*) AS n, SUM(COALESCE(cobrado, usd)) AS usd FROM usos_motor WHERE grupo = ? GROUP BY motor, tipo ORDER BY motor, tipo"),
      cobrar: ctx.db.prepare("UPDATE usos_motor SET cobrado = ? WHERE externo = ?"),
    };
    const nombreDe = (id: string) => ctx.engines.list().find((m) => m.id === id)?.nombre ?? id;
    ctx.engines.alPedir((motor, pedido, externo) => {
      // Fuera de un trabajo no hay grupo, pero alguien lo gastó.
      const grupo = ctx.queue.grupoActual() ?? "";
      let usd: number | null = null;
      try { usd = motor.costo?.(pedido) ?? null; } catch { /* ya salió: se cuenta aunque no se sepa su precio */ }
      q.anotar.run(motor.quien?.(pedido).id ?? motor.id, externo, grupo, pedido.kind, usd, new Date().toISOString(), quien().id);
    });
    ctx.engines.alCobrar((externo, usd) => { q.cobrar.run(usd, externo); });

    ctx.services.costos = {
      prever: crearPrevision(ctx),
      calcular(previstos: Previsto[]): Costo {
        const filas = new Map<string, { motor: string; nombre: string; pedidos: { minimo: number; maximo: number }; usd: { minimo: number; maximo: number } }>();
        for (const { motor: elegido, pedido, minimo, maximo } of previstos) {
          if (!maximo && !minimo) continue;
          const motor = ctx.engines.resolve(pedido.kind, elegido), precio = precioDe(motor, pedido);
          const { id, nombre } = motor.quien?.(pedido) ?? motor;
          const f = filas.get(id) ?? { motor: id, nombre, pedidos: { minimo: 0, maximo: 0 }, usd: { minimo: 0, maximo: 0 } };
          filas.set(id, f);
          f.pedidos.minimo += minimo;
          f.pedidos.maximo += maximo;
          f.usd.minimo += minimo * precio;
          f.usd.maximo += maximo * precio;
        }
        return {
          motores: [...filas.values()].filter((f) => f.pedidos.maximo)
            .map((f) => ({ ...f, usd: f.usd.maximo ? { minimo: redondo(f.usd.minimo), maximo: redondo(f.usd.maximo) } : null }))
            .sort((a, b) => Number(!!b.usd) - Number(!!a.usd)),
        };
      },
      uso(grupo): Uso {
        const motores: Uso["motores"] = [];
        for (const f of q.sumar.all(grupo) as { motor: string; tipo: TipoMotor; n: number; usd: number | null }[]) {
          let m = motores.find((x) => x.motor === f.motor);
          if (!m) motores.push(m = { motor: f.motor, nombre: nombreDe(f.motor), pedidos: {}, usd: null });
          m.pedidos[f.tipo] = f.n;
          if (f.usd) m.usd = redondo((m.usd ?? 0) + f.usd);
        }
        return { motores: motores.sort((a, b) => Number(!!b.usd) - Number(!!a.usd)) };
      },
      motorAnterior: crearAnteriores(ctx),
    };
    ctx.app.get("/api/usos/:grupo", (c) => c.json(ctx.services.costos.uso(c.req.param("grupo"))));
  },
} satisfies Modulo;
