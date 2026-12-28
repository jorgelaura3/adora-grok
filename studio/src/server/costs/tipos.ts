import type { PedidoMotor, TipoMotor } from "../../shared/engine.ts";
import type { Calidad } from "../../shared/schemas.ts";
import type { Trabajo } from "../contracts.ts";

/** `minimo`: si todo sale a la primera. `maximo`: con todas las correcciones que se pueden pedir. No cuenta repetir entregas que fallan. */
export interface Rango { minimo: number; maximo: number }
export interface CostoMotor {
  motor: string; nombre: string;
  pedidos: Rango;
  /** USD aproximados; null si no cobra por pedido, como Grok Bot: ahí cada pedido es una ejecución. */
  usd: Rango | null;
}
/** Un elemento por motor que trabajaría, primero los de pago. Vacío = no hay que pedir nada. */
export interface Costo { motores: CostoMotor[] }

/** En qué se va el costo: una fila por modelo y tipo de pieza. Solo para quien puede ver los modelos. */
export interface FilaDesglose { tipo: TipoMotor; /** Sin nombre propio, el del motor. */ modelo: string; proveedor: string; pedidos: Rango; usd: Rango | null }

/** Lo mismo hecho en otra calidad. Con `motivo` no se puede elegir. `usd` es null si no se cobra por pedido. */
export interface OpcionCalidad { id: Calidad; usd: Rango | null; motivo?: string }
export interface Cotizacion { /** La de `costo` y `desglose`: la pedida o, si no se puede, 720p. */ calidad: Calidad; costo: Costo; desglose: FilaDesglose[]; calidades: OpcionCalidad[] }

/** Lo que de verdad se pidió, también lo que después falló o se anuló. */
export interface Uso { motores: { motor: string; nombre: string; pedidos: Partial<Record<TipoMotor, number>>; usd: number | null }[] }

/** Pedidos iguales que haría un trabajo. `motor` es el elegido: quién lo atiende lo decide `ctx.engines.resolve`. */
export interface Previsto extends Rango { motor?: string; pedido: PedidoMotor }

export interface ServicioCostos {
  /** Los pedidos que haría cada trabajo de la cola. Los que no usan motores no suman. */
  prever(trabajos: Trabajo[]): Previsto[];
  /** Precio según cada motor. Lanza ErrorDefinitivo si alguno no puede atender lo suyo o no se sabe cuánto cobra. */
  calcular(previstos: Previsto[], /** Con ella, todos los clips se cuentan así. */ calidad?: Calidad): Costo;
  desglosar(previstos: Previsto[]): FilaDesglose[];
  /** El costo en esa calidad, en qué se va y cuánto sería en las demás. */
  cotizar(previstos: Previsto[], calidad: Calidad): Cotizacion;
  /** `grupo` es el de la cola: el id del video, el del proyecto o `avatar-<id>`. */
  /** Se conserva al borrar el video o el proyecto: hay que poder cobrarlo. */
  uso(grupo: string): Uso;
  /** Para lo creado antes de guardar el motor: con cuál debe seguir. undefined = el de por defecto ya es el suyo. */
  motorAnterior(grupo: string): string | undefined;
}
declare module "../contracts.ts" { interface Servicios { costos: ServicioCostos } }
