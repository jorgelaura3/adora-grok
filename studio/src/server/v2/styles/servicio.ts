// Vuelve a montar un video terminado con otro estilo. Usa los mismos clips y voces: nunca pide nada al motor.
import { createHash, randomUUID } from "node:crypto";
import type { ContextoTrabajo, Ctx, Trabajo } from "../../contracts.ts";
import type { EntradaMontaje } from "../../montage/montar.ts";
import { ESTILO_BASE, ESTILOS } from "../../montage/styles/index.ts";
import { conLimite } from "../graphics/archivos.ts";
import type { VideoProyecto } from "../production/tipos.ts";
import { error } from "../projects/errores.ts";

const TIPO = "estilos.montaje";
const LIMITE_MONTAJE = 900;

export const ESQUEMA = `
  CREATE TABLE IF NOT EXISTS ediciones_v2 (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
    proyecto_id TEXT NOT NULL REFERENCES proyectos(id) ON DELETE CASCADE,
    guion_id TEXT NOT NULL, version TEXT NOT NULL,
    base TEXT NOT NULL, huella TEXT NOT NULL, estilo TEXT NOT NULL,
    job_id TEXT, elegida INTEGER NOT NULL DEFAULT 0, creado TEXT NOT NULL,
    entrada TEXT, avisos TEXT NOT NULL, key TEXT, seconds REAL
  );
  CREATE INDEX IF NOT EXISTS ediciones_v2_video ON ediciones_v2 (proyecto_id, guion_id);
`;

export interface EstiloEdicion { id: string; nombre: string; descripcion: string }
export interface VistaEdicion {
  id: string;
  /** Nombre de la versión del video a la que pertenece, p. ej. «Voz original». */
  version: string;
  estilo: string; creado: string;
  estado: Trabajo["status"]; progreso: number; etapa: string; error: string | null;
  /** true si es la que se ve y se entrega. */
  actual: boolean;
  /** Solo cuando está lista. */
  key?: string; seconds?: number; avisos: string[];
}
export interface ServicioEstilos {
  listar(): EstiloEdicion[];
  /** Todas las ediciones de un video, de la más antigua a la más nueva. */
  ver(proyectoId: string, guionId: string): VistaEdicion[];
  /** Sin `version` cambia todas las del video. Queda a la vista el último estilo pedido; uno ya montado se recupera al instante. */
  reeditar(proyectoId: string, guionId: string, p: { estilo: string; version?: string }): VistaEdicion[];
  /** Vuelve a una edición ya montada. */
  usar(proyectoId: string, guionId: string, edicionId: string): VistaEdicion[];
  /** Detiene una edición en marcha; el video a la vista no cambia. */
  cancelar(proyectoId: string, guionId: string, edicionId: string): VistaEdicion[];
  /** La producción avisa de cada video que entrega. Con `mismoEstilo`, si no viene con el que se eligió, encarga ese cambio. */
  entregada(proyectoId: string, guionId: string, nueva: Version, anterior?: Version, mismoEstilo?: boolean): void;
  /** El último estilo que pidió la persona para esa versión, esté montado o en marcha. */
  elegido(proyectoId: string, guionId: string, version: Version): string | undefined;
  /** true si algún video del proyecto está por cambiar de estilo. */
  enMarcha(proyectoId: string): boolean;
}
declare module "../../contracts.ts" { interface Servicios { estilos: ServicioEstilos } }

type Version = VideoProyecto["versiones"][number];
interface Fila {
  seq: number; id: string; proyecto_id: string; guion_id: string; version: string;
  /** Montaje de producción del que salió: si ya no es el vigente, la edición no reemplaza al video nuevo. */
  base: string;
  /** Resume las piezas y textos, sin el estilo. */
  huella: string;
  estilo: string; job_id: string | null;
  /** 1 en la última que se pidió: al terminar pasa a ser la que se ve. */
  elegida: number;
  creado: string; entrada: string; avisos: string; key: string | null; seconds: number | null;
}

const huellaDe = ({ estilo: _, ...piezas }: EntradaMontaje) => createHash("sha256").update(JSON.stringify(piezas)).digest("hex").slice(0, 16);

export function crearEstilos(ctx: Ctx): ServicioEstilos {
  const { db, queue } = ctx, { proyectos, catalogo } = ctx.services;
  const q = {
    crear: db.prepare(`INSERT INTO ediciones_v2 (id, proyecto_id, guion_id, version, base, huella, estilo, job_id, elegida, creado, entrada, avisos, key, seconds)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    porId: db.prepare("SELECT * FROM ediciones_v2 WHERE id = ?"),
    elegidas: db.prepare("SELECT * FROM ediciones_v2 WHERE proyecto_id = ? AND elegida = 1 AND key IS NULL"),
    delVideo: db.prepare("SELECT * FROM ediciones_v2 WHERE proyecto_id = ? AND guion_id = ? ORDER BY seq"),
    terminar: db.prepare("UPDATE ediciones_v2 SET key = ?, seconds = ? WHERE id = ?"),
    elegir: db.prepare("UPDATE ediciones_v2 SET elegida = (id = ?) WHERE proyecto_id = ? AND guion_id = ? AND version = ?"),
    borrar: db.prepare("DELETE FROM ediciones_v2 WHERE id = ?"),
  };
  const fila = (id: string) => q.porId.get(id) as unknown as Fila | undefined;
  const filas = (p: string, g: string) => q.delVideo.all(p, g) as unknown as Fila[];
  function atomico<T>(fn: () => T): T {
    db.exec("SAVEPOINT estilos");
    try { const r = fn(); db.exec("RELEASE estilos"); return r; }
    catch (e) { db.exec("ROLLBACK TO estilos; RELEASE estilos"); throw e; }
  }

  function videoDe(proyectoId: string, guionId: string): VideoProyecto {
    const v = proyectos.leer(proyectoId, "produccion")?.videos.find((x) => x.guionId === guionId);
    if (!v) throw error(404, "No existe ese video");
    return v;
  }
  const crear = (p: string, g: string, v: Version, estilo: string, listo: boolean): Fila => {
    const id = randomUUID(), entrada: EntradaMontaje | null = v.entrada ? { ...v.entrada, estilo } : null;
    const jobId = listo ? null : queue.enqueue({ type: TIPO, groupId: p, payload: { edicionId: id }, maxAttempts: 2 }).id;
    q.crear.run(id, p, g, v.nombre, v.jobId, entrada ? huellaDe(entrada) : "", estilo, jobId, 0, new Date().toISOString(),
      JSON.stringify(entrada), JSON.stringify(v.avisos), listo ? v.key : null, listo ? v.seconds : null);
    return fila(id)!;
  };
  /** El video a la vista entra en la lista, así siempre se puede volver a él. */
  function anotarVigentes(p: string, g: string, versiones: Version[]) {
    const vistas = new Set(filas(p, g).map((f) => f.key));
    for (const v of versiones) if (!vistas.has(v.key)) crear(p, g, v, v.entrada?.estilo ?? ESTILO_BASE, true);
  }
  /** Lo pone como el video que se entrega. `jobId` no cambia: es el montaje que la producción da por hecho. */
  function mostrar(f: Fila) {
    const entrada = JSON.parse(f.entrada) as EntradaMontaje | null;
    proyectos.guardar(f.proyecto_id, "produccion", (antes) => ({
      videos: antes!.videos.map((v) => (v.guionId !== f.guion_id ? v : {
        ...v, versiones: v.versiones.map((x): Version => (x.nombre !== f.version ? x
          : { nombre: x.nombre, jobId: x.jobId, key: f.key!, seconds: f.seconds!, avisos: JSON.parse(f.avisos), ...(entrada && { entrada }) })),
      })),
    }));
  }
  const estadoDe = (f: Fila) => (f.key ? "listo" : queue.get(f.job_id!)?.status ?? "cancelado");
  const enMarcha = (f: Fila) => ["pendiente", "corriendo"].includes(estadoDe(f));

  queue.register(TIPO, async ({ edicionId }: { edicionId: string }, { signal, progress }: ContextoTrabajo) => {
    const f = fila(edicionId);
    // Ya guardada antes de una caída, o de un proyecto borrado.
    if (!f || f.key) return f ? { key: f.key, seconds: f.seconds } : null;
    const r = await conLimite(signal, LIMITE_MONTAJE, "Cambiar el estilo", (s) =>
      ctx.services.montaje.montar(JSON.parse(f.entrada) as EntradaMontaje, { signal: s, onProgress: progress }));
    const guardada = !signal.aborted && atomico(() => {
      const ahora = fila(edicionId);
      if (!ahora) return false;
      q.terminar.run(r.key, r.seconds, edicionId);
      const vigente = proyectos.leer(f.proyecto_id, "produccion")?.videos.find((v) => v.guionId === f.guion_id)?.versiones.find((v) => v.nombre === f.version);
      if (ahora.elegida && vigente?.jobId === f.base) mostrar({ ...ahora, key: r.key, seconds: r.seconds });
      return true;
    });
    if (!guardada) {
      await ctx.storage.delete(r.key).catch(() => {});
      signal.throwIfAborted();
      return null;
    }
    return r;
  }, { concurrency: 2 });

  const servicio: ServicioEstilos = {
    listar: () => [
      { id: ESTILO_BASE, nombre: ESTILOS[ESTILO_BASE]!.nombre, descripcion: "Letras blancas con contorno; la palabra que suena, en amarillo." },
      ...catalogo.todo.opciones.estilo.filter((o) => ESTILOS[o.id]).map(({ id, nombre, descripcion }) => ({ id, nombre, descripcion })),
    ],
    ver(p, g) {
      const { versiones } = videoDe(p, g);
      atomico(() => anotarVigentes(p, g, versiones));
      return filas(p, g).map((f) => {
        const t = f.job_id ? queue.get(f.job_id) : null, estado = estadoDe(f);
        return {
          id: f.id, version: f.version, estilo: f.estilo, creado: f.creado, estado, progreso: f.key ? 1 : t?.progress ?? 0, etapa: t?.stage ?? "",
          error: estado === "fallido" || estado === "cancelado" ? t?.error ?? null : null,
          actual: !!f.key && versiones.some((v) => v.nombre === f.version && v.key === f.key),
          ...(f.key && { key: f.key, seconds: f.seconds! }), avisos: JSON.parse(f.avisos),
        };
      });
    },
    reeditar(p, g, { estilo, version }) {
      if (!Object.hasOwn(ESTILOS, estilo)) throw error(400, `No existe el estilo «${estilo}».`);
      const { versiones } = videoDe(p, g);
      if (!versiones.length) throw error(409, "El video todavía no está listo.");
      const elegidas = version === undefined ? versiones : versiones.filter((v) => v.nombre === version);
      if (!elegidas.length) throw error(404, `Este video no tiene la versión «${version}».`);
      if (elegidas.some((v) => !v.entrada)) throw error(409, "Este video es anterior a los estilos. Vuelve a producirlo para poder cambiarlo.");
      atomico(() => {
        anotarVigentes(p, g, versiones);
        for (const v of elegidas) {
          const huella = huellaDe(v.entrada!);
          const iguales = filas(p, g).filter((f) => f.version === v.nombre && f.huella === huella && f.estilo === estilo);
          const previa = iguales.find((f) => f.key === v.key) ?? iguales.findLast((f) => f.key) ?? iguales.findLast((f) => enMarcha(f) && f.base === v.jobId);
          // Un intento que no salió se reemplaza: no hay nada suyo que conservar.
          if (!previa) for (const f of iguales) if (!enMarcha(f)) q.borrar.run(f.id);
          const f = previa ?? crear(p, g, v, estilo, false);
          q.elegir.run(f.id, p, g, v.nombre);
          if (f.key && f.key !== v.key) mostrar(f);
        }
      });
      return servicio.ver(p, g);
    },
    usar(p, g, edicionId) {
      const f = filas(p, g).find((x) => x.id === edicionId);
      if (!f) throw error(404, "No existe esa edición");
      if (!f.key) throw error(409, "Esa edición no está lista.");
      if (!videoDe(p, g).versiones.some((v) => v.nombre === f.version)) throw error(409, `El video ya no tiene la versión «${f.version}».`);
      atomico(() => {
        q.elegir.run(f.id, p, g, f.version);
        if (!videoDe(p, g).versiones.some((v) => v.nombre === f.version && v.key === f.key)) mostrar(f);
      });
      return servicio.ver(p, g);
    },
    cancelar(p, g, edicionId) {
      const f = filas(p, g).find((x) => x.id === edicionId);
      if (!f) throw error(404, "No existe esa edición");
      if (f.job_id) queue.cancelGroup(p, [f.job_id]);
      return servicio.ver(p, g);
    },
    entregada(p, g, nueva, anterior, mismoEstilo) {
      const estilo = mismoEstilo && anterior ? servicio.elegido(p, g, anterior) : undefined;
      atomico(() => {
        anotarVigentes(p, g, anterior ? [anterior, nueva] : [nueva]);
        // Lo que se estaba montando con el video anterior ya no lo reemplaza.
        if (anterior && anterior.jobId !== nueva.jobId) q.elegir.run("", p, g, nueva.nombre);
        if (!estilo || !nueva.entrada || estilo === (nueva.entrada.estilo ?? ESTILO_BASE)) return;
        q.elegir.run(crear(p, g, nueva, estilo, false).id, p, g, nueva.nombre);
      });
    },
    elegido(p, g, v) {
      const pedida = filas(p, g).find((f) => f.version === v.nombre && f.elegida && enMarcha(f) && f.base === v.jobId);
      return pedida?.estilo ?? (v.entrada && (v.entrada.estilo ?? ESTILO_BASE));
    },
    enMarcha: (p) => (q.elegidas.all(p) as unknown as Fila[]).some(enMarcha),
  };
  return servicio;
}
