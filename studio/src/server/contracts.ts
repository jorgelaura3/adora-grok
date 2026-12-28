// Servicios que cada módulo recibe. Un módulo puede ampliar `Servicios` con `declare module`.
import type { DatabaseSync } from "node:sqlite";
import type { Hono } from "hono";
import type { Motor, PedidoMotor, ResultadoMotor, TipoMotor } from "../shared/engine.ts";

export interface Config {
  dataDir: string;
  port: number;
  env: Record<string, string | undefined>;
}

export interface ArchivoInfo { key: string; size: number; contentType: string }
export interface Almacen {
  /** true si las URLs firmadas son accesibles desde internet (R2). */
  remoto: boolean;
  put(key: string, data: Uint8Array | { path: string }, contentType: string): Promise<ArchivoInfo>;
  head(key: string): Promise<ArchivoInfo | null>;
  get(key: string): Promise<Uint8Array>;
  /** Ruta local para FFmpeg; descarga a caché si hace falta. No modificar el archivo. */
  local(key: string): Promise<string>;
  delete(key: string): Promise<void>;
  presignPut(key: string, contentType: string, expiresSec?: number): Promise<string>;
  presignGet(key: string, expiresSec?: number): Promise<string>;
  /** Clave nueva y única con esa extensión. */
  nuevaClave(ext: string): string;
}

export type EstadoTrabajo = "pendiente" | "corriendo" | "listo" | "fallido" | "cancelado";
export interface Trabajo<P = unknown, R = unknown> {
  id: string; type: string; groupId: string; payload: P;
  status: EstadoTrabajo; attempts: number; maxAttempts: number;
  progress: number; stage: string; result: R | null; error: string | null;
  /** Dato guardado por el manejador; sobrevive a un reinicio (p. ej. externalId). */
  state: unknown;
  createdAt: string; updatedAt: string;
}
export interface NuevoTrabajo {
  type: string; payload: unknown; groupId: string;
  /** Mismo valor = mismo trabajo. */
  key?: string;
  dependsOn?: string[]; maxAttempts?: number;
  /** No lo ejecuta nadie: queda pendiente, también tras un reinicio, hasta que se llame a `completar`. */
  aMano?: boolean;
}
export interface ContextoTrabajo {
  job: Trabajo; signal: AbortSignal;
  progress(value: number, stage?: string): void;
  save(state: unknown): void;
}
export interface Cola {
  register(type: string, handler: (payload: any, ctx: ContextoTrabajo) => Promise<unknown>, opts?: { concurrency?: number }): void;
  enqueue(job: NuevoTrabajo): Trabajo;
  get(id: string): Trabajo | null;
  group(groupId: string): Trabajo[];
  /** Con `ids`, solo esos trabajos y los que dependen de ellos. */
  cancelGroup(groupId: string, ids?: string[]): void;
  retry(id: string): void;
  /** Da por hecho un trabajo `aMano` pendiente; lo que esperaba por él sigue. */
  completar(id: string): void;
  /** Grupo del trabajo desde el que se llama; null fuera de un trabajo. */
  grupoActual(): string | null;
  /** Espera a que el grupo quede sin trabajos activos. */
  idle(groupId: string, timeoutMs?: number): Promise<Trabajo[]>;
  start(): void;
  stop(): Promise<void>;
}
/** Motivo de aborto al apagar: el trabajo externo sigue y se retoma al volver. */
export class Detencion extends Error {}
/** Error que no se arregla repitiendo. */
export class ErrorDefinitivo extends Error {}
/**
 * El pedido externo sigue vivo y quizá ya está pagado. Si el trabajo falla con un error marcado así,
 * la cola conserva su `state` para que un reintento manual lo retome.
 */
export const marcarEnMarcha = <E extends Error>(e: E): E => Object.assign(e, { pedidoEnMarcha: true });
export const sigueEnMarcha = (e: unknown): boolean => e instanceof Error && (e as { pedidoEnMarcha?: boolean }).pedidoEnMarcha === true;

export interface OpcionesMotor {
  motor?: string; signal?: AbortSignal;
  /** Para continuar tras un reinicio sin generar otra vez. */
  resumeId?: string;
  /** Guarda el id para `resumeId`. Llega vacío cuando el pedido retomado ya no sirve y hay que olvidarlo. */
  onStart?(externalId: string): void;
}
export interface Motores {
  register(motor: Motor): void;
  list(): Motor[];
  /** El motor pedido; lo que ese no hace lo hace el de por defecto o, si tampoco puede, Grok Bot. Nunca el simulado. Lanza ErrorDefinitivo si no hay. */
  resolve(kind: TipoMotor, motor?: string): Motor;
  /** Inicia, espera y devuelve el resultado. */
  run(pedido: PedidoMotor, opts?: OpcionesMotor): Promise<ResultadoMotor & { motor: string }>;
  /** Avisa de cada pedido que salió, aunque después falle o se anule. No de los que se retoman. */
  alPedir(aviso: (motor: Motor, pedido: PedidoMotor, externalId: string) => void): void;
  /** Avisa de lo que cobró un pedido, si el servicio lo dice. */
  alCobrar(aviso: (externalId: string, usd: number) => void): void;
}

/** Se amplía desde cada módulo: declare module "../contracts.ts" { interface Servicios { … } } */
export interface Servicios {}

export interface Ctx {
  app: Hono; db: DatabaseSync; config: Config;
  storage: Almacen; queue: Cola; engines: Motores;
  services: Servicios;
}
export interface Modulo {
  name: string;
  /** Orden de carga: 0 almacén, 1 cola, 2 motores, 10 servicios, 20 procesos. */
  order: number;
  /** SQL idempotente (CREATE TABLE IF NOT EXISTS …). */
  schema?: string;
  setup(ctx: Ctx): void | Promise<void>;
  close?(ctx: Ctx): void | Promise<void>;
}
