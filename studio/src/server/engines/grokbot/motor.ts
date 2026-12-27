// Motor Grok Bot: un aviso firmado por pedido; la rutina deja el resultado en el almacén.
// Contrato del mensaje: docs/grok-bot-studio-routine.md
import { randomUUID } from "node:crypto";
import type { Motor, PedidoMotor, TipoMotor } from "../../../shared/engine.ts";
import { ErrorDefinitivo, type Almacen, type Config } from "../../contracts.ts";
import type { Limites } from "../../jobs/limites.ts";
import { enviarAviso } from "./aviso.ts";
import { firmar } from "./firma.ts";
import { leerError, leerMedia, leerTexto } from "./resultado.ts";

const ESPERA_WEBHOOK_MS = 10_000;
/** Tope de ejecuciones por hora de una rutina. */
const MAX_POR_HORA = 200;
/** La rutina saca la música del sonido de un video, y ese es el más largo que hace. */
const SEGUNDOS_MUSICA = 15;
/** La voz sale de un programa que lee texto. Es lo más largo que se ha comprobado, contando la holgura con que se estima. */
const SEGUNDOS_VOZ = 35;
/** El bot ve los primeros 4000 caracteres del mensaje, más o menos, y pierde el resto sin avisar. */
const MAX_MENSAJE = 3500;
const PEDIDO_ADJUNTO = 'The full job does not fit in this message. Download the input labelled "job": it is a JSON file with the real `prompt`, `params` and `inputs` of this job. Use those three exactly as if they were in this message, and download every url in its `inputs`.';
/** Algunas ejecuciones aceptadas no entregan nada, ni un error. Lo más lento que respondió tardó 161 s, salvo la voz: 14 minutos. */
const ESPERA_RESPUESTA_MS = 6 * 60_000;
/** Menos que los 20 minutos de ENGINE_TIMEOUT_MS: si no, el pedido se retoma en vez de repetirse. */
const ESPERA_VOZ_MS = 15 * 60_000;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VARIABLES_R2 = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"];

const SALIDA: Record<TipoMotor, { extension: string; content_type: string }> = {
  text: { extension: "json", content_type: "application/json" },
  image: { extension: "png", content_type: "image/png" },
  video: { extension: "mp4", content_type: "video/mp4" },
  voice: { extension: "mp3", content_type: "audio/mpeg" },
  music: { extension: "mp3", content_type: "audio/mpeg" },
};

function parametros(p: PedidoMotor) {
  switch (p.kind) {
    case "text": return { json_schema: p.jsonSchema };
    case "image": return { aspect: p.aspect };
    case "video": return { aspect: p.aspect, seconds: p.seconds, audio: p.audio, speech: p.speech };
    case "voice": return { speech: { text: p.prompt, language: p.language, voice: p.voice, style: p.style } };
    case "music": return { seconds: p.seconds, lyrics: p.lyrics, language: p.language };
  }
}

function esLocal(url: string) {
  const { hostname } = new URL(url);
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname) || hostname.endsWith(".localhost");
}

interface Dependencias {
  env: Config["env"];
  /** Se piden al usarlos porque los asignan otros módulos. */
  almacen(): Almacen;
  limites(): Limites;
  esperaWebhookMs?: number;
  /** Para todos los tipos. Sin esto, la voz espera más que el resto. */
  esperaRespuestaMs?: number;
}

export function crearMotorGrokBot({ env, almacen, limites, esperaWebhookMs = ESPERA_WEBHOOK_MS, esperaRespuestaMs }: Dependencias): Motor {
  const paciencia = (kind: TipoMotor) => esperaRespuestaMs ?? (kind === "voice" ? ESPERA_VOZ_MS : ESPERA_RESPUESTA_MS);
  const segundos = Number(env.GROK_BOT_AUDIO_SEGUNDOS);
  /** Desde cuándo se espera cada pedido. Tras un reinicio se cuenta desde la primera consulta. */
  const desde = new Map<string, number>();
  function falta(): string | null {
    const url = env.GROK_BOT_WEBHOOK_URL?.trim();
    if (url && !/^https?:$/.test(URL.parse(url)?.protocol ?? "")) return "GROK_BOT_WEBHOOK_URL no es una dirección web válida";
    const nombres = ["GROK_BOT_WEBHOOK_URL", "GROK_BOT_SIGNING_SECRET"];
    // La rutina real no puede llegar al disco de esta máquina.
    if (!almacen().remoto && !(url && esLocal(url))) nombres.push(...VARIABLES_R2);
    const faltan = nombres.filter((n) => !env[n]?.trim());
    return faltan.length ? `falta configurar ${faltan.join(", ")}` : null;
  }

  async function prepararEntradas(pedido: PedidoMotor) {
    return Promise.all((pedido.inputs ?? []).map(async ({ role, key, label }) => {
      const info = await almacen().head(key);
      if (!info) throw new ErrorDefinitivo(`No existe el archivo de entrada ${key}.`);
      return { role, label, url: await almacen().presignGet(key), content_type: info.contentType };
    }));
  }

  return {
    id: "grokbot",
    nombre: "Grok Bot",
    kinds: ["text", "image", "video", "voice", "music"],
    segundosAudio: segundos || SEGUNDOS_MUSICA,
    segundosVoz: segundos || SEGUNDOS_VOZ,
    falta,

    async start(pedido, signal) {
      await limites().tomar("grokbot", Number(env.GROK_BOT_MAX_PER_HOUR) || MAX_POR_HORA, signal);
      signal?.throwIfAborted();
      // Las direcciones vencen en una hora: se firman después de esperar el cupo.
      const id = randomUUID();
      const output = SALIDA[pedido.kind];
      const s = almacen();
      const [inputs, upload_url, error_url, meta_url] = await Promise.all([
        prepararEntradas(pedido),
        s.presignPut(`${id}.${output.extension}`, output.content_type),
        s.presignPut(`${id}.error.json`, "application/json"),
        s.presignPut(`${id}.meta.json`, "application/json"),
      ]);
      signal?.throwIfAborted();
      // Las direcciones de entrega van primero: si el mensaje se corta, el bot todavía puede responder.
      const entrega = { job_id: id, kind: pedido.kind, output, upload_url, error_url, meta_url, created_at: new Date().toISOString() };
      const contenido = { prompt: pedido.prompt, params: parametros(pedido), inputs };
      let cuerpo = JSON.stringify({ ...entrega, ...contenido });
      if (Buffer.byteLength(cuerpo) > MAX_MENSAJE) {
        const key = `${id}.job.json`;
        await s.put(key, new TextEncoder().encode(JSON.stringify(contenido)), "application/json");
        const adjunto = { role: "media", label: "job", url: await s.presignGet(key), content_type: "application/json" };
        cuerpo = JSON.stringify({ ...entrega, prompt: PEDIDO_ADJUNTO, params: {}, inputs: [adjunto] });
        signal?.throwIfAborted();
      }
      await enviarAviso(env.GROK_BOT_WEBHOOK_URL!.trim(), cuerpo, firmar(env.GROK_BOT_SIGNING_SECRET!, cuerpo), esperaWebhookMs, signal);
      desde.set(id, Date.now());
      return { externalId: id };
    },

    async poll(id, pedido) {
      if (!UUID_V4.test(id)) return { status: "failed", error: "el pedido guardado no es de Grok Bot" };
      const s = almacen();
      const key = `${id}.${SALIDA[pedido.kind].extension}`;
      const [resultado, error] = await Promise.all([s.head(key), s.head(`${id}.error.json`)]);
      if (resultado) return pedido.kind === "text" ? leerTexto(s, id, key) : leerMedia(s, id, key, pedido.kind);
      if (error) return leerError(s, `${id}.error.json`);
      if (!desde.has(id)) desde.set(id, Date.now());
      const espera = paciencia(pedido.kind);
      if (Date.now() - desde.get(id)! < espera) return { status: "running" };
      return { status: "failed", perdido: true, error: `aceptó el pedido, pero no respondió en ${Math.round(espera / 60_000)} minutos` };
    },
  };
}
