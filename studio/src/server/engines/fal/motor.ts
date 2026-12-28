// Motor fal.ai: envía a la cola, consulta y descarga el resultado. Reglas y fuentes: docs/fal.md
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { EstadoMotor, Motor, PedidoImagen, PedidoMotor, PedidoVideo } from "../../../shared/engine.ts";
import { CALIDADES } from "../../../shared/schemas.ts";
import { ErrorDefinitivo, type Almacen, type Config } from "../../contracts.ts";
import { ArchivoInvalido, validarClip, validarImagen } from "../../scenes/medios.ts";
import { leerMedia } from "../grokbot/resultado.ts";
import { errorDeCuenta, errorDelModelo, esFinal, motivo } from "./errores.ts";
import { crear, EnvioIncierto, llamar, NoEnviado, type Respuesta } from "./http.ts";
import { ajustarSegundos, costoDe, MODELOS, type Foto, type Modelo } from "./modelos.ts";

const MB = 1024 * 1024;
/** fal.ai rechaza cuerpos de más de 64 MiB. */
const MAX_CUERPO = 64 * MB;
const MAX_RESULTADO = 500 * MB;
/** Consultas seguidas en las que falta el pedido o su archivo antes de darlo por perdido. */
const MAX_AUSENCIAS = 5;
/** El pedido puede esperar turno: las direcciones firmadas deben seguir sirviendo cuando empiece. */
const VENCE_ENTRADA_SEG = 24 * 3600;
const VENCE_ENVIO_MS = 24 * 3600_000;
const ID = /^[A-Za-z0-9_-]{8,100}$/;
const EXTERNO = /^((?:[\w.-]+\/)[\w.-]+)(?:\/[\w./-]+)?#([A-Za-z0-9_-]{8,100})$/;
const SALIDA = { image: { ext: "png", tipo: "image/png" }, video: { ext: "mp4", tipo: "video/mp4" } } as const;
const VARIABLE = { image: "FAL_MODEL_IMAGE", video: "FAL_MODEL_VIDEO" } as const;
const INCIERTO = "fal.ai pudo haber recibido el pedido, pero su respuesta se perdió. No se repite solo para no pagarlo dos veces: míralo en https://fal.ai/dashboard antes de volver a intentarlo.";

type PedidoFal = PedidoImagen | PedidoVideo;
const noAdmitido = (m: string) => new ErrorDefinitivo(`fal.ai: unsupported: ${m}`);

export const ESQUEMA = `
CREATE TABLE IF NOT EXISTS fal_envios (
  id TEXT PRIMARY KEY,
  proceso TEXT NOT NULL,
  huella TEXT NOT NULL,
  external_id TEXT,
  at INTEGER NOT NULL
);`;

interface Dependencias {
  env: Config["env"];
  db: DatabaseSync;
  /** Se pide al usarlo porque lo asigna otro módulo. */
  almacen(): Almacen;
  /** Solo para pruebas. */
  url?: string;
  esperas?: { crear?: number; consultar?: number; descargar?: number };
}

export function crearMotorFal({ env, db, almacen, url = "https://queue.fal.run", esperas = {} }: Dependencias): Motor {
  const espera = { crear: 180_000, consultar: 30_000, descargar: 300_000, ...esperas };
  const clave = () => env.FAL_KEY!.trim();

  // Anota cada envío antes de hacerlo: si el servidor se cae a mitad, al volver no se paga otra vez.
  const proceso = randomUUID();
  const sql = {
    anotar: db.prepare("INSERT INTO fal_envios (id, proceso, huella, at) VALUES (?, ?, ?, ?)"),
    completar: db.prepare("UPDATE fal_envios SET external_id = ? WHERE id = ?"),
    borrar: db.prepare("DELETE FROM fal_envios WHERE id = ?"),
    guardado: db.prepare("DELETE FROM fal_envios WHERE external_id = ?"),
    adoptar: db.prepare("UPDATE fal_envios SET proceso = ? WHERE id = ?"),
    pendiente: db.prepare("SELECT id, external_id FROM fal_envios WHERE huella = ? AND proceso <> ? ORDER BY at LIMIT 1"),
  };
  db.prepare("DELETE FROM fal_envios WHERE at < ?").run(Date.now() - VENCE_ENVIO_MS);

  const ausencias = new Map<string, number>();
  /** Puede ser pasajero, así que se vuelve a consultar. Si sigue igual termina, sin generarlo ni pagarlo de nuevo. */
  function ausente(externalId: string, error: string): EstadoMotor {
    const n = (ausencias.get(externalId) ?? 0) + 1;
    if (n < MAX_AUSENCIAS) { ausencias.set(externalId, n); throw new Error(error); }
    ausencias.delete(externalId);
    return { status: "failed", error, retryable: false };
  }

  function modeloDe(kind: PedidoFal["kind"], pedido?: string): Modelo | undefined {
    const delTipo = MODELOS.filter((m) => m.kind === kind);
    const id = pedido || env[VARIABLE[kind]]?.trim();
    return id ? delTipo.find((m) => m.id === id) : delTipo[0];
  }

  function falta(): string | null {
    if (!env.FAL_KEY?.trim()) return "falta configurar FAL_KEY";
    for (const kind of ["image", "video"] as const)
      if (!modeloDe(kind)) return `${VARIABLE[kind]} debe ser uno de estos: ${MODELOS.filter((m) => m.kind === kind).map((m) => m.id).join(", ")}`;
    return null;
  }

  function comoFal(p: PedidoMotor): PedidoFal {
    if (p.kind === "image" || p.kind === "video") return p;
    throw noAdmitido("solo genera imágenes y videos.");
  }

  /** Con R2 fal.ai descarga la foto; con disco local va dentro del pedido, porque nadie de fuera llega a este equipo. */
  async function prepararFotos(pedido: PedidoFal): Promise<Foto[]> {
    return Promise.all((pedido.inputs ?? []).map(async ({ role, key, label }) => {
      const s = almacen();
      const info = await s.head(key);
      if (!info) throw new ErrorDefinitivo(`No existe el archivo de entrada ${key}.`);
      if (!info.contentType.startsWith("image/")) throw noAdmitido(`el archivo de entrada ${key} no es una imagen.`);
      if (!s.remoto && info.size > MAX_CUERPO * 0.75) throw noAdmitido("las fotos adjuntas pesan demasiado (máximo 48 MB en total).");
      const dir = s.remoto ? await s.presignGet(key, VENCE_ENTRADA_SEG)
        : `data:${info.contentType};base64,${Buffer.from(await s.get(key)).toString("base64")}`;
      return { role, label, url: dir };
    }));
  }

  /** El modelo que lo hará. Rechaza lo que no admite, sin mirar los archivos. */
  function modeloPara(pedido: PedidoFal): Modelo {
    const m = modeloDe(pedido.kind, pedido.model);
    if (!m) throw noAdmitido(`no hay un modelo de ${pedido.kind === "image" ? "imagen" : "video"} llamado «${pedido.model}».`);
    const entradas = pedido.inputs ?? [];
    const cuadro = cuadroDe(pedido);
    if (!cuadro && !m.aspectos.includes(pedido.aspect)) throw noAdmitido(`${m.nombre} no hace el formato ${pedido.aspect} sin una imagen inicial.`);
    if (!cuadro && entradas.length > m.maxReferencias) throw noAdmitido(`${m.nombre} admite hasta ${m.maxReferencias} fotos.`);
    if (pedido.kind === "video" && pedido.calidad && !m.precio[pedido.calidad]) throw noAdmitido(`${m.nombre} no hace videos en ${pedido.calidad}.`);
    // Un clip de menos de la mitad no sirve para la escena: mejor no pagarlo.
    if (m.kind === "video" && (pedido as PedidoVideo).seconds > m.segundos.max * 2)
      throw noAdmitido(`${m.nombre} hace clips de hasta ${m.segundos.max} s y se pidieron ${(pedido as PedidoVideo).seconds} s.`);
    return m;
  }
  const cuadroDe = (pedido: PedidoFal) => (pedido.kind === "video" ? pedido.inputs?.find((e) => e.role === "first_frame") : undefined);

  async function preparar(pedido: PedidoFal) {
    const m = modeloPara(pedido), cuadro = cuadroDe(pedido);
    // Con primer cuadro el modelo solo recibe ese: ya muestra el producto y las personas.
    const fotos = await prepararFotos(cuadro ? { ...pedido, inputs: [cuadro] } : pedido);
    if (m.kind === "image") return m.preparar({ pedido: pedido as PedidoImagen, prompt: pedido.prompt, referencias: fotos });
    const video = pedido as PedidoVideo;
    const { speech } = video;
    const quien = speech?.speaker ? `La persona ${speech.speaker}` : "La persona";
    return m.preparar({
      pedido: video,
      prompt: speech ? `${pedido.prompt}\n\n${quien} dice exactamente, en el idioma «${speech.language}»: «${speech.text}»` : pedido.prompt,
      segundos: ajustarSegundos(m.segundos, video.seconds),
      ...(cuadro ? { primerCuadro: fotos[0]!, referencias: [] } : { referencias: fotos }),
    });
  }

  /** Lee el id del pedido creado o explica por qué no se creó. */
  function leerCreacion(r: Respuesta): string {
    const id = [r.cuerpo?.request_id, r.status < 300 ? r.headers.get("x-fal-request-id") : null].find((x) => typeof x === "string" && ID.test(x));
    if (r.status >= 200 && r.status < 300) {
      if (id) return id as string;
      throw new EnvioIncierto("respuesta sin id");
    }
    const deCuenta = errorDeCuenta(r, clave());
    if (deCuenta) throw r.status === 429 ? new Error(deCuenta) : new ErrorDefinitivo(deCuenta);
    if (r.status === 503) throw new Error("fal.ai no está disponible ahora (HTTP 503).");
    // Con otros 5xx no se sabe si el pedido quedó en la cola.
    if (r.status >= 500) throw new EnvioIncierto(`HTTP ${r.status}`);
    if (r.status === 404) throw noAdmitido("el modelo ya no existe en fal.ai.");
    if (r.status === 413) throw noAdmitido("las fotos adjuntas pesan demasiado.");
    const detalle = motivo(r.cuerpo, clave());
    throw new ErrorDefinitivo(`fal.ai no aceptó el pedido (HTTP ${r.status})${detalle ? `: ${detalle}` : "."}`);
  }

  async function descargar(origen: string, key: string, tipo: string): Promise<"listo" | "ausente"> {
    // La clave no se envía: los resultados están en otro dominio y son públicos.
    const signal = AbortSignal.timeout(espera.descargar);
    const caido = () => new Error("No se pudo descargar el resultado de fal.ai.");
    const r = await fetch(origen, { signal }).catch(() => { throw caido(); });
    if ([403, 404, 410].includes(r.status)) return "ausente";
    if (!r.ok || !r.body) throw caido();
    const dir = await mkdtemp(join(tmpdir(), "motor-fal-"));
    try {
      const path = join(dir, "resultado");
      let total = 0;
      const contar = new Transform({ transform(b: Buffer, _, listo) {
        total += b.length;
        listo(total > MAX_RESULTADO ? new ErrorDefinitivo("El resultado de fal.ai pesa demasiado.") : null, b);
      } });
      await pipeline(Readable.fromWeb(r.body as never), contar, createWriteStream(path), { signal })
        .catch((e) => { throw e instanceof ErrorDefinitivo ? e : caido(); });
      await almacen().put(key, { path }, tipo);
      return "listo";
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  return {
    id: "fal",
    nombre: "fal.ai",
    kinds: ["image", "video"],
    falta,
    costo(pedido) {
      if (pedido.kind !== "image" && pedido.kind !== "video") return null;
      return costoDe(modeloPara(pedido), pedido);
    },
    calidades({ calidad: _c, ...pedido }) {
      const { precio } = modeloPara(pedido);
      return CALIDADES.filter((c) => precio[c]);
    },
    modelo: (pedido) => modeloDe(comoFal(pedido).kind, pedido.model)?.nombre,

    async start(p, signal) {
      const pedido = comoFal(p);
      const huella = createHash("sha256").update(JSON.stringify(pedido)).digest("hex");
      const previo = sql.pendiente.get(huella, proceso) as { id: string; external_id: string | null } | undefined;
      if (previo) {
        if (previo.external_id) {
          // Otro pedido idéntico no debe tomar el mismo resultado.
          sql.adoptar.run(proceso, previo.id);
          return { externalId: previo.external_id };
        }
        // Se olvida: si la persona decide repetirlo después de ver el aviso, se envía.
        sql.borrar.run(previo.id);
        throw new ErrorDefinitivo(INCIERTO);
      }
      const { endpoint, entrada } = await preparar(pedido);
      const cuerpo = JSON.stringify(entrada);
      if (Buffer.byteLength(cuerpo) > MAX_CUERPO) throw noAdmitido("las fotos adjuntas pesan demasiado (máximo 48 MB en total).");
      signal?.throwIfAborted();

      const id = randomUUID();
      sql.anotar.run(id, proceso, huella, Date.now());
      let externalId: string;
      try {
        externalId = `${endpoint}#${leerCreacion(await crear(`${url}/${endpoint}`, clave(), cuerpo, espera.crear, signal))}`;
      } catch (e) {
        sql.borrar.run(id);
        if (e instanceof EnvioIncierto) throw new ErrorDefinitivo(INCIERTO);
        if (e instanceof NoEnviado) signal?.throwIfAborted();
        throw e;
      }
      // El pedido ya se paga: un fallo de la base no debe perder su id.
      try { sql.completar.run(externalId, id); } catch { /* queda anotado como incierto */ }
      return { externalId };
    },

    async poll(externalId, p) {
      const pedido = comoFal(p);
      const partes = EXTERNO.exec(externalId);
      if (!partes) return { status: "failed", error: "el pedido guardado no es de fal.ai" };
      sql.guardado.run(externalId);
      const [, app, requestId] = partes as unknown as [string, string, string];
      const nombre = `fal-${requestId}`;
      const { ext, tipo } = SALIDA[pedido.kind];
      const key = `${nombre}.${ext}`;

      if (!(await almacen().head(key))) {
        // Las direcciones llevan solo dueño y app, sin el resto del endpoint.
        const base = `${url}/${app}/requests/${requestId}`;
        const consulta = await llamar(`${base}/status`, clave(), espera.consultar);
        if (consulta.status === 404) return ausente(externalId, `fal.ai no encuentra el pedido ${requestId}. Comprueba que FAL_KEY sea de la misma cuenta antes de volver a intentarlo.`);
        // Un rechazo de la cuenta aquí no descarta el pedido, que ya se pagó: se sigue consultando.
        const estado = consulta.cuerpo;
        if (consulta.status >= 300 || typeof estado?.status !== "string")
          throw new Error(errorDeCuenta(consulta, clave()) ?? `fal.ai dio una respuesta no válida al consultar (HTTP ${consulta.status}).`);
        if (estado.status === "IN_QUEUE" || estado.status === "IN_PROGRESS") return { status: "running" };
        if (estado.status !== "COMPLETED") throw new Error("fal.ai dio un estado desconocido.");

        const sinArchivo = `el resultado ya se generó y se pagó, pero no se pudo descargar. Búscalo en https://fal.ai/dashboard con el id ${requestId}.`;
        const r = await llamar(base, clave(), espera.consultar);
        if (r.status >= 300 || estado.error || estado.error_type) {
          if (esFinal(estado, r)) return errorDelModelo(estado, r, clave());
          if (r.status === 404) return ausente(externalId, sinArchivo);
          throw new Error(errorDeCuenta(r, clave()) ?? `fal.ai no entregó el resultado (HTTP ${r.status}).`);
        }
        if (r.cuerpo === undefined) throw new Error("fal.ai entregó un resultado que no se puede leer.");
        const origen: unknown = pedido.kind === "video" ? r.cuerpo?.video?.url : r.cuerpo?.images?.[0]?.url;
        if (typeof origen !== "string" || !/^https?:$/.test(URL.parse(origen)?.protocol ?? ""))
          return { status: "failed", error: "la respuesta no trae el archivo generado", retryable: false };
        // La próxima consulta vuelve a leer la dirección, por si la anterior venció.
        if (await descargar(origen, key, tipo) === "ausente") return ausente(externalId, sinArchivo);
        ausencias.delete(externalId);
      }
      const final = await leerMedia(almacen(), nombre, key, pedido.kind);
      // Ya se cobró: un archivo que no sirve no se vuelve a pedir solo, porque lo normal es que se repita.
      if (final.status === "failed") return { ...final, retryable: false };
      if (final.status !== "done") return final;
      const { signal } = new AbortController();
      try {
        const k = final.result.key!;
        if (pedido.kind === "video") await validarClip(almacen(), k, pedido.aspect, pedido.audio, pedido.seconds, signal);
        else await validarImagen(almacen(), k, pedido.aspect, signal);
      } catch (e) {
        if (!(e instanceof ArchivoInvalido)) throw e;
        return { status: "failed", error: `${e.message}. Ya se pagó, así que no se repite solo (id ${requestId})`, retryable: false };
      }
      return { status: "done", result: { ...final.result, model: externalId.slice(0, externalId.indexOf("#")) } };
    },

    async cancel(externalId) {
      const partes = EXTERNO.exec(externalId);
      if (!partes) return;
      sql.guardado.run(externalId);
      await llamar(`${url}/${partes[1]}/requests/${partes[2]}/cancel`, clave(), espera.consultar, "PUT");
    },
  };
}
