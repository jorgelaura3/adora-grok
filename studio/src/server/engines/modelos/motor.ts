// Motor que no genera nada: mira la tabla de modelos y le pasa cada pedido al proveedor elegido.
import type { DatabaseSync } from "node:sqlite";
import { calidadesDe, topeAudio, type Motor, type PedidoMotor, type PedidoVideo, type PedidoVoz, type TipoMotor } from "../../../shared/engine.ts";
import { ErrorDefinitivo } from "../../contracts.ts";
import { CATALOGO, usoDe, USOS, type ModeloElegible, type Uso } from "./catalogo.ts";

export const ID_MODELOS = "modelos";
export const ESQUEMA = `CREATE TABLE IF NOT EXISTS modelos_proveedor (modelo TEXT PRIMARY KEY, proveedor TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS modelos_uso (uso TEXT PRIMARY KEY, modelo TEXT NOT NULL) WITHOUT ROWID;`;

const TIPOS: readonly TipoMotor[] = ["text", "image", "video", "voice", "music"];

export function crearTabla(db: DatabaseSync) {
  const q = {
    proveedor: db.prepare("SELECT proveedor FROM modelos_proveedor WHERE modelo = ?"),
    uso: db.prepare("SELECT modelo FROM modelos_uso WHERE uso = ?"),
    fijarProveedor: db.prepare("INSERT OR REPLACE INTO modelos_proveedor (modelo, proveedor) VALUES (?, ?)"),
    fijarUso: db.prepare("INSERT OR REPLACE INTO modelos_uso (uso, modelo) VALUES (?, ?)"),
  };
  return {
    // Lo guardado que ya no exista en el catálogo se ignora.
    proveedorDe(m: ModeloElegible): string {
      const id = (q.proveedor.get(m.id) as { proveedor: string } | undefined)?.proveedor;
      return id !== undefined && Object.hasOwn(m.proveedores, id) ? id : Object.keys(m.proveedores)[0]!;
    },
    modeloDe(uso: Uso): ModeloElegible {
      const id = (q.uso.get(uso) as { modelo: string } | undefined)?.modelo;
      return CATALOGO.find((m) => m.id === id && m.usos.includes(uso)) ?? CATALOGO.find((m) => m.id === USOS[uso].modelo)!;
    },
    fijarProveedor(modelo: string, proveedor: string) { q.fijarProveedor.run(modelo, proveedor); },
    fijarUso(uso: Uso, modelo: string) { q.fijarUso.run(uso, modelo); },
  };
}
export type Tabla = ReturnType<typeof crearTabla>;

export function crearMotorModelos(tabla: Tabla, motores: () => Motor[]): Motor {
  function motorDe(id: string): Motor {
    const m = motores().find((x) => x.id === id);
    if (!m) throw new ErrorDefinitivo(`El proveedor «${id}» de la tabla de modelos no existe.`);
    return m;
  }
  function elegido(uso: Uso) {
    const m = tabla.modeloDe(uso), proveedor = tabla.proveedorDe(m);
    return { motor: motorDe(proveedor), modelo: m.proveedores[proveedor] ?? "" };
  }
  const con = (pedido: PedidoMotor, modelo: string): PedidoMotor => (modelo ? { ...pedido, model: modelo } : pedido);
  /** El id lleva quién hace el pedido y con qué modelo: cambiar la tabla no afecta a los que ya salieron. */
  function leer(externalId: string) {
    const [, proveedor, modelo, id] = /^([^|]+)\|([^|]*)\|(.+)$/s.exec(externalId) ?? [];
    return proveedor && id ? { motor: motorDe(proveedor), modelo: modelo!, id } : null;
  }
  const usosDe = (kind: TipoMotor) => (Object.keys(USOS) as Uso[]).filter((u) => USOS[u].kind === kind);
  function falta(kinds: readonly TipoMotor[]): string | null {
    for (const uso of kinds.flatMap(usosDe)) {
      const { motor } = elegido(uso), f = motor.falta();
      if (f !== null) return `${motor.nombre}: ${f}`;
    }
    return null;
  }

  const base: Motor = {
    id: ID_MODELOS,
    nombre: "Modelos elegidos",
    kinds: TIPOS,
    falta: () => falta(TIPOS),
    quien(pedido) { const { id, nombre } = elegido(usoDe(pedido)).motor; return { id, nombre }; },
    locutor(pedido) {
      const { motor, modelo } = elegido("voice");
      return `${motor.id}:${motor.locutor?.(con(pedido, modelo) as PedidoVoz) ?? modelo}`;
    },
    costo(pedido) {
      const { motor, modelo } = elegido(usoDe(pedido));
      return motor.costo ? motor.costo(con(pedido, modelo)) : 0;
    },
    calidades(pedido) {
      const { motor, modelo } = elegido(usoDe(pedido));
      return calidadesDe(motor, con(pedido, modelo) as PedidoVideo);
    },
    modelo: (pedido) => tabla.modeloDe(usoDe(pedido)).nombre,
    async start(pedido, signal) {
      const { motor, modelo } = elegido(usoDe(pedido));
      const { externalId } = await motor.start(con(pedido, modelo), signal);
      return { externalId: `${motor.id}|${modelo}|${externalId}` };
    },
    async poll(externalId, pedido) {
      const d = leer(externalId);
      return d ? d.motor.poll(d.id, con(pedido, d.modelo)) : { status: "failed", error: "el pedido guardado no es de la tabla de modelos" };
    },
    async cancel(externalId) {
      const d = leer(externalId);
      await d?.motor.cancel?.(d.id);
    },
    para(kind) {
      const motores = [...new Set(usosDe(kind).map((u) => elegido(u).motor))];
      const topes = motores.flatMap((m) => topeAudio(m, kind) ?? []);
      return {
        ...base, falta: () => falta([kind]), nombres: motores.map((m) => m.nombre),
        ...(motores.length === 1 && { nombre: motores[0]!.nombre }),
        ...(topes.length && { segundosAudio: Math.min(...topes) }),
      };
    },
  };
  return base;
}
