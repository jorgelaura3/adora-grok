import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { AssetKey, type Brief, type Guion } from "../../shared/schemas.ts";
import { quien } from "../access/sesion.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx, type Modulo } from "../contracts.ts";
import { analizar } from "./analizar.ts";
import { compararGuion, limpiarAnalisis, type Parecido } from "./copias.ts";
import { Ajeno, Analisis, ETAPA_ARCHIVO, type VistaReferencia } from "./esquema.ts";
import { borrarArchivos, medir, type Medidas } from "./medir.ts";
import "./mock.ts";
import { paraProducir, type ParaProducir } from "./plan.ts";

export interface ServicioReferencias {
  /** Lo que necesita el guion de un video que sigue un anuncio. */
  paraGuion(key: string, brief: Brief, /** Otros textos de la persona: su gancho, sus indicaciones. Nunca cuentan como copia. */ suyos?: string[]): {
    referencia: ParaProducir; segundosPorEscena: number;
    /** Lo que un guion repite del original. */
    comparar(g: Guion): Parecido;
  };
  /** El análisis al que lleva una clave: la de un análisis guardado, que no cambia, o la de su video, que lleva al más reciente. */
  buscar(key: string): { vista: VistaReferencia; /** Solo si ya está listo. */ version?: { key: string; analisis: Analisis } } | null;
}
declare module "../contracts.ts" { interface Servicios { referencias: ServicioReferencias } }

const TIPO = "referencia.analisis";
const grupo = (id: string) => `referencia-${id}`;
interface Carga { id: string; video: string }
interface Estado { medidas?: Medidas; externalId?: string }
type Resultado = Omit<Medidas, "audio"> & { voz: NonNullable<VistaReferencia["resultado"]>["voz"] };

const decimo = (n: number) => Math.round(n * 10) / 10;
const error = (status: 400 | 404 | 409 | 415, message: string) => new HTTPException(status, { message });

export default {
  name: "referencias",
  order: 10,
  schema: `CREATE TABLE IF NOT EXISTS referencias (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, clave TEXT NOT NULL UNIQUE, id TEXT NOT NULL, analisis TEXT NOT NULL, ajeno TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS referencias_id ON referencias (id);
  CREATE TABLE IF NOT EXISTS referencias_videos (video TEXT PRIMARY KEY, id TEXT NOT NULL) WITHOUT ROWID;`,
  setup(ctx) {
    const q = {
      crear: ctx.db.prepare("INSERT INTO referencias (clave, id, analisis, ajeno) VALUES (?, ?, ?, ?)"),
      ultima: ctx.db.prepare("SELECT clave, analisis, ajeno FROM referencias WHERE id = ? ORDER BY seq DESC LIMIT 1"),
      porClave: ctx.db.prepare("SELECT id, analisis, ajeno FROM referencias WHERE clave = ?"),
      // El mismo contenido se puede subir varias veces: cada archivo lleva a su análisis.
      anotar: ctx.db.prepare("INSERT OR IGNORE INTO referencias_videos (video, id) VALUES (?, ?)"),
      deVideo: ctx.db.prepare("SELECT id FROM referencias_videos WHERE video = ?"),
    };
    /** Cada versión tiene su clave: un video ya pedido conserva la suya. El archivo no lleva lo ajeno. */
    async function guardar(id: string, crudo: Analisis, ajeno: Ajeno) {
      const analisis = limpiarAnalisis(crudo, ajeno);
      const clave = ctx.storage.nuevaClave("json");
      await ctx.storage.put(clave, new TextEncoder().encode(JSON.stringify(paraProducir(analisis))), "application/json");
      q.crear.run(clave, id, JSON.stringify(analisis), JSON.stringify(ajeno));
    }
    const ultima = (id: string) => {
      const f = q.ultima.get(id) as { clave: string; analisis: string; ajeno: string } | undefined;
      return f && { key: f.clave, analisis: JSON.parse(f.analisis) as Analisis, ajeno: Ajeno.parse(JSON.parse(f.ajeno)) };
    };

    ctx.services.referencias = {
      paraGuion(key, brief, suyos) {
        const f = q.porClave.get(key) as { analisis: string; ajeno: string } | undefined;
        if (!f) throw new ErrorDefinitivo("Ese archivo no es el análisis de un anuncio. Sube el anuncio otra vez.");
        const referencia = paraProducir(JSON.parse(f.analisis));
        const ajeno = Ajeno.parse(JSON.parse(f.ajeno));
        return { referencia, segundosPorEscena: referencia.plan.segundosPorEscena, comparar: (g) => compararGuion(g, ajeno, brief, suyos) };
      },
      buscar(key) {
        const f = q.porClave.get(key) as { id: string; analisis: string } | undefined;
        if (f) return { vista: ver(f.id), version: { key, analisis: JSON.parse(f.analisis) } };
        const id = q.deVideo.get(key)?.id as string | undefined;
        if (!id) return null;
        const vista = ver(id), r = vista.resultado;
        return { vista, ...(r && { version: { key: r.key, analisis: r.analisis } }) };
      },
    };

    let turno: Promise<unknown> = Promise.resolve();
    /** Medir gasta memoria y procesador: un video a la vez, aunque varios esperen a la IA. */
    const porTurno = <T>(fn: () => Promise<T>): Promise<T> => {
      const r = turno.then(fn);
      turno = r.catch(() => { /* lo atiende quien lo pidió */ });
      return r;
    };

    ctx.queue.register(TIPO, async ({ id, video }: Carga, { job, signal, progress, save }: ContextoTrabajo): Promise<Resultado> => {
      const estado = () => (job.state ?? {}) as Estado;
      let { medidas } = estado();
      if (!medidas) {
        progress(0.1, ETAPA_ARCHIVO);
        medidas = await porTurno(async () => medir(ctx.storage, await ctx.storage.local(video), signal));
        signal.throwIfAborted();
        save({ medidas });
      }
      progress(0.4, "Estudiando el anuncio");
      const { audio, ...resto } = medidas;
      try {
        const { ajeno, seEscucho, ...analisis } = await analizar(ctx, medidas, {
          signal, resumeId: estado().externalId || undefined, onStart: (externalId) => save({ medidas, externalId }),
        });
        signal.throwIfAborted();
        // La IA estima las duraciones; el total es el medido.
        const factor = medidas.duracion / analisis.escenas.reduce((s, e) => s + e.segundos, 0);
        let t = 0;
        const escenas = analisis.escenas.map((e) => {
          const inicio = decimo(t);
          t += e.segundos * factor;
          return { ...e, inicio, segundos: Math.max(0.1, decimo(t - inicio)) };
        });
        await guardar(id, { ...analisis, escenas }, ajeno);
        if (audio) await borrarArchivos(ctx.storage, [audio]);
        return { ...resto, voz: !audio ? (resto.avisos.some((a) => a.startsWith("El sonido")) ? "no-escuchada" : "sin-audio") : seEscucho ? "analizada" : "no-escuchada" };
      } catch (e) {
        // Si no habrá otro intento, nadie volverá a usar estos archivos.
        if (!signal.aborted && (e instanceof ErrorDefinitivo || job.attempts >= job.maxAttempts))
          await borrarArchivos(ctx.storage, [...resto.cuadros.map((c) => c.key), ...(audio ? [audio] : [])]);
        throw e;
      }
    }, { concurrency: 2 });

    const trabajo = (id: string) => ctx.queue.group(grupo(id))[0];
    function ver(id: string): VistaReferencia {
      const t = trabajo(id);
      if (!t) throw error(404, "No existe ese análisis");
      const u = t.status === "listo" ? ultima(id) : undefined;
      const r = t.result as Resultado | null;
      return {
        id, video: (t.payload as Carga).video, estado: t.status, etapa: t.stage, error: t.status === "fallido" ? t.error : null,
        resultado: u && r ? {
          key: u.key, analisis: u.analisis, plan: paraProducir(u.analisis).plan, frases: u.ajeno.frases.length,
          duracion: r.duracion, cortes: r.planos.length - 1, voz: r.voz, cuadros: r.cuadros, avisos: r.avisos ?? [],
        } : null,
      };
    }

    ctx.app.post("/api/referencias", async (c) => {
      const { key } = z.object({ key: AssetKey }).parse(await c.req.json());
      const info = await ctx.storage.head(key);
      if (!info) throw error(400, "No se encontró el video. Súbelo otra vez.");
      if (!info.contentType.startsWith("video/")) throw error(415, "Ese archivo no es un video. Usa MP4, MOV o WebM.");
      // El contenido es la identidad: subir otra vez el mismo archivo lleva al análisis que ya existe.
      const hash = createHash("sha256");
      await pipeline(createReadStream(await ctx.storage.local(key)), hash);
      // Cada invitado tiene el suyo: puede corregirlo sin cambiar el de otra persona.
      const contenido = hash.digest("hex"), { id: persona } = quien();
      const id = (persona ? createHash("sha256").update(`${contenido}|${persona}`).digest("hex") : contenido).slice(0, 32);
      ctx.services.recursos.anotar(grupo(id), "analisis", "Análisis de un anuncio");
      const t = ctx.queue.enqueue({ type: TIPO, groupId: grupo(id), key: `${TIPO}:${id}`, payload: { id, video: key } satisfies Carga });
      ctx.queue.retry(t.id);
      q.anotar.run(key, id);
      return c.json(ver(id), 202);
    });
    ctx.app.get("/api/referencias/:id", (c) => c.json(ver(c.req.param("id"))));
    ctx.app.put("/api/referencias/:id", async (c) => {
      const id = c.req.param("id");
      const analisis = Analisis.parse(await c.req.json());
      const u = ver(id).resultado && ultima(id);
      if (!u) throw error(409, "El análisis todavía no está listo.");
      if (JSON.stringify(analisis) !== JSON.stringify(u.analisis)) await guardar(id, analisis, u.ajeno);
      return c.json(ver(id));
    });
  },
} satisfies Modulo;
