// Paso «produccion»: manda cada guion aprobado al productor de su formato y guarda lo que va terminando.
import { createHash, randomUUID } from "node:crypto";
import type { ResultadoClipEscena, ResultadoImagenEscena } from "../../scenes/tipos.ts";
import type { Ctx, Trabajo } from "../../contracts.ts";
import { error } from "../projects/errores.ts";
import { ORDEN, type DefinicionPaso, type GuionProyecto, type Proyecto } from "../projects/tipos.ts";
import type {
  PedidoProduccion, PlanProduccion, ProduccionProyecto, ProductorFormato, ServicioProduccion, VideoProyecto, VideoTerminado, VistaVideoProyecto,
} from "./tipos.ts";

const TIPO_ENTREGA = "produccion.entrega";
interface CargaEntrega { guionId: string; nombre: string; jobId: string }

const activo = (t: Trabajo) => t.status === "pendiente" || t.status === "corriendo";
const roto = (t: Trabajo) => t.status === "fallido" || t.status === "cancelado";
const completo = (v: VideoProyecto) => v.plan.versiones.every((x) => v.versiones.some((y) => y.jobId === x.jobId));
const parteDe = (guionId: string, resto: string) => `${guionId}:${resto}`;
const entregaDe = (v: { nombre: string; jobId: string }, guionId: string) => ({
  type: TIPO_ENTREGA, key: `entrega:${v.jobId}`, dependsOn: [v.jobId], payload: { guionId, ...v } satisfies CargaEntrega,
});
const ETAPA: Record<string, keyof VistaVideoProyecto["etapas"]> = {
  "escena.imagen": "imagenes", "escena.clip": "clips", "voz.narracion": "voz", "voz.escena": "voz", "produccion.voz": "voz", "musica.generar": "voz",
};

export function crearProduccion(ctx: Ctx): { servicio: ServicioProduccion; paso: DefinicionPaso<"produccion"> } {
  const { proyectos, catalogo, queue } = { ...ctx.services, queue: ctx.queue };
  const productores = new Map<string, ProductorFormato>();

  const trabajosDe = (v: VideoProyecto) => v.trabajos.flatMap((id) => queue.get(id) ?? []);
  const productorDe = (p: Proyecto): ProductorFormato => {
    const r = productores.get(p.datos.formato);
    if (!r) throw error(409, `Producir videos de «${catalogo.formato(p.datos.formato).nombre}» todavía no está disponible.`);
    return r;
  };

  /** Encola un video, o un cambio suyo, y anota todos los trabajos en los que se apoya. */
  function encolar(p: Proyecto, g: GuionProyecto, prefijo: string, avatares: string[], hacer: (pedido: PedidoProduccion) => PlanProduccion) {
    const previos = new Set(queue.group(p.id).map((t) => t.id));
    const usados = new Set<string>();
    const plan = hacer({
      proyecto: p, guionId: g.id, guion: g.guion, avatares, prefijo,
      encolar({ key, ...t }) {
        const { id } = queue.enqueue({ ...t, groupId: p.id, key: `${prefijo}:${key}` });
        usados.add(id);
        return id;
      },
    });
    const trabajos = queue.group(p.id).filter((t) => t.type !== TIPO_ENTREGA && (!previos.has(t.id) || (usados.has(t.id) && t.status !== "listo"))).map((t) => t.id);
    return { plan, trabajos };
  }

  proyectos.registrarTrabajo<"produccion", CargaEntrega>("produccion", TIPO_ENTREGA, async ({ carga: { guionId, nombre, jobId } }) => {
    const { key, seconds, avisos, entrada } = queue.get(jobId)!.result as VideoTerminado;
    return (antes) => ({
      videos: (antes?.videos ?? []).map((v) => {
        const orden = v.plan.versiones.map((x) => x.nombre);
        if (v.guionId !== guionId || !v.plan.versiones.some((x) => x.jobId === jobId)) return v;
        const versiones = [...v.versiones.filter((x) => x.nombre !== nombre && orden.includes(x.nombre)), { nombre, jobId, key, seconds, avisos, ...(entrada && { entrada }) }];
        return { ...v, versiones: versiones.sort((a, b) => orden.indexOf(a.nombre) - orden.indexOf(b.nombre)) };
      }),
    });
  });

  function verVideo(p: Proyecto, v: VideoProyecto): VistaVideoProyecto {
    const trabajos = trabajosDe(v);
    const rotos = trabajos.filter(roto);
    const enMarcha = trabajos.some(activo);
    const listo = completo(v);
    const fallo = rotos.find((t) => t.status === "fallido");
    const estado = enMarcha ? "produciendo" : listo ? "listo" : fallo ? "fallido" : rotos.length ? "cancelado" : "produciendo";
    const etapas: VistaVideoProyecto["etapas"] = { imagenes: { hechas: 0, total: 0 }, clips: { hechas: 0, total: 0 }, voz: { hechas: 0, total: 0 }, montaje: { hechas: 0, total: 0 } };
    for (const t of trabajos) {
      const e = etapas[ETAPA[t.type] ?? "montaje"];
      e.total++;
      if (t.status === "listo") e.hechas++;
    }
    return {
      guionId: v.guionId, titulo: p.leer("guiones")?.guiones.find((g) => g.id === v.guionId)?.guion.titulo ?? "", estado,
      progreso: listo ? 1 : trabajos.length ? trabajos.reduce((s, t) => s + t.progress, 0) / trabajos.length : 0,
      error: estado === "fallido" || estado === "cancelado" ? (fallo ?? rotos[0])!.error : null, etapas,
      versiones: v.versiones.map(({ entrada: _, ...x }) => x),
      escenas: v.plan.escenas.map(({ numero, nombre, imagenJobId, clipJobId }) => {
        const imagen = imagenJobId ? queue.get(imagenJobId) : null, clip = clipJobId ? queue.get(clipJobId) : null;
        const piezas = [imagen, clip].filter((t) => !!t);
        const [manda] = [...piezas.filter((t) => t.status === "fallido"), ...piezas.filter((t) => t.status === "cancelado"), ...piezas.filter(activo), ...piezas];
        return {
          numero, ...(nombre && { nombre }), estado: manda?.status ?? "listo",
          progreso: piezas.length ? piezas.reduce((s, t) => s + t.progress, 0) / piezas.length : 1, error: manda && roto(manda) ? manda.error : null,
          ...(imagen?.result ? { imagenKey: (imagen.result as ResultadoImagenEscena).key } : {}),
          ...(clip?.result ? { clipKey: (clip.result as ResultadoClipEscena).key } : {}),
        };
      }),
      rehacible: !!productores.get(p.datos.formato)?.rehacer,
    };
  }

  const servicio: ServicioProduccion = {
    registrar(productor) {
      for (const f of productor.formatos) if (productores.has(f)) throw new Error(`El formato «${f}» ya tiene productor`);
      for (const f of productor.formatos) productores.set(f, productor);
    },
    estimar(id) {
      const p = proyectos.proyecto(id);
      const { guiones } = p.leer("guiones") ?? { guiones: [] };
      if (!guiones.length) throw error(409, "Primero genera los guiones.");
      const productor = productorDe(p);
      const videos = guiones.map((g) => ({ guionId: g.id, titulo: g.guion.titulo, estimacion: productor.estimar?.(p, g.guion) ?? null }));
      const sumar = (k: "minimo" | "maximo") => videos.reduce((s, v) => s + (v.estimacion?.[k] ?? 0), 0);
      return { videos, minimo: sumar("minimo"), maximo: sumar("maximo") };
    },
    ver(id) {
      const p = proyectos.proyecto(id);
      const videos = p.leer("produccion")?.videos ?? [];
      return { videos: videos.map((v) => verVideo(p, v)), avisos: [...new Set(videos.flatMap((v) => v.versiones.flatMap((x) => x.avisos)))] };
    },
    cancelar(id) {
      // Con la producción en marcha todo lo anterior está aprobado: no hay otros trabajos en el proyecto.
      if (proyectos.ver(id).pasos.find((x) => x.id === "produccion")!.estado === "generando") queue.cancelGroup(id);
      return servicio.ver(id);
    },
    rehacer(id, guionId, escena) {
      const p = proyectos.proyecto(id);
      const { guiones } = proyectos.exigir(id, "guiones");
      const g = guiones.find((x) => x.id === guionId), v = p.leer("produccion")?.videos.find((x) => x.guionId === guionId);
      if (!g || !v) throw error(404, "No existe ese video");
      const pasos = proyectos.ver(id).pasos;
      if (pasos.find((x) => x.id === "produccion")!.estado === "desactualizado") throw error(409, "Cambió un paso anterior: vuelve a producir los videos.");
      if (!v.plan.escenas.some((e) => e.numero === escena.numero)) throw error(404, `No existe la escena ${escena.numero}`);
      if (trabajosDe(v).some(activo)) throw error(409, "Este video se está produciendo. Espera a que termine.");
      if (!v.versiones.length) throw error(409, "Primero reintenta el video; después podrás rehacer escenas.");
      const productor = productorDe(p);
      if (!productor.rehacer) throw error(409, "En este formato no se puede rehacer una escena suelta.");
      ctx.db.exec("SAVEPOINT rehacer");
      try {
        const { plan, trabajos } = encolar(p, g, v.prefijo, v.avatares, (pedido) => productor.rehacer!(pedido, v.plan, escena));
        const nueva = plan.escenas.find((e) => e.numero === escena.numero)!;
        // Una pieza fallida se reintenta con su mismo trabajo, que no es nuevo.
        const todos = [...new Set([...[nueva.imagenJobId, nueva.clipJobId].filter((x) => !!x) as string[], ...trabajos])];
        proyectos.guardar(id, "produccion", (antes) => ({ videos: antes!.videos.map((x) => (x.guionId === guionId ? { ...x, plan, trabajos: todos } : x)) }));
        proyectos.seguir(id, "produccion", (antes) => ({
          ...Object.fromEntries(Object.entries(antes).filter(([parte]) => !parte.startsWith(parteDe(guionId, "")))),
          ...Object.fromEntries(todos.map((t) => [parteDe(guionId, t), t])),
        }));
        for (const x of plan.versiones) proyectos.agregarTrabajo(id, "produccion", parteDe(guionId, x.nombre), entregaDe(x, guionId));
        ctx.db.exec("RELEASE rehacer");
      } catch (e) {
        ctx.db.exec("ROLLBACK TO rehacer; RELEASE rehacer");
        throw e;
      }
      return servicio.ver(id);
    },
  };

  /** Archivos creados por los trabajos del proyecto. Los que subió la persona, las caras y la música no son suyos. */
  function archivosDe(p: Proyecto): string[] {
    const keys = new Set<string>();
    const mirar = (x: unknown): void => {
      if (Array.isArray(x)) return x.forEach(mirar);
      if (!x || typeof x !== "object") return;
      for (const [k, v] of Object.entries(x)) if (k === "key" || k === "porRevisar") { if (typeof v === "string") keys.add(v); } else mirar(v);
    };
    for (const t of queue.group(p.id)) {
      mirar(t.result);
      mirar(t.state);
      if (t.type === "voz.narracion") for (const k of ctx.services.audio.archivosDe(t.id)) keys.add(k);
    }
    for (const k of [...p.datos.brief.fotosProducto, p.datos.video]) if (k) keys.delete(k);
    return [...keys];
  }

  const paso: DefinicionPaso<"produccion"> = {
    id: "produccion", nombre: "Producción", orden: ORDEN.produccion,
    ejecutar(e) {
      const { proyecto: p, antes, repetir } = e;
      const productor = productorDe(p);
      const { guiones } = proyectos.exigir(p.id, "guiones");
      const personas = catalogo.formato(p.datos.formato).avatar ? proyectos.exigir(p.id, "avatar").personas : [];
      const avatares = personas.map((x) => x.avatarId);
      // Una persona pudo cambiar en su propia pantalla después de aprobarla aquí.
      const caras = avatares.length ? ctx.services.avatares.personas(avatares) : [];
      const faltan = productor.faltan?.(p) ?? [];
      if (faltan.length) throw error(409, [...new Set(faltan)].join(" "));

      const videos = guiones.map((g): VideoProyecto => {
        const huella = createHash("sha256").update(JSON.stringify([g.guion, g.escrito, personas, caras, p.datos, proyectos.brief(p.id)])).digest("hex").slice(0, 16);
        const previo = antes?.videos.find((v) => v.guionId === g.id);
        // Lo que no cambió se conserva; si quedó a medias, sigue desde donde iba.
        if (previo && previo.huella === huella && !repetir) return previo;
        const prefijo = randomUUID();
        return { guionId: g.id, huella, prefijo, avatares, versiones: previo?.versiones ?? [], ...encolar(p, g, prefijo, avatares, (pedido) => productor.producir(pedido)) };
      });
      e.guardar({ videos });
      for (const v of videos) {
        if (completo(v)) continue;
        for (const id of v.trabajos) { e.anotar(parteDe(v.guionId, id), id); queue.retry(id); }
        for (const x of v.plan.versiones) queue.retry(e.encolar(parteDe(v.guionId, x.nombre), entregaDe(x, v.guionId)).id);
      }
    },
    revisar: (p, { videos }) => ({
      porAceptar: videos.filter((v) => !completo(v)).map((v) => `No está listo el video de «${p.leer("guiones")?.guiones.find((g) => g.id === v.guionId)?.guion.titulo ?? v.guionId}».`),
    }),
    async borrar(p) {
      for (const k of archivosDe(p)) await ctx.storage.delete(k).catch((e) => console.warn(`No se pudo borrar ${k}: ${(e as Error).message}`));
    },
  };
  return { servicio, paso };
}
