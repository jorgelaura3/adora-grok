// Motor Replicate: crea una predicción, la consulta y guarda el resultado. Contrato: docs/replicate.md
import type { DatabaseSync } from "node:sqlite";
import { setTimeout as dormir } from "node:timers/promises";
import type { EstadoMotor, Motor, PedidoMotor } from "../../../shared/engine.ts";
import { Detencion, ErrorDefinitivo, type Almacen, type Config } from "../../contracts.ts";
import { ArchivoInvalido, validarClip, validarImagen } from "../../scenes/medios.ts";
import { leerMedia } from "../grokbot/resultado.ts";
import { API, crearApi, definitivoSi4xx, ErrorHttp, SinRespuesta, TIEMPOS, type Tiempos } from "./api.ts";
import { descargar, EnlaceVencido, yaDescargado } from "./descarga.ts";
import { buscarModelo, idsDe, planificar, VARIABLE, type PedidoReplicate, type Plan } from "./entrada.ts";
import { buscarPerdida, crearEnvios, huellaDe, VIGENCIA_MS, type Busqueda, type Envio } from "./envios.ts";
import { precioDe, type Modelo } from "./modelos.ts";

const ID = /^[a-z0-9]{8,64}$/i;
const MAX_ARCHIVO = 100 * 1024 * 1024;
const BUSQUEDAS = 3;
/** Veces que se vuelve a leer y bajar un resultado que llegó mal. */
const LECTURAS = 3;
const INCIERTO = "Replicate pudo haber recibido el pedido, pero no se puede saber cuál es. No se repite solo para no pagarlo dos veces: míralo en https://replicate.com/predictions antes de volver a intentarlo.";
const positivo = (v: string | undefined, porDefecto: number) => (Number(v) > 0 ? Number(v) : porDefecto);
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
  /** Consultas de este proceso a cada predicción: cuántas empezaron, si hay una en marcha y cuándo acabó la última. */
  const consultas = new Map<string, { inicios: number; enMarcha: number; fin: number }>();
  const lecturasMalas = new Map<string, number>();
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

  /** Repite la búsqueda: la predicción puede tardar en aparecer. Lanza solo si nunca se pudo leer la lista. */
  async function buscar(envio: Envio): Promise<Busqueda> {
    let ultima: Busqueda | undefined, error: unknown;
    for (let i = 0; i < BUSQUEDAS; i++) {
      if (i) await dormir(tiempos.busqueda);
      try { ultima = await buscarPerdida(api, envios, envio, tiempos.consulta); } catch (e) { error = e; }
      if (typeof ultima === "object") return ultima;
    }
    if (!ultima) throw error;
    return ultima;
  }

  /**
   * Tras agotarse el tiempo dos veces, el registro olvida la predicción y pide otra. Antes de pagarla se anula
   * la anterior; si mientras tanto terminó, se devuelve para usarla.
   */
  async function abandonada(huella: string, signal?: AbortSignal): Promise<string | null> {
    // El registro consulta como mucho cada 5 intervalos: con más silencio, ya nadie la espera.
    const silencio = positivo(env.ENGINE_POLL_MS, 3000) * 6 + 200;
    for (const { id: envio, prediccion } of envios.sinTerminar(huella, positivo(env.ENGINE_TIMEOUT_MS, 20 * 60_000))) {
      envios.enCurso.add(envio);
      try {
        const c = consultas.get(prediccion);
        const inicios = c?.inicios;
        // Una consulta que quedó a medias (hasta una descarga) puede traer el resultado: se la deja acabar.
        while (c && (c.enMarcha || Date.now() < c.fin + silencio) && c.inicios === inicios)
          await dormir(Math.min(silencio, 500), undefined, { signal });
        if (c?.inicios !== inicios) continue; // otro trabajo la está esperando
        for (let i = 0; ; i++) {
          if (i) await dormir(tiempos.busqueda);
          const { status } = await api.pedir(`/predictions/${prediccion}`, {}, tiempos.consulta)
            .catch((e) => { if (e instanceof ErrorHttp && e.status === 404) return { status: "canceled" }; throw e; }) as Prediccion ?? {};
          if (status === "succeeded") return prediccion;
          if (["failed", "canceled", "aborted"].includes(String(status))) { envios.terminado(prediccion); break; }
          if (i >= BUSQUEDAS) throw new Error("sigue en marcha");
          // Puede haber terminado justo ahora: lo dirá la siguiente consulta.
          if (!i) await api.pedir(`/predictions/${prediccion}/cancel`, { method: "POST" }, tiempos.consulta).catch(() => {});
        }
      } catch (e) {
        signal?.throwIfAborted();
        if (e instanceof ErrorHttp && [401, 402, 403].includes(e.status)) throw new ErrorDefinitivo(e.message);
        throw new Error(`No se pudo anular el pedido anterior en Replicate (${prediccion}). No se crea otro para no pagar dos veces.`);
      } finally { envios.enCurso.delete(envio); }
    }
    return null;
  }

  /** Si un envío anterior igual se quedó sin respuesta, devuelve su predicción en vez de pagar otra. */
  async function recuperar(huella: string): Promise<string | null> {
    for (const envio of envios.pendientes(huella)) {
      // Reservado mientras se busca: otro pedido igual no debe quedarse con el mismo.
      envios.enCurso.add(envio.id);
      try {
        const r = envio.prediccion ? { id: envio.prediccion } : await buscar(envio);
        if (typeof r === "object") { envios.resolver(envio.id, r.id, true); return r.id; }
        envios.borrar(envio.id);
        if (r === "dudosa") throw new ErrorDefinitivo(INCIERTO);
      } catch (e) {
        if (e instanceof ErrorDefinitivo) throw e;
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
    if (signal?.reason instanceof Detencion) throw perdida;
    const r = await buscar(envio).catch(() => "ninguna" as const);
    if (typeof r === "object") return r.id;
    if (r === "ninguna") throw perdida;
    envios.borrar(envio.id);
    throw new ErrorDefinitivo(INCIERTO);
  }

  /** Ya se cobró: se vuelve a leer y bajar, pero no se genera otra vez sin que lo decida la persona. */
  function malResultado(id: string, motivo: string): EstadoMotor {
    const n = (lecturasMalas.get(id) ?? 0) + 1;
    lecturasMalas.set(id, n);
    if (n < LECTURAS) throw new Error(`Replicate: ${motivo}.`);
    return pagadaInservible(id, motivo);
  }
  function pagadaInservible(id: string, motivo: string): EstadoMotor {
    lecturasMalas.delete(id);
    envios.terminado(id);
    return fallo(`${motivo}. El pedido ${id} ya se cobró y no se repite solo; reinténtalo si quieres pagar otro.`, false);
  }

  async function terminada(id: string, p: Prediccion, pedido: PedidoReplicate): Promise<EstadoMotor> {
    const { kind } = pedido;
    const s = almacen();
    let key = await yaDescargado(s, id, kind);
    if (!key) {
      const salida = Array.isArray(p.output) ? p.output[0] : p.output;
      const vencida = p.data_removed === true || Date.now() - Date.parse(String(p.completed_at)) > VIGENCIA_MS;
      const borrada = "Replicate ya borró el resultado; solo lo guarda una hora";
      const url = typeof salida === "string" ? URL.parse(salida) : null;
      if (!url || !/^https?:$/.test(url.protocol)) return vencida ? pagadaInservible(id, borrada) : malResultado(id, "terminó sin entregar un archivo");
      const propio = url.origin === new URL(base).origin || (url.protocol === "https:" && /(^|\.)replicate\.delivery$/.test(url.hostname));
      try {
        key = await descargar(s, id, kind, url.href, propio ? { Authorization: `Bearer ${token()}` } : {}, tiempos.descarga);
      } catch (e) {
        if (!(e instanceof EnlaceVencido)) throw e;
        return vencida ? pagadaInservible(id, borrada) : malResultado(id, "el enlace del resultado no funciona");
      }
    }
    const estado = await leerMedia(s, id, key, kind);
    if (estado.status !== "done") {
      await s.delete(key);
      return malResultado(id, estado.status === "failed" ? estado.error : "el archivo no se puede leer");
    }
    // Las mismas reglas de quien lo usará: así una forma equivocada no se compra una y otra vez.
    const final = estado.result.key!;
    try {
      const signal = AbortSignal.timeout(60_000);
      if (pedido.kind === "image") await validarImagen(s, final, pedido.aspect, signal);
      else await validarClip(s, final, pedido.aspect, pedido.audio, pedido.seconds, signal);
    } catch (e) {
      if (!(e instanceof ArchivoInvalido)) throw e;
      return envios.rechazar(id) ? fallo(`${e.message} (pedido ${id})`) : pagadaInservible(id, e.message);
    }
    lecturasMalas.delete(id);
    return typeof p.model === "string" ? { ...estado, result: { ...estado.result, model: p.model } } : estado;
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
      const recuperada = await recuperar(huella) ?? await abandonada(huella, signal);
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
      const c = consultas.get(id) ?? { inicios: 0, enMarcha: 0, fin: 0 };
      consultas.set(id, c);
      c.inicios++;
      c.enMarcha++;
      try {
        const estado = await consultar(id, pedido);
        if (estado.status !== "running") envios.terminado(id);
        return estado;
      } finally { c.enMarcha--; c.fin = Date.now(); }
    },

    async cancel(id) {
      if (!ID.test(id)) return;
      await api.pedir(`/predictions/${id}/cancel`, { method: "POST" }, tiempos.consulta);
      envios.terminado(id);
    },
  };

  async function consultar(id: string, pedido: PedidoReplicate): Promise<EstadoMotor> {
    let p: Prediccion | undefined;
    try {
      p = await api.pedir(`/predictions/${id}`, {}, tiempos.consulta) as Prediccion | undefined;
    } catch (e) {
      // Los demás errores (clave, saldo, red) se lanzan: lo ya pagado sigue ahí y se vuelve a consultar.
      if (e instanceof ErrorHttp && e.status === 404) return fallo(`el pedido ${id} ya no existe en Replicate. No se repite solo porque pudo cobrarse`, false);
      throw e;
    }
    switch (p?.status) {
      case "starting": case "processing": return { status: "running" };
      case "succeeded": return terminada(id, p, pedido);
      case "canceled": return fallo("el pedido se canceló en Replicate", false);
      case "aborted": return fallo("Replicate descartó el pedido antes de empezar");
      case "failed": {
        const motivo = api.limpiar(p.error);
        return CONTENIDO_RECHAZADO.test(motivo) ? fallo(`refused: ${motivo}`, false) : fallo(motivo || "falló sin explicar el motivo");
      }
      default: throw new Error("Replicate envió un estado que no se entiende.");
    }
  }
}
