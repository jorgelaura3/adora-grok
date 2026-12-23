// Registro de motores: elige uno, inicia el pedido, espera y devuelve el resultado.
import { setTimeout as dormir } from "node:timers/promises";
import type { EstadoMotor, Motor, PedidoMotor, TipoMotor } from "../../shared/engine.ts";
import { Detencion, ErrorDefinitivo, type Config, type Motores, type OpcionesMotor } from "../contracts.ts";

export const NOMBRE_TIPO: Record<TipoMotor, string> = {
  text: "texto", image: "imagen", video: "video", voice: "voz", music: "música",
};
/** Al apagar, lo que se espera un pedido que ya se estaba enviando. La cola da 5 s en total. */
const ESPERA_AL_PARAR_MS = 4000;
const ULTIMA_CONSULTA_MS = 30_000;

export const motorPorDefecto = (env: Config["env"]) => env.MOTOR?.trim() || "mock";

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

  const resolve = (kind: TipoMotor, pedido?: string): Motor => {
    const id = pedido || motorPorDefecto(env);
    const motor = motores.get(id);
    const cual = pedido ? "El motor" : "El motor por defecto";
    if (!motor) throw new ErrorDefinitivo(`${cual} «${id}» no existe. Disponibles: ${[...motores.keys()].join(", ") || "ninguno"}.`);
    if (!motor.kinds.includes(kind)) throw new ErrorDefinitivo(`${cual} ${motor.nombre} no genera ${NOMBRE_TIPO[kind]}. Elige otro motor.`);
    const falta = motor.falta();
    if (falta !== null) throw new ErrorDefinitivo(`${cual} ${motor.nombre} no está listo: ${falta}`);
    return motor;
  };

  async function run(pedido: PedidoMotor, opts: OpcionesMotor = {}) {
    validarPedido(pedido);
    const motor = resolve(pedido.kind, opts.motor);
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
    try {
      if (id) contar(); else id = await iniciar();
      let espera = intervalo;
      for (;;) {
        let estado: EstadoMotor;
        try {
          estado = await conSenal(motor.poll(id, pedido), signal);
          ultimoError = "";
        } catch (e) {
          // Una caída del almacén o de la red no pierde lo que ya se está generando.
          if (signal.aborted || e instanceof ErrorDefinitivo) throw e;
          ultimoError = e instanceof Error ? e.message : String(e);
          estado = { status: "running" };
        }
        if (estado.status === "done") return { ...estado.result, motor: motor.id };
        if (estado.status === "failed") {
          if (estado.retryable === false) throw new ErrorDefinitivo(`${motor.nombre}: ${estado.error}`);
          if (!retomado) throw new Error(`${motor.nombre}: ${estado.error}`);
          // El intento guardado ya había fallado: seguir consultándolo no serviría, se pide de nuevo.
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
      if (id && retomado && reloj.signal.aborted && !opts.signal?.aborted) {
        // Pudo terminar justo antes o mientras se anulaba: ya está pagado, así que se usa. Si no se puede saber, no se olvida.
        const actual = id;
        const mirar = () => {
          // El reloj del pedido ya venció: esta consulta lleva su propio límite, por si el servicio no contesta.
          const limite = AbortSignal.timeout(Math.min(limiteMs, ULTIMA_CONSULTA_MS));
          return conSenal(motor.poll(actual, pedido), opts.signal ? AbortSignal.any([opts.signal, limite]) : limite).catch(() => null);
        };
        let ultimo = await mirar();
        if (ultimo?.status === "failed" && ultimo.retryable === false) throw new ErrorDefinitivo(`${motor.nombre}: ${ultimo.error}`);
        if (ultimo?.status === "running") {
          await Promise.race([anular(id), dormir(Math.min(limiteMs, ULTIMA_CONSULTA_MS), undefined, { ref: false })]);
          ultimo = await mirar();
        }
        if (ultimo?.status === "done") return { ...ultimo.result, motor: motor.id };
        if (ultimo) opts.onStart?.("");
      }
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
