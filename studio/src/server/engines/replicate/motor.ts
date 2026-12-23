// Motor Replicate: crea una predicción, la consulta y guarda el resultado. Contrato: docs/replicate.md
import type { DatabaseSync } from "node:sqlite";
import { setTimeout as dormir } from "node:timers/promises";
import type { EstadoMotor, Motor, PedidoMotor } from "../../../shared/engine.ts";
import { Detencion, ErrorDefinitivo, type Almacen, type Config } from "../../contracts.ts";
import { leerMedia } from "../grokbot/resultado.ts";
import { API, crearApi, definitivoSi4xx, ErrorHttp, SinRespuesta, TIEMPOS, type Tiempos } from "./api.ts";
import { descargar, EnlaceVencido, yaDescargado } from "./descarga.ts";
import { buscarModelo, idsDe, planificar, VARIABLE, type PedidoReplicate, type Plan } from "./entrada.ts";
import { buscarPerdida, crearEnvios, huellaDe, VIGENCIA_MS, type Envio } from "./envios.ts";
import { precioDe, type Modelo } from "./modelos.ts";

const ID = /^[a-z0-9]{8,64}$/i;
const MAX_ARCHIVO = 100 * 1024 * 1024;
const BUSQUEDAS = 3;
const CONTENIDO_RECHAZADO = /sensitive|nsfw|moderat|safety|content polic|policy violation|prohibited content|flagged/i;

interface Prediccion { id?: unknown; status?: unknown; output?: unknown; error?: unknown; model?: unknown; data_removed?: unknown; completed_at?: unknown }
interface Dependencias {
  env: Config["env"]; db: DatabaseSync;
  /** Se pide al usarlo porque lo asigna otro módulo. */
  almacen(): Almacen;
  base?: string; tiempos?: Partial<Tiempos>;
}

export function crearMotorReplicate({ env, db, almacen, base = API, tiempos: t }: Dependencias): Motor {
  const tiempos = { ...TIEMPOS, ...t };
  const token = () => env.REPLICATE_API_TOKEN?.trim() ?? "";
  const api = crearApi(base, token, tiempos);
  const envios = crearEnvios(db);
  const fallo = (error: string, retryable = true): EstadoMotor => ({ status: "failed", error, retryable });

  function modeloDe(pedido: PedidoMotor): Modelo {
    if (pedido.kind !== "image" && pedido.kind !== "video") throw new ErrorDefinitivo("Replicate solo genera imágenes y videos.");
    const id = pedido.model?.trim() || env[VARIABLE[pedido.kind]]?.trim();
    const modelo = buscarModelo(pedido.kind, id);
    if (!modelo) throw new ErrorDefinitivo(`El modelo «${id}» no está en la lista de Replicate. Usa uno de estos: ${idsDe(pedido.kind)}.`);
    return modelo;
  }

  async function subir(key: string, urlPublica: boolean, signal?: AbortSignal): Promise<string> {
    const s = almacen();
    const info = await s.head(key);
    if (!info) throw new ErrorDefinitivo(`No existe el archivo de entrada ${key}.`);
    if (!info.contentType.startsWith("image/")) throw new ErrorDefinitivo("Replicate: unsupported: solo se pueden enviar imágenes de referencia.");
    if (urlPublica) {
      if (!s.remoto) throw new ErrorDefinitivo("Replicate: unsupported: este modelo solo acepta referencias con dirección pública. Configura R2 o elige otro modelo.");
      return s.presignGet(key);
    }
    if (info.size > MAX_ARCHIVO) throw new ErrorDefinitivo("Una de las imágenes pasa de 100 MB, el máximo de Replicate.");
    const cuerpo = new FormData();
    cuerpo.append("content", new Blob([await s.get(key) as Uint8Array<ArrayBuffer>], { type: info.contentType }), key);
    const r = await api.enviar("/files", { body: cuerpo }, { corte: signal, signal })
      .catch((e) => { signal?.throwIfAborted(); throw definitivoSi4xx(e); }) as { urls?: { get?: unknown } } | undefined;
    if (typeof r?.urls?.get !== "string") throw new Error("Replicate no confirmó la imagen subida.");
    return r.urls.get;
  }

  async function completar({ input, cuadro, referencias }: Plan, signal?: AbortSignal) {
    const [inicial, fotos] = await Promise.all([
      cuadro && subir(cuadro.key, false, signal),
      referencias && Promise.all(referencias.keys.map((k) => subir(k, referencias.urlPublica, signal))),
    ]);
    return { ...input, ...(cuadro && { [cuadro.campo]: inicial }), ...(referencias && { [referencias.campo]: fotos }) };
  }

  /** Si un envío anterior igual se quedó sin respuesta, devuelve su predicción en vez de pagar otra. */
  async function recuperar(huella: string): Promise<string | null> {
    for (const envio of envios.pendientes(huella)) {
      // Reservado mientras se busca: otro pedido igual no debe quedarse con el mismo.
      envios.enCurso.add(envio.id);
      try {
        const id = envio.prediccion ?? await buscarPerdida(api, envios, envio, tiempos.consulta);
        if (id) { envios.resolver(envio.id, id, true); return id; }
        envios.borrar(envio.id);
      } catch (e) {
        if (e instanceof ErrorHttp && [401, 402, 403].includes(e.status)) throw new ErrorDefinitivo(e.message);
        throw new Error("No se pudo comprobar si Replicate recibió el pedido anterior. No se crea otro para no pagar dos veces.");
      } finally { envios.enCurso.delete(envio.id); }
    }
    return null;
  }

  async function crear(modelo: Modelo, input: Record<string, unknown>, envio: Envio, signal?: AbortSignal): Promise<string> {
    // Ya enviado, cortar no evita el cobro: al parar solo se acorta la espera de la respuesta.
    const corte = new AbortController();
    let limite: NodeJS.Timeout | undefined;
    const alParar = () => { limite = setTimeout(() => corte.abort(), tiempos.alParar); };
    signal?.addEventListener("abort", alParar, { once: true });
    const [ruta, cuerpo] = modelo.version
      ? ["/predictions", { version: `${modelo.id}:${modelo.version}`, input }] : [`/models/${modelo.id}/predictions`, { input }];
    let perdida: Error;
    try {
      const p = await api.enviar(ruta, { headers: { "Content-Type": "application/json" }, body: JSON.stringify(cuerpo) }, { corte: corte.signal, signal }) as Prediccion | undefined;
      if (typeof p?.id === "string" && ID.test(p.id)) return p.id;
      perdida = new Error("Replicate envió una respuesta que no se entiende.");
    } catch (e) {
      const dudoso = e instanceof SinRespuesta ? e.enviado : e instanceof ErrorHttp && (e.status >= 500 || e.status === 408);
      if (!dudoso) { envios.borrar(envio.id); throw definitivoSi4xx(e); }
      perdida = e as Error;
    } finally {
      clearTimeout(limite);
      signal?.removeEventListener("abort", alParar);
    }
    // Pudo crearse. Si no aparece, el envío queda anotado y el siguiente intento vuelve a buscarla.
    for (let i = 0; i < BUSQUEDAS && !(signal?.reason instanceof Detencion); i++) {
      if (i) await dormir(tiempos.busqueda);
      const id = await buscarPerdida(api, envios, envio, tiempos.consulta).catch(() => null);
      if (id) return id;
    }
    throw perdida;
  }

  async function terminada(id: string, p: Prediccion, kind: PedidoReplicate["kind"]): Promise<EstadoMotor> {
    const s = almacen();
    let key = await yaDescargado(s, id, kind);
    if (!key) {
      const salida = Array.isArray(p.output) ? p.output[0] : p.output;
      const vencida = p.data_removed === true || Date.now() - Date.parse(String(p.completed_at)) > VIGENCIA_MS;
      const borrada = fallo("Replicate ya borró el resultado; solo lo guarda una hora. Hay que generarlo otra vez.");
      const url = typeof salida === "string" ? URL.parse(salida) : null;
      if (!url || !/^https?:$/.test(url.protocol)) return vencida ? borrada : fallo("terminó sin entregar un archivo");
      const propio = url.origin === new URL(base).origin || (url.protocol === "https:" && /(^|\.)replicate\.delivery$/.test(url.hostname));
      try {
        key = await descargar(s, id, kind, url.href, propio ? { Authorization: `Bearer ${token()}` } : {}, tiempos.descarga);
      } catch (e) {
        if (e instanceof EnlaceVencido && vencida) return borrada;
        throw e;
      }
    }
    const estado = await leerMedia(s, id, key, kind);
    return estado.status === "done" && typeof p.model === "string" ? { ...estado, result: { ...estado.result, model: p.model } } : estado;
  }

  return {
    id: "replicate",
    nombre: "Replicate",
    kinds: ["image", "video"],
    falta() {
      if (!token()) return "falta configurar REPLICATE_API_TOKEN";
      for (const kind of ["image", "video"] as const) {
        const id = env[VARIABLE[kind]]?.trim();
        if (id && !buscarModelo(kind, id)) return `${VARIABLE[kind]} no es un modelo conocido; usa uno de estos: ${idsDe(kind)}`;
      }
      return null;
    },
    costo(pedido) {
      try {
        const modelo = modeloDe(pedido);
        const { input } = planificar(modelo, pedido as PedidoReplicate);
        const cantidad = modelo.kind === "video" ? Number(input[modelo.segundos.campo]) : 1;
        return Math.round(precioDe(modelo) * cantidad * 1e5) / 1e5;
      } catch { return null; }
    },

    async start(pedido, signal) {
      const modelo = modeloDe(pedido);
      const plan = planificar(modelo, pedido as PedidoReplicate);
      const huella = huellaDe([modelo.id, pedido]);
      const recuperada = await recuperar(huella);
      if (recuperada) return { externalId: recuperada };
      signal?.throwIfAborted();
      const input = await completar(plan, signal);
      signal?.throwIfAborted();
      const envio = envios.anotar(huella, modelo.id, input);
      envios.enCurso.add(envio.id);
      try {
        const externalId = await crear(modelo, input, envio, signal);
        // Al apagar puede que nadie llegue a guardar el id: queda aquí hasta que se consulte.
        envios.resolver(envio.id, externalId, !(signal?.reason instanceof Detencion));
        return { externalId };
      } finally { envios.enCurso.delete(envio.id); }
    },

    async poll(id, pedido) {
      if (pedido.kind !== "image" && pedido.kind !== "video") return fallo("Replicate solo genera imágenes y videos.", false);
      if (!ID.test(id)) return fallo("el pedido guardado no es de Replicate");
      envios.entregado(id);
      let p: Prediccion | undefined;
      try {
        p = await api.pedir(`/predictions/${id}`, {}, tiempos.consulta) as Prediccion | undefined;
      } catch (e) {
        // Los demás errores (clave, saldo, red) se lanzan: lo ya pagado sigue ahí y se vuelve a consultar.
        if (e instanceof ErrorHttp && e.status === 404) return fallo("ese pedido ya no existe en Replicate");
        throw e;
      }
      switch (p?.status) {
        case "starting": case "processing": return { status: "running" };
        case "succeeded": return terminada(id, p, pedido.kind);
        case "canceled": return fallo("el pedido se canceló en Replicate", false);
        case "aborted": return fallo("Replicate descartó el pedido antes de empezar");
        case "failed": {
          const motivo = api.limpiar(p.error);
          return CONTENIDO_RECHAZADO.test(motivo) ? fallo(`refused: ${motivo}`, false) : fallo(motivo || "falló sin explicar el motivo");
        }
        default: throw new Error("Replicate envió un estado que no se entiende.");
      }
    },

    async cancel(id) {
      if (ID.test(id)) await api.pedir(`/predictions/${id}/cancel`, { method: "POST" }, tiempos.consulta);
    },
  };
}
