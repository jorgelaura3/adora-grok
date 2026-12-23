// Cuánto costaría un trabajo antes de hacerlo y cuánto se pidió de verdad.
import type { TipoMotor } from "../../shared/engine.ts";
import type { Modulo } from "../contracts.ts";
import { crearPrevision } from "./prever.ts";
import type { Costo, Previsto, Uso } from "./tipos.ts";

export type { Costo, CostoMotor, Previsto, Rango, Uso } from "./tipos.ts";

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
    const q = {
      // Un pedido recuperado tras un corte vuelve con el mismo id: se cuenta una vez.
      anotar: ctx.db.prepare("INSERT OR IGNORE INTO usos_motor (motor, externo, grupo, tipo, usd, creado) VALUES (?, ?, ?, ?, ?, ?)"),
      sumar: ctx.db.prepare("SELECT motor, tipo, COUNT(*) AS n, SUM(usd) AS usd FROM usos_motor WHERE grupo = ? GROUP BY motor, tipo ORDER BY motor, tipo"),
      olvidar: ctx.db.prepare("DELETE FROM usos_motor WHERE grupo = ?"),
    };
    const nombreDe = (id: string) => ctx.engines.list().find((m) => m.id === id)?.nombre ?? id;
    ctx.engines.alPedir((motor, pedido, externo) => {
      const grupo = ctx.queue.grupoActual();
      if (grupo) q.anotar.run(motor.id, externo, grupo, pedido.kind, motor.costo?.(pedido) ?? null, new Date().toISOString());
    });

    ctx.services.costos = {
      prever: crearPrevision(ctx),
      calcular(previstos: Previsto[]): Costo {
        const filas = new Map<string, { motor: string; nombre: string; pedidos: { minimo: number; maximo: number }; usd: { minimo: number; maximo: number } }>();
        for (const { motor: elegido, pedido, minimo, maximo } of previstos) {
          const motor = ctx.engines.resolve(pedido.kind, elegido), precio = motor.costo?.(pedido) ?? 0;
          const f = filas.get(motor.id) ?? { motor: motor.id, nombre: motor.nombre, pedidos: { minimo: 0, maximo: 0 }, usd: { minimo: 0, maximo: 0 } };
          filas.set(motor.id, f);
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
      olvidar(grupo) { q.olvidar.run(grupo); },
    };
    ctx.app.get("/api/usos/:grupo", (c) => c.json(ctx.services.costos.uso(c.req.param("grupo"))));
  },
} satisfies Modulo;
