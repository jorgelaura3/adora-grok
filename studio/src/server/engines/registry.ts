// Registro de motores: elige uno, inicia el pedido, espera y devuelve el resultado.
import { setTimeout as dormir } from "node:timers/promises";
import { calidadesDe, type EstadoMotor, type Motor, type PedidoMotor, type TipoMotor } from "../../shared/engine.ts";
import type { Calidad } from "../../shared/schemas.ts";
import { Detencion, ErrorDefinitivo, marcarEnMarcha, type Config, type Motores, type OpcionesMotor } from "../contracts.ts";

export const NOMBRE_TIPO: Record<TipoMotor, string> = {
  text: "texto", image: "imagen", video: "video", voice: "voz", music: "música",
};
/** Al apagar, lo que se espera un pedido que ya se estaba enviando. La cola da 5 s en total. */
const ESPERA_AL_PARAR_MS = 4000;
const ULTIMA_CONSULTA_MS = 30_000;
const CONSULTAS_TRAS_ANULAR = 3;

/** Hace todos los tipos: completa a los motores que no los hagan. */
export const COMPLETO = "grokbot";
/** Solo para pruebas: nunca completa a otro motor, porque mezclaría piezas falsas con otras pagadas. */
export const SIMULADO = "mock";
export const motorPorDefecto = (env: Config["env"]) => env.MOTOR?.trim() || SIMULADO;

/** Lo que impide hacer esos tipos con ese motor, antes de gastar. Primero lo suyo y después lo de quien lo completa. */
export function comprobarMotor(motores: Pick<Motores, "list" | "resolve">, tipos: readonly TipoMotor[], motor?: string): void {
  const suyos = motores.list().find((m) => m.id === motor)?.kinds ?? [];
  for (const tipo of [...suyos, ...tipos]) motores.resolve(tipo, motor);
}
export const NOMBRE_CALIDAD: Record<Calidad, string> = { "480p": "480p", "720p": "720p", "1080p": "1080p", "2k": "2K" };
/** Un motor que no la hace la ignoraría, y se pagaría un clip que nadie pidió. */
export function comprobarCalidad(motor: Motor, pedido: PedidoMotor): void {
  if (pedido.kind !== "video" || !pedido.calidad) return;
  const hay = calidadesDe(motor, pedido);
  if (!hay.includes(pedido.calidad)) throw new ErrorDefinitivo(`Los clips ${pedido.audio ? "con personas que hablan" : "sin voz"} ${hay.length > 1 ? `llegan hasta ${NOMBRE_CALIDAD[hay.at(-1)!]}` : `solo salen en ${NOMBRE_CALIDAD[hay[0]!]}`} con lo que está elegido ahora.`);
}
/** true si ese pedido se paga o podría pagarse. */
function sePaga(motor: Motor, pedido: PedidoMotor): boolean {
  try { return !!motor.costo && motor.costo(pedido) !== 0; } catch { return true; }
}

const positivo = (v: string | undefined, porDefecto: number) => (Number(v) > 0 ? Number(v) : porDefecto);

/** Rechaza pedidos incompletos antes de gastar. */
export function validarPedido(p: PedidoMotor): void {
  const exigir = (ok: unknown, mensaje: string) => { if (!ok) throw new ErrorDefinitivo(`Pedido de ${NOMBRE_TIPO[p.kind]} no válido: ${mensaje}.`); };
  if (!Object.hasOwn(NOMBRE_TIPO, p.kind)) throw new ErrorDefinitivo(`Tipo de pedido desconocido: ${String(p.kind)}.`);
  exigir(p.prompt?.trim(), "falta el texto del pedido");
  if (p.kind === "text") exigir(p.jsonSchema && typeof p.jsonSchema === "object", "falta el esquema JSON de la respuesta");
  if (p.kind === "video" || p.kind === "music") exigir(Number.isFinite(p.seconds) && p.seconds > 0, "la duración debe ser mayor que cero");
  if (p.kind === "video" && p.speech) exigir(p.speech.text.trim(), "falta lo que dice la persona");
  if (p.kind === "voice") exigir(p.voice && p.language, "faltan la voz o el idioma");
}

export function crearMotores(config: Pick<Config, "env">): Motores {
  const motores = new Map<string, Motor>();
  const { env } = config;
  const avisos: Parameters<Motores["alPedir"]>[0][] = [];
  const cobros: Parameters<Motores["alCobrar"]>[0][] = [];
  const consultar = async (motor: Motor, id: string, pedido: PedidoMotor): Promise<EstadoMotor> => {
    const e = await motor.poll(id, pedido);
    if (e.status !== "running" && e.costo !== undefined) for (const f of cobros) try { f(id, e.costo); } catch (x) { console.warn(`No se pudo anotar lo que cobró ${motor.nombre}: ${(x as Error).message}`); }
    return e;
  };
  const avisar = (...a: Parameters<(typeof avisos)[number]>) => {
    for (const f of avisos) try { f(...a); } catch (e) { console.warn(`No se pudo anotar un pedido a ${a[0].nombre}: ${(e as Error).message}`); }
  };

  const resolve = (kind: TipoMotor, pedido?: string): Motor => {
    const id = pedido || motorPorDefecto(env);
    const elegido = motores.get(id);
    const cual = pedido ? "El motor" : "El motor por defecto";
    if (!elegido) throw new ErrorDefinitivo(`${cual} «${id}» no existe. Disponibles: ${[...motores.keys()].join(", ") || "ninguno"}.`);
    const porDefecto = motores.get(motorPorDefecto(env));
    const hallado = [elegido, porDefecto?.id === SIMULADO ? undefined : porDefecto, motores.get(COMPLETO)].find((m) => m?.kinds.includes(kind));
    if (!hallado) throw new ErrorDefinitivo(`${cual} ${elegido.nombre} no genera ${NOMBRE_TIPO[kind]}. Elige otro motor.`);
    const motor = hallado.para?.(kind) ?? hallado;
    const falta = motor.falta();
    if (falta !== null && hallado !== elegido) throw new ErrorDefinitivo(`${elegido.nombre} no genera ${NOMBRE_TIPO[kind]} y ${motor.nombre}, que lo haría, no está listo: ${falta}`);
    if (falta !== null) throw new ErrorDefinitivo(`${cual} ${motor.nombre} no está listo: ${falta}`);
    return motor;
  };

  async function run(pedido: PedidoMotor, opts: OpcionesMotor = {}) {
    validarPedido(pedido);
    const motor = resolve(pedido.kind, opts.motor);
    comprobarCalidad(motor, pedido);
    opts.signal?.throwIfAborted();

    const intervalo = positivo(env.ENGINE_POLL_MS, 3000);
    const limiteMs = positivo(env.ENGINE_TIMEOUT_MS, 20 * 60_000);
    const reloj = new AbortController();
    let alarma: NodeJS.Timeout | undefined;
    let ultimoError = "";
    /** El tiempo cuenta desde que el pedido salió: esperar cupo no se lo resta. */
    const contar = () => {
      alarma = setTimeout(() => reloj.abort(new Error(`${motor.nombre} no respondió en ${Math.round(limiteMs / 1000)} segundos.${ultimoError && ` Último error al consultar: ${ultimoError}`}`)), limiteMs);
    };
    const signal = opts.signal ? AbortSignal.any([opts.signal, reloj.signal]) : reloj.signal;
    const anular = async (id: string) => { try { await motor.cancel?.(id); } catch { /* anular es solo un intento */ } };

    const iniciar = async () => {
      clearTimeout(alarma);
      const inicio = motor.start(pedido, opts.signal);
      // Aparte de lo que espera quien llama: un pedido que sale tarde también se paga.
      void inicio.then((r) => avisar(motor, pedido, r.externalId), () => {});
      try {
        const { externalId } = await (opts.signal ? conSenal(inicio, opts.signal) : inicio);
        contar();
        opts.onStart?.(externalId);
        return externalId;
      } catch (e) {
        if (opts.signal?.reason instanceof Detencion) {
          // Se guarda el id del pedido que ya salió, para retomarlo al volver.
          const r = await Promise.race([inicio.catch(() => null), dormir(ESPERA_AL_PARAR_MS, null, { ref: false })]);
          if (r) opts.onStart?.(r.externalId);
        } else if (opts.signal?.aborted) {
          // Si el pedido llega a crearse cuando ya no lo esperamos, se anula.
          void inicio.then((r) => anular(r.externalId), () => {});
        }
        throw e;
      }
    };

    let id = opts.resumeId;
    let retomado = !!id;
    let repetido = false;
    try {
      if (id) contar(); else id = await iniciar();
      let espera = intervalo;
      for (;;) {
        let estado: EstadoMotor;
        try {
          estado = await conSenal(consultar(motor, id, pedido), signal);
          ultimoError = "";
        } catch (e) {
          // Una caída del almacén o de la red no pierde lo que ya se está generando.
          if (signal.aborted || e instanceof ErrorDefinitivo) throw e;
          ultimoError = e instanceof Error ? e.message : String(e);
          estado = { status: "running" };
        }
        if (estado.status === "done") return { ...estado.result, motor: motor.id };
        if (estado.status === "failed") {
          if (estado.retryable === false && !(retomado && estado.anulado)) throw new ErrorDefinitivo(`${motor.nombre}: ${estado.error}`);
          // Un pedido perdido se repite una vez aquí mismo: no todos los que piden tienen reintentos propios.
          const repetir = !!estado.perdido && !repetido;
          if (!retomado && !repetir) throw new Error(`${motor.nombre}: ${estado.error}`);
          repetido ||= !retomado;
          // El pedido guardado ya había fallado o se había anulado: seguir consultándolo no serviría, se pide de nuevo.
          retomado = false;
          espera = intervalo;
          id = await iniciar();
          continue;
        }
        await dormir(espera, undefined, { signal }).catch(() => signal.throwIfAborted());
        espera = Math.min(espera * 1.3, intervalo * 5);
      }
    } catch (e) {
      // Por tiempo agotado no se anula: el siguiente intento puede retomarlo con su externalId.
      // Al apagar tampoco: el trabajo se retoma cuando vuelva el servidor.
      // Si ya era un pedido retomado, se anula y se olvida: el siguiente intento hace uno nuevo.
      // Salvo que siga en marcha y se pague: otro costaría el doble, así que se detiene y decide la persona.
      if (id && retomado && reloj.signal.aborted && !opts.signal?.aborted) {
        // Pudo terminar justo antes o mientras se anulaba: ya está pagado, así que se usa. Si no se puede saber, no se olvida.
        const actual = id;
        const mirar = () => {
          // El reloj del pedido ya venció: esta consulta lleva su propio límite, por si el servicio no contesta.
          const limite = AbortSignal.timeout(Math.min(limiteMs, ULTIMA_CONSULTA_MS));
          return conSenal(consultar(motor, actual, pedido), opts.signal ? AbortSignal.any([opts.signal, limite]) : limite).catch(() => null);
        };
        let ultimo = await mirar();
        if (ultimo?.status === "failed" && ultimo.retryable === false && !ultimo.anulado) throw new ErrorDefinitivo(`${motor.nombre}: ${ultimo.error}`);
        if (ultimo?.status === "running") {
          await Promise.race([anular(id), dormir(Math.min(limiteMs, ULTIMA_CONSULTA_MS), undefined, { ref: false })]);
          // Anular puede tardar un momento en verse.
          for (let i = 0; i < CONSULTAS_TRAS_ANULAR && ultimo?.status === "running" && !opts.signal?.aborted; i++) {
            if (i) await dormir(intervalo, undefined, { signal: opts.signal }).catch(() => {});
            ultimo = await mirar();
          }
        }
        if (ultimo?.status === "done") return { ...ultimo.result, motor: motor.id };
        const sigue = ultimo?.status === "running";
        if (sigue && sePaga(motor, pedido))
          throw marcarEnMarcha(new ErrorDefinitivo(`${motor.nombre} no terminó a tiempo y no se pudo anular: el pedido sigue en marcha y no se paga otro. Reintenta más tarde para recoger su resultado.`));
        if (ultimo) {
          opts.onStart?.("");
          throw e;
        }
      }
      if (id && reloj.signal.aborted && !opts.signal?.aborted && e instanceof Error) marcarEnMarcha(e);
      if (id && opts.signal?.aborted && !(opts.signal.reason instanceof Detencion)) await anular(id);
      throw e;
    } finally {
      clearTimeout(alarma);
    }
  }

  return {
    register(motor) {
      if (motores.has(motor.id)) throw new Error(`El motor «${motor.id}» ya está registrado`);
      motores.set(motor.id, motor);
    },
    list: () => [...motores.values()],
    resolve,
    run,
    alPedir(aviso) { avisos.push(aviso); },
    alCobrar(aviso) { cobros.push(aviso); },
  };
}

/** Espera la promesa, pero termina en cuanto se dispara la señal. */
async function conSenal<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  let quitar = () => {};
  const corte = new Promise<never>((_, no) => {
    const f = () => no(signal.reason);
    if (signal.aborted) return f();
    signal.addEventListener("abort", f, { once: true });
    quitar = () => signal.removeEventListener("abort", f);
  });
  try { return await Promise.race([p, corte]); } finally { quitar(); }
}
