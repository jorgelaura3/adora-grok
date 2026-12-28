// Interfaz común de los motores de IA (Grok Bot, fal.ai, Replicate, simulado).
import { CALIDAD_NORMAL, CALIDADES, type Calidad, type Palabra } from "./schemas.ts";

export type Aspecto = "9:16" | "1:1" | "4:5" | "16:9";
export type RolEntrada = "product" | "person" | "first_frame" | "style" | "media";
/** `label` ("A", "B") distingue a las personas; el prompt usa la misma. */
export interface Entrada { role: RolEntrada; key: string; label?: string }

interface Comun { prompt: string; inputs?: Entrada[]; model?: string }
export interface PedidoTexto extends Comun { kind: "text"; jsonSchema: Record<string, unknown>; /** Solo mira algo y dice si sirve: gasta menos que un guion. */ corta?: true; /** Solo para el precio: cuántas escenas se escriben. */ escenas?: number }
export interface PedidoImagen extends Comun { kind: "image"; aspect: Aspecto }
export interface PedidoVideo extends Comun {
  kind: "video"; aspect: Aspecto; seconds: number;
  /** true = el clip trae su propio sonido (personas que hablan). */
  audio: boolean;
  /** Sin ella, 720p. */
  calidad?: Calidad;
  speech?: { text: string; language: string; voice?: string; /** `label` de quien habla. */ speaker?: string };
}
/** `prompt` es solo el texto que se lee en voz alta; `style` dice cómo leerlo (tono, acento, pausas) y no se pronuncia. */
export interface PedidoVoz extends Comun { kind: "voice"; language: string; voice: string; style?: string }
export interface PedidoMusica extends Comun { kind: "music"; seconds: number; lyrics?: string; language?: string }
export type PedidoMotor = PedidoTexto | PedidoImagen | PedidoVideo | PedidoVoz | PedidoMusica;
export type TipoMotor = PedidoMotor["kind"];

export interface ResultadoMotor {
  /** Archivo creado (todo menos texto). */
  key?: string;
  /** Respuesta de `text`, ya convertida desde JSON. */
  json?: unknown;
  duration?: number;
  words?: Palabra[];
  model?: string;
}
/** `costo`: USD que cobró de verdad, si el servicio lo dice. */
export type EstadoMotor =
  | { status: "running" }
  | { status: "done"; result: ResultadoMotor; costo?: number }
  | { status: "failed"; error: string; costo?: number; /** false = repetir no sirve */ retryable?: boolean; /** Lo anuló la persona o el estudio: retomarlo es pedir otro. */ anulado?: true; /** El servicio lo aceptó y no dio señales: se pide otra vez. */ perdido?: true };

/** El audio más largo de ese tipo que entrega un motor de una vez; undefined si no tiene tope. */
export const topeAudio = (m: Pick<Motor, "segundosAudio" | "segundosVoz">, kind: TipoMotor) =>
  (kind === "voice" ? m.segundosVoz : undefined) ?? m.segundosAudio;

/** Las calidades en que ese motor hace ese clip. */
export const calidadesDe = (m: Pick<Motor, "calidades">, p: PedidoVideo): readonly Calidad[] => m.calidades?.(p) ?? [CALIDAD_NORMAL];
/** La más parecida que se puede hacer sin pasarse de la pedida; si no hay, la menor. */
export const calidadPosible = (pedida: Calidad, admitidas: readonly Calidad[]): Calidad =>
  CALIDADES.findLast((c) => admitidas.includes(c) && CALIDADES.indexOf(c) <= CALIDADES.indexOf(pedida)) ?? CALIDADES.find((c) => admitidas.includes(c)) ?? CALIDAD_NORMAL;

export interface Motor {
  id: string;
  nombre: string;
  /** Tipos de pedido que admite. */
  kinds: readonly TipoMotor[];
  /** El audio más largo que entrega de una vez, hablado o cantado. Sin esto, no tiene tope. */
  segundosAudio?: number;
  /** Lo mismo solo para la voz, cuando su tope es otro que el de la música. */
  segundosVoz?: number;
  /** null si está listo; si no, qué falta configurar (sin valores secretos). */
  falta(): string | null;
  /** `signal` avisa que ya no se espera el pedido: no lo envíes si aún no salió.
   *  Quien llama no le pone límite de tiempo: cada motor corta sus propias llamadas de red. */
  start(pedido: PedidoMotor, signal?: AbortSignal): Promise<{ externalId: string }>;
  poll(externalId: string, pedido: PedidoMotor): Promise<EstadoMotor>;
  cancel?(externalId: string): Promise<void>;
  /** Costo estimado en USD, o null si no se conoce. Lanza ErrorDefinitivo si no admite el pedido. Sin este método, no cobra por pedido. */
  costo?(pedido: PedidoMotor): number | null;
  /** Las calidades en que hace ese clip. Sin este método, solo 720p. */
  calidades?(pedido: PedidoVideo): readonly Calidad[];
  /** Nombre del modelo que haría ese pedido, si se conoce. */
  modelo?(pedido: PedidoMotor): string | undefined;
  /** Solo en un motor que reparte su trabajo: quién hace y cobra ese pedido. */
  quien?(pedido: PedidoMotor): { id: string; nombre: string };
  /** Con qué modelo y con cuál de sus voces se leería ese pedido: si cambia, suena distinto. Sin este método cuenta solo el motor. */
  locutor?(pedido: PedidoVoz): string;
  /** Solo en un motor que reparte su trabajo: él mismo, con el nombre, los topes y lo que falta para ese tipo. */
  para?(kind: TipoMotor): Motor & { /** Quiénes hacen ese tipo. */ nombres?: string[] };
}
