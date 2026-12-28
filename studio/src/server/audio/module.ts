import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorDefinitivo, type Ctx, type Modulo } from "../contracts.ts";
import { tipoPorClave } from "../storage/claves.ts";
import { rutasMuestras } from "./muestras.ts";
import { crearMusica, generarMusica, NuevaPista, type PedidoMusicaFondo, type Pista } from "./musica.ts";
import { normalizarArchivo } from "./sonido.ts";
import { archivosDeNarracion, narracion, pedidoVoz, TABLA_PARTES, vozEscena, type PedidoNarracion, type PedidoVozEscena } from "./voz.ts";

export type { AudioVoz, ResultadoNarracion } from "./voz.ts";

/** La misma `clave` con el mismo contenido devuelve el mismo trabajo; si cambia el texto, es otro. */
interface Encolar { groupId: string; clave: string; dependsOn?: string[] }

export interface ServicioAudio {
  /** Camino recomendado: un solo pedido y la misma voz en todo el video. Resultado: `ResultadoNarracion`. */
  encolarNarracion(p: Encolar & PedidoNarracion): string;
  /** Una escena suelta, p. ej. al rehacerla. Resultado: `AudioVoz`. */
  encolarVoz(p: Encolar & PedidoVozEscena): string;
  /** null si el motor no hace música. Resultado: `{ key, seconds }`, o null si no salió. */
  encolarMusica(p: Encolar & PedidoMusicaFondo): string | null;
  /** Claves de los archivos de una narración, incluido el audio original del motor. */
  archivosDe(trabajoId: string): string[];
  listarMusica(): Pista[];
  /** Clave en el almacén de la pista elegida; sin id, null. */
  musicaDeFondo(id: string | null | undefined): Promise<string | null>;
  /** Copia con el volumen pedido (−14 LUFS). Un archivo en silencio se devuelve igual. */
  normalizar(key: string, opts?: { lufs?: number; signal?: AbortSignal }): Promise<string>;
}
declare module "../contracts.ts" { interface Servicios { audio: ServicioAudio } }

export function crearAudio(ctx: Ctx, carpetaMusica?: string): ServicioAudio & { musica: ReturnType<typeof crearMusica> } {
  const musica = crearMusica(ctx, carpetaMusica);
  const encolar = (type: string, { groupId, clave, dependsOn }: Encolar, payload: unknown) =>
    ctx.queue.enqueue({ type, groupId, key: `${type}:${groupId}:${clave}:${createHash("sha256").update(JSON.stringify(payload)).digest("hex").slice(0, 16)}`, payload, dependsOn }).id;
  return {
    musica,
    encolarNarracion(p) {
      const { partes, voz, pais, motor, quien } = p;
      if (!partes.length) throw new ErrorDefinitivo("La narración no tiene partes.");
      if (new Set(partes.map((x) => x.id)).size < partes.length) throw new ErrorDefinitivo("Hay partes de la narración con el mismo id.");
      // Se revisa antes de encolar para que el error llegue a quien lo pide.
      for (const x of partes) pedidoVoz(ctx, x.texto, p);
      return encolar("voz.narracion", p, { partes, voz, pais, motor, quien } satisfies PedidoNarracion);
    },
    encolarVoz(p) {
      const { texto, voz, pais, motor, quien } = p;
      pedidoVoz(ctx, texto, p);
      return encolar("voz.escena", p, { texto, voz, pais, motor, quien } satisfies PedidoVozEscena);
    },
    encolarMusica(p) {
      const { descripcion, segundos, motor } = p;
      try { ctx.engines.resolve("music", motor); } catch { return null; }
      return encolar("musica.generar", p, { descripcion, segundos, motor } satisfies PedidoMusicaFondo);
    },
    archivosDe: (trabajoId) => archivosDeNarracion(ctx, trabajoId),
    listarMusica: musica.listar,
    musicaDeFondo: musica.deFondo,
    async normalizar(key, opts) {
      const ext = tipoPorClave(key).startsWith("video/") ? "mp4" : "m4a";
      const dir = await mkdtemp(join(tmpdir(), "studio-volumen-"));
      try {
        const salida = join(dir, `salida.${ext}`);
        if (!(await normalizarArchivo(await ctx.storage.local(key), salida, opts))) return key;
        const nueva = ctx.storage.nuevaClave(ext);
        await ctx.storage.put(nueva, { path: salida }, tipoPorClave(nueva));
        return nueva;
      } finally { await rm(dir, { recursive: true, force: true }); }
    },
  };
}

export default {
  name: "audio",
  order: 10,
  schema: `CREATE TABLE IF NOT EXISTS musica (key TEXT PRIMARY KEY, nombre TEXT NOT NULL); ${TABLA_PARTES}`,
  setup(ctx) {
    const audio = crearAudio(ctx, ctx.config.env.MUSICA_DIR || undefined);
    ctx.services.audio = audio;
    ctx.queue.register("voz.escena", vozEscena(ctx), { concurrency: 8 });
    ctx.queue.register("voz.narracion", narracion(ctx), { concurrency: 8 });
    ctx.queue.register("musica.generar", generarMusica(ctx));
    const { recursos } = ctx.services;
    ctx.app.get("/api/musica", (c) => c.json(audio.listarMusica().filter((p) => p.origen === "carpeta" || recursos.esVisible(p.id))));
    rutasMuestras(ctx);
    ctx.app.post("/api/musica", async (c) => {
      const pista = await audio.musica.agregar(NuevaPista.parse(await c.req.json()));
      if (pista) recursos.anotar(pista.id, "musica", pista.nombre);
      return pista ? c.json(pista, 201) : c.json({ error: "No se pudo leer el audio. Sube un MP3, WAV o M4A con sonido" }, 400);
    });
  },
} satisfies Modulo;
