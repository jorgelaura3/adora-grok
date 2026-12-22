// Motor Grok Bot: un aviso firmado por pedido; la rutina deja el resultado en el almacén.
// Contrato del mensaje: docs/grok-bot-studio-routine.md
import { randomUUID } from "node:crypto";
import type { Motor, PedidoMotor, TipoMotor } from "../../../shared/engine.ts";
import { ErrorDefinitivo, type Almacen, type Config } from "../../contracts.ts";
import type { Limites } from "../../jobs/limites.ts";
import { firmar } from "./firma.ts";
import { leerError, leerMedia, leerTexto } from "./resultado.ts";

const ESPERA_WEBHOOK_MS = 10_000;
/** Tope de ejecuciones por hora de una rutina. */
const MAX_POR_HORA = 200;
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
}

export function crearMotorGrokBot({ env, almacen, limites }: Dependencias): Motor {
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

  async function avisar(cuerpo: string) {
    let res: Response;
    try {
      res = await fetch(env.GROK_BOT_WEBHOOK_URL!.trim(), {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Signature": firmar(env.GROK_BOT_SIGNING_SECRET!, cuerpo) },
        body: cuerpo,
        signal: AbortSignal.timeout(ESPERA_WEBHOOK_MS),
      });
    } catch (e) {
      // Sin la causa original: puede incluir la dirección del webhook.
      throw new Error((e as Error).name === "TimeoutError"
        ? `Grok Bot no recibió el pedido en ${ESPERA_WEBHOOK_MS / 1000} segundos.`
        : "No se pudo conectar con Grok Bot.");
    }
    await res.body?.cancel();
    if (!res.ok) throw new Error(`Grok Bot rechazó el pedido (HTTP ${res.status}).`);
  }

  return {
    id: "grokbot",
    nombre: "Grok Bot",
    kinds: ["text", "image", "video", "voice", "music"],
    falta,
    costo: () => null,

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
      await avisar(JSON.stringify({
        job_id: id, kind: pedido.kind, prompt: pedido.prompt, params: parametros(pedido),
        inputs, output, upload_url, error_url, meta_url, created_at: new Date().toISOString(),
      }));
      return { externalId: id };
    },

    async poll(id, pedido) {
      if (!UUID_V4.test(id)) return { status: "failed", error: "el pedido guardado no es de Grok Bot" };
      const s = almacen();
      const key = `${id}.${SALIDA[pedido.kind].extension}`;
      const [resultado, error] = await Promise.all([s.head(key), s.head(`${id}.error.json`)]);
      if (resultado) return pedido.kind === "text" ? leerTexto(s, id, key, pedido) : leerMedia(s, id, key, pedido.kind);
      return error ? leerError(s, `${id}.error.json`) : { status: "running" };
    },
  };
}
