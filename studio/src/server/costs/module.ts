// Cuánto costaría un trabajo antes de hacerlo y cuánto se pidió de verdad.
import type { Motor, PedidoMotor, TipoMotor } from "../../shared/engine.ts";
import { CALIDAD_NORMAL, CALIDADES, conCalidad, type Calidad } from "../../shared/schemas.ts";
import { agregarColumna } from "../access/recursos.ts";
import { quien } from "../access/sesion.ts";
import { crearAnteriores } from "./anteriores.ts";
import { ErrorDefinitivo, type Modulo } from "../contracts.ts";
import { comprobarCalidad } from "../engines/registry.ts";
import { crearPrevision } from "./prever.ts";
import type { Costo, FilaDesglose, OpcionCalidad, Previsto, Rango, Uso } from "./tipos.ts";

export type { Costo, CostoMotor, Cotizacion, FilaDesglose, OpcionCalidad, Previsto, Rango, Uso } from "./tipos.ts";

const CADA: Record<TipoMotor, string> = { text: "texto", image: "imagen", video: "clip", voice: "voz", music: "canción" };
/** 0 si no cobra por pedido. Un precio que no se sabe no es cero: no se gasta a ciegas. */
function precioDe(motor: Motor, pedido: PedidoMotor): number {
  comprobarCalidad(motor, pedido);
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
const enUsd = ({ minimo, maximo }: Rango): Rango | null => (maximo ? { minimo: redondo(minimo), maximo: redondo(maximo) } : null);
const con = (previstos: Previsto[], calidad: Calidad): Previsto[] => previstos.map((p) => {
  if (p.pedido.kind !== "video") return p;
  const { calidad: _c, ...pedido } = p.pedido;
  return { ...p, pedido: { ...pedido, ...conCalidad(calidad) } };
});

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

    /** Una fila por cada resultado distinto de `fila`. */
    function agrupar<T extends object>(previstos: Previsto[], fila: (motor: Motor, pedido: PedidoMotor) => T) {
      const filas = new Map<string, T & { pedidos: Rango; usd: Rango }>();
      for (const { motor: elegido, pedido, minimo, maximo } of previstos) {
        if (!maximo && !minimo) continue;
        const motor = ctx.engines.resolve(pedido.kind, elegido), precio = precioDe(motor, pedido);
        const datos = fila(motor, pedido), clave = JSON.stringify(datos);
        const f = filas.get(clave) ?? { ...datos, pedidos: { minimo: 0, maximo: 0 }, usd: { minimo: 0, maximo: 0 } };
        filas.set(clave, f);
        f.pedidos.minimo += minimo;
        f.pedidos.maximo += maximo;
        f.usd.minimo += minimo * precio;
        f.usd.maximo += maximo * precio;
      }
      return [...filas.values()].filter((f) => f.pedidos.maximo).map((f) => ({ ...f, usd: enUsd(f.usd) }))
        .sort((a, b) => Number(!!b.usd) - Number(!!a.usd));
    }
    const cobra = (motor: Motor, pedido: PedidoMotor) => { const { id, nombre } = motor.quien?.(pedido) ?? motor; return { motor: id, nombre }; };
    const calcular = (previstos: Previsto[], calidad?: Calidad): Costo => ({ motores: agrupar(calidad ? con(previstos, calidad) : previstos, cobra) });
    const desglosar = (previstos: Previsto[]): FilaDesglose[] => agrupar(previstos, (motor, pedido) => {
      const { nombre } = cobra(motor, pedido);
      return { tipo: pedido.kind, modelo: motor.modelo?.(pedido) ?? nombre, proveedor: nombre };
    });
    const total = ({ motores }: Costo) => enUsd({
      minimo: motores.reduce((n, m) => n + (m.usd?.minimo ?? 0), 0), maximo: motores.reduce((n, m) => n + (m.usd?.maximo ?? 0), 0),
    });

    ctx.services.costos = {
      prever: crearPrevision(ctx),
      calcular,
      desglosar,
      cotizar(previstos, pedida) {
        // Lo que falla también en 720p no es por la calidad: se explica aquí.
        calcular(previstos, CALIDAD_NORMAL);
        // Sin clips no hay qué elegir.
        const calidades = !previstos.some((p) => p.pedido.kind === "video") ? [] : CALIDADES.map((id): OpcionCalidad => {
          try { return { id, usd: total(calcular(previstos, id)) }; }
          catch (e) { if (!(e instanceof ErrorDefinitivo)) throw e; return { id, usd: null, motivo: e.message }; }
        });
        const calidad = calidades.find((c) => c.id === pedida)?.motivo ? CALIDAD_NORMAL : pedida, elegidos = con(previstos, calidad);
        return { calidad, costo: calcular(elegidos), desglose: desglosar(elegidos), calidades };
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
