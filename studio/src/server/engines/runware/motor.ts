// Motor Runware: envía una tarea, la consulta y guarda el resultado. Reglas y fuentes: docs/runware.md
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as dormir } from "node:timers/promises";
import type { EstadoMotor, Motor, PedidoMotor } from "../../../shared/engine.ts";
import { CALIDADES } from "../../../shared/schemas.ts";
import { ErrorDefinitivo, type Almacen, type Config } from "../../contracts.ts";
import { ArchivoInvalido, validarClip, validarImagen } from "../../scenes/medios.ts";
import { tipoPorClave } from "../../storage/claves.ts";
import { leerMedia } from "../grokbot/resultado.ts";
import { API, crearApi, errorDeCuenta, esDeCupo, SinRespuesta, type ErrorRunware, type Respuesta } from "./api.ts";
import type { ModeloVideo } from "./modelos.ts";
import { comprobar, costoDe, crearTarea, entradasDe, locutorDe, modeloPara, type Adjunto } from "./tarea.ts";

const MB = 1024 * 1024;
const MAX_RESULTADO = 500 * MB;
/** Con disco local las fotos van dentro del pedido. */
const MAX_ADJUNTOS = 45 * MB;
const VENCE_ENTRADA_SEG = 24 * 3600;
const VENCE_ENVIO_MS = 24 * 3600_000;
const ENVIOS = 3;
const ESPERA_CUPO_MAX_SEG = 60;
/** Consultas seguidas en las que falta el pedido o su archivo antes de darlo por perdido. */
const MAX_AUSENCIAS = 5;
/** Lo rechazó un filtro de contenido, de Runware o de quien hizo el modelo: repetirlo no sirve. */
const RECHAZO = /^(rejectedContent|sensitiveContentDetected|invalidProviderContent)$/;
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SALIDA = { image: ["imageURL", "png"], video: ["videoURL", "mp4"], voice: ["audioURL", "wav"], music: ["audioURL", "mp3"] } as const;

export const ESQUEMA = `CREATE TABLE IF NOT EXISTS runware_envios (
  id TEXT PRIMARY KEY, huella TEXT NOT NULL, aceptado INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL
);`;

interface Dependencias {
  env: Config["env"]; db: DatabaseSync;
  /** Se pide al usarlo porque lo asigna otro módulo. */
  almacen(): Almacen;
  /** Solo para pruebas. */
  url?: string;
  esperas?: { enviar?: number; consultar?: number; descargar?: number; repetir?: number };
}

export function crearMotorRunware({ env, db, almacen, url = API, esperas = {} }: Dependencias): Motor {
  const espera = { enviar: 90_000, consultar: 30_000, descargar: 300_000, repetir: 2000, ...esperas };
  const clave = () => env.RUNWARE_API_KEY?.trim() ?? "";
  const api = crearApi(url, clave);
  const fallo = (error: string, retryable = false): EstadoMotor => ({ status: "failed", error, retryable });

  // El id lo elige el estudio y se anota antes de enviar. Si la respuesta se pierde, se repite con el mismo id y Runware no lo cobra otra vez.
  const sql = {
    anotar: db.prepare("INSERT INTO runware_envios (id, huella, at) VALUES (?, ?, ?)"),
    aceptar: db.prepare("UPDATE runware_envios SET aceptado = 1 WHERE id = ?"),
    borrar: db.prepare("DELETE FROM runware_envios WHERE id = ?"),
    pendientes: db.prepare("SELECT id, aceptado FROM runware_envios WHERE huella = ? ORDER BY at"),
  };
  db.prepare("DELETE FROM runware_envios WHERE at < ?").run(Date.now() - VENCE_ENVIO_MS);
  /** Pedidos que alguien ya espera: otro igual no debe quedarse con su resultado. */
  const ocupados = new Set<string>();

  const ausencias = new Map<string, number>();
  function ausente(id: string, error: string): EstadoMotor {
    const n = (ausencias.get(id) ?? 0) + 1;
    if (n < MAX_AUSENCIAS) { ausencias.set(id, n); throw new Error(error); }
    ausencias.delete(id);
    return fallo(error);
  }

  async function adjuntar(pedido: PedidoMotor): Promise<Adjunto[]> {
    const s = almacen();
    let total = 0;
    return Promise.all(entradasDe(pedido).map(async ({ role, key, label }) => {
      const info = await s.head(key);
      if (!info) throw new ErrorDefinitivo(`No existe el archivo de entrada ${key}.`);
      const familia = info.contentType.split("/")[0] as Adjunto["familia"];
      if (familia !== "image" && !(pedido.kind === "text" && (familia === "audio" || familia === "video")))
        throw new ErrorDefinitivo(`Runware: unsupported: el archivo de entrada ${key} no es una imagen.`);
      if (s.remoto) return { role, label, familia, url: await s.presignGet(key, VENCE_ENTRADA_SEG) };
      if ((total += info.size) > MAX_ADJUNTOS) throw new ErrorDefinitivo("Runware: unsupported: los archivos adjuntos pesan demasiado (máximo 45 MB en total).");
      return { role, label, familia, url: `data:${info.contentType};base64,${Buffer.from(await s.get(key)).toString("base64")}` };
    }));
  }

  const explicar = (e: ErrorRunware | undefined, status: number) =>
    `${api.limpiar(e?.message) || `HTTP ${status}`}${e?.parameter ? ` (${api.limpiar(e.parameter)})` : ""}`;

  async function enviar(id: string, tarea: Record<string, unknown>, signal?: AbortSignal): Promise<void> {
    for (let i = 1; ; i++) {
      const ultimo = i >= ENVIOS;
      let r: Respuesta;
      try { r = await api.pedir({ ...tarea, taskUUID: id }, espera.enviar); }
      catch (e) {
        // Queda anotado: el siguiente intento lo repite con el mismo id.
        if (ultimo || signal?.aborted) throw e;
        await dormir(espera.repetir);
        continue;
      }
      const codigo = r.errors[0]?.code ?? "";
      if ((r.status < 300 && !r.errors.length && r.data.length) || codigo === "conflictTaskUUID") return;
      if (esDeCupo(r) && !ultimo && (r.esperarSeg ?? 0) <= ESPERA_CUPO_MAX_SEG) {
        await dormir(r.esperarSeg ? r.esperarSeg * 1000 : espera.repetir, undefined, { signal }).catch(() => { sql.borrar.run(id); signal?.throwIfAborted(); });
        continue;
      }
      if (r.status >= 500 || (r.status < 300 && !r.errors.length)) {
        if (ultimo || signal?.aborted) throw new SinRespuesta(`Runware tiene un problema temporal (HTTP ${r.status}).`);
        await dormir(espera.repetir);
        continue;
      }
      // Rechazado: no se creó nada.
      sql.borrar.run(id);
      const cuenta = errorDeCuenta(r);
      if (cuenta) throw esDeCupo(r) ? new Error(cuenta) : new ErrorDefinitivo(cuenta);
      throw new ErrorDefinitivo(`Runware: ${RECHAZO.test(codigo) ? "refused: " : ""}${explicar(r.errors[0], r.status)}`);
    }
  }

  async function descargar(origen: string, key: string): Promise<"listo" | "ausente"> {
    const signal = AbortSignal.timeout(espera.descargar);
    const caido = () => new Error("No se pudo descargar el resultado de Runware.");
    // La clave no se envía: el enlace es público.
    const r = await fetch(origen, { signal }).catch(() => { throw caido(); });
    if ([403, 404, 410].includes(r.status)) { await r.body?.cancel(); return "ausente"; }
    if (!r.ok || !r.body) throw caido();
    const dir = await mkdtemp(join(tmpdir(), "motor-runware-"));
    try {
      const path = join(dir, "resultado");
      let total = 0;
      const contar = new Transform({ transform(b: Buffer, _, listo) {
        listo((total += b.length) > MAX_RESULTADO ? new ErrorDefinitivo("El resultado de Runware pesa demasiado.") : null, b);
      } });
      await pipeline(Readable.fromWeb(r.body as never), contar, createWriteStream(path), { signal })
        .catch((e) => { throw e instanceof ErrorDefinitivo ? e : caido(); });
      await almacen().put(key, { path }, tipoPorClave(key));
      return "listo";
    } finally { await rm(dir, { recursive: true, force: true }); }
  }

  function leerTexto(d: Record<string, unknown>, modelo: string): EstadoMotor {
    if (d.finishReason === "content_filter") return fallo("refused: el modelo no quiso responder");
    if (d.finishReason === "length") return fallo("la respuesta quedó cortada", true);
    const texto = typeof d.text === "string" ? d.text.trim() : "";
    try { return { status: "done", result: { json: JSON.parse(/^```\w*\s*([\s\S]*?)\s*```$/.exec(texto)?.[1] ?? texto), model: modelo } }; }
    catch { return fallo("la respuesta no es JSON válido", true); }
  }

  /** null = todavía no terminó. */
  async function resultado(id: string): Promise<Record<string, unknown> | EstadoMotor | null> {
    const r = await api.pedir({ taskType: "getResponse", taskUUID: id }, espera.consultar);
    const hecho = r.data.find((d) => d.taskUUID === id && d.status !== "processing" && d.status !== "error");
    if (hecho) return hecho;
    if (r.data.some((d) => d.status === "processing")) return null;
    const e = r.errors.find((x) => x.taskUUID === id) ?? r.errors[0];
    // Un rechazo de la cuenta aquí no descarta el pedido, que ya se pagó: se sigue consultando.
    const cuenta = errorDeCuenta(r);
    if (cuenta) throw new Error(cuenta);
    const codigo = e?.code ?? "";
    if (/notFound|unknownTask/i.test(codigo) || !e) {
      if (r.status >= 500) throw new Error(`Runware tiene un problema temporal (HTTP ${r.status}).`);
      return ausente(id, `Runware no encuentra el pedido ${id}. Comprueba que RUNWARE_API_KEY sea de la misma cuenta antes de volver a intentarlo.`);
    }
    if (RECHAZO.test(codigo)) return { ...fallo(`refused: ${explicar(e, r.status)}`), costo: 0 } as EstadoMotor;
    return fallo(explicar(e, r.status), e.retryable ?? /timeout|timedOut|provider|unavailable|overload|failed/i.test(codigo));
  }
  /** Con `includeCost`, lo cobrado viene junto al resultado. */
  const cobroDe = ({ cost }: Record<string, unknown>) => (typeof cost === "number" && cost >= 0 ? { costo: cost } : {});
  const esEstado = (r: Record<string, unknown> | EstadoMotor): r is EstadoMotor => r.status === "failed";

  return {
    id: "runware",
    nombre: "Runware",
    kinds: ["text", "image", "video", "voice", "music"],
    falta: () => (clave() ? null : "falta configurar RUNWARE_API_KEY"),
    costo: (pedido) => costoDe(modeloPara(pedido), pedido),
    calidades: (pedido) => CALIDADES.filter((c) => (modeloPara(pedido) as ModeloVideo).calidades[c]),
    modelo: (pedido) => modeloPara(pedido).id,
    locutor: locutorDe,

    async start(pedido, signal) {
      const modelo = modeloPara(pedido);
      comprobar(modelo, pedido);
      const huella = createHash("sha256").update(JSON.stringify([modelo.id, pedido])).digest("hex");
      const previo = (sql.pendientes.all(huella) as { id: string; aceptado: number }[]).find((p) => !ocupados.has(p.id));
      const id = previo?.id ?? randomUUID();
      ocupados.add(id);
      try {
        if (previo?.aceptado) return { externalId: id };
        const tarea = crearTarea(modelo, pedido, await adjuntar(pedido));
        signal?.throwIfAborted();
        if (!previo) sql.anotar.run(id, huella, Date.now());
        await enviar(id, tarea, signal);
        sql.aceptar.run(id);
        return { externalId: id };
      } catch (e) { ocupados.delete(id); throw e; }
    },

    async poll(id, pedido) {
      if (!ID.test(id)) return { status: "failed", error: "el pedido guardado no es de Runware" };
      // Quien consulta ya guardó el id.
      sql.borrar.run(id);
      ocupados.delete(id);
      const modelo = modeloPara(pedido).id;
      const nombre = `runware-${id}`;
      if (pedido.kind === "text") {
        const r = await resultado(id);
        return r === null ? { status: "running" } : esEstado(r) ? r : { ...leerTexto(r, modelo), ...cobroDe(r) } as EstadoMotor;
      }
      const [campo, ext] = SALIDA[pedido.kind];
      const key = `${nombre}.${ext}`;
      let cobro: { costo?: number } = {};
      if (!(await almacen().head(key))) {
        const r = await resultado(id);
        if (r === null) return { status: "running" };
        if (esEstado(r)) return r;
        cobro = cobroDe(r);
        const origen = r[campo];
        if (typeof origen !== "string" || !/^https?:$/.test(URL.parse(origen)?.protocol ?? "")) return fallo(`la respuesta no trae el archivo generado (id ${id})`);
        // La próxima consulta vuelve a leer la dirección.
        if (await descargar(origen, key) === "ausente") return ausente(id, `el resultado ya se generó y se pagó, pero no se pudo descargar (id ${id}).`);
      }
      ausencias.delete(id);
      const final = await leerMedia(almacen(), nombre, key, pedido.kind);
      // Ya se cobró: un archivo que no sirve no se vuelve a pedir solo, porque lo normal es que se repita.
      if (final.status === "failed") return { ...final, retryable: false, ...cobro };
      if (final.status !== "done") return final;
      try {
        const signal = AbortSignal.timeout(60_000), k = final.result.key!;
        if (pedido.kind === "video") await validarClip(almacen(), k, pedido.aspect, pedido.audio, pedido.seconds, signal);
        else if (pedido.kind === "image") await validarImagen(almacen(), k, pedido.aspect, signal);
      } catch (e) {
        if (!(e instanceof ArchivoInvalido)) throw e;
        return { ...fallo(`${e.message}. Ya se pagó, así que no se repite solo (id ${id})`), ...cobro } as EstadoMotor;
      }
      return { status: "done", result: { ...final.result, model: modelo }, ...cobro };
    },
  };
}
