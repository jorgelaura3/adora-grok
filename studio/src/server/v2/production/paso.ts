// Paso «produccion»: manda cada guion aprobado al productor de su formato y guarda lo que va terminando.
import { createHash, randomUUID } from "node:crypto";
import type { CargaClip, ResultadoClipEscena, ResultadoImagenEscena } from "../../scenes/tipos.ts";
import { ErrorDefinitivo, type Ctx, type Trabajo } from "../../contracts.ts";
import { ESTILO_BASE } from "../../montage/styles/index.ts";
import type {} from "../styles/servicio.ts";
import { error } from "../projects/errores.ts";
import type { Previsto } from "../../costs/tipos.ts";
import { CALIDAD_NORMAL, type Guion } from "../../../shared/schemas.ts";
import { sinGuion, TEXTO, textoDe } from "../../costs/prever.ts";
import { comprobarMotor, motorPorDefecto } from "../../engines/registry.ts";
import { revisaClips } from "../../review/clip.ts";
import { conCalidadPosible } from "../../scenes/calidad.ts";
import { prepararDatos } from "../projects/datos.ts";
import { guionSupuesto } from "../../v1/supuesto.ts";
import { hablan, medidas } from "../projects/medidas.ts";
import { personasDe } from "./avatar.ts";
import { previstosDe } from "./costo.ts";
import { ORDEN, type DefinicionPaso, type GuionProyecto, type Proyecto } from "../projects/tipos.ts";
import type {
  Estimacion, PedidoProduccion, PlanProduccion, ProduccionProyecto, ProductorFormato, ServicioProduccion, VideoProyecto, VideoTerminado, VistaVideoProyecto,
} from "./tipos.ts";

/** La estrategia, los ángulos y el guion: cada uno se pide corregir una vez si trae defectos. */
const TEXTOS = 3;
const TIPO_ENTREGA = "produccion.entrega";
interface CargaEntrega { guionId: string; nombre: string; jobId: string; /** Mantiene el estilo que la persona eligió para el video anterior. */ mismoEstilo?: true }

const activo = (t: Trabajo) => t.status === "pendiente" || t.status === "corriendo";
const roto = (t: Trabajo) => t.status === "fallido" || t.status === "cancelado";
const completo = (v: VideoProyecto) => v.plan.versiones.every((x) => v.versiones.some((y) => y.jobId === x.jobId));
const suma = (ps: Previsto[], k: "minimo" | "maximo") => ps.reduce((s, x) => s + x[k], 0);
const parteDe = (guionId: string, resto: string) => `${guionId}:${resto}`;
const entregaDe = (v: { nombre: string; jobId: string }, guionId: string, mismoEstilo = false) => ({
  type: TIPO_ENTREGA, key: `entrega:${v.jobId}`, dependsOn: [v.jobId], payload: { guionId, ...v, ...(mismoEstilo && { mismoEstilo }) } satisfies CargaEntrega,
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

  const faltantes = ctx.db.prepare(`WITH RECURSIVE n(id) AS (
      SELECT value FROM json_each(?) UNION SELECT d.depende_de FROM trabajos_dependencias d JOIN n ON d.trabajo_id = n.id
    ) SELECT t.id FROM trabajos t JOIN n ON n.id = t.id WHERE t.status <> 'listo' ORDER BY t.seq`);

  /** Encola un video, o un cambio suyo, y anota los trabajos nuevos y todo lo que aún falta para montarlo. */
  function encolar(p: Proyecto, g: GuionProyecto, prefijo: string, avatares: string[], anterior: PlanProduccion | undefined, hacer: (pedido: PedidoProduccion) => PlanProduccion) {
    const previos = new Set(queue.group(p.id).map((t) => t.id));
    const plan = hacer({
      proyecto: p, guionId: g.id, guion: g.guion, avatares, prefijo, ...(anterior && { anterior }),
      encolar: ({ key, ...t }) => queue.enqueue({ ...t, groupId: p.id, key: `${prefijo}:${key}` }).id,
    });
    const faltan = new Set(faltantes.all(JSON.stringify(plan.versiones.map((v) => v.jobId))).map((f) => f.id as string));
    const trabajos = queue.group(p.id).filter((t) => t.type !== TIPO_ENTREGA && (!previos.has(t.id) || faltan.has(t.id))).map((t) => t.id);
    return { plan, trabajos };
  }

  type Version = VideoProyecto["versiones"][number];
  const versionDe = (nombre: string, jobId: string): Version => {
    const { key, seconds, avisos, entrada } = queue.get(jobId)!.result as VideoTerminado;
    return { nombre, jobId, key, seconds, avisos, ...(entrada && { entrada }) };
  };

  proyectos.registrarTrabajo<"produccion", CargaEntrega>("produccion", TIPO_ENTREGA, async ({ proyecto, carga: { guionId, nombre, jobId, mismoEstilo } }) => {
    const nueva = versionDe(nombre, jobId);
    return (antes) => ({
      videos: (antes?.videos ?? []).map((v) => {
        const orden = v.plan.versiones.map((x) => x.nombre);
        if (v.guionId !== guionId || !v.plan.versiones.some((x) => x.jobId === jobId)) return v;
        ctx.services.estilos.entregada(proyecto.id, guionId, nueva, v.versiones.find((x) => x.nombre === nombre), mismoEstilo);
        const versiones = [...v.versiones.filter((x) => x.nombre !== nombre && orden.includes(x.nombre)), nueva];
        return { ...v, versiones: versiones.sort((a, b) => orden.indexOf(a.nombre) - orden.indexOf(b.nombre)) };
      }),
    });
  });

  /** Rehacer una escena se monta ya con el estilo elegido después de producir. */
  function conSuEstilo(p: Proyecto, v: VideoProyecto): Proyecto {
    const estilo = v.versiones[0] && ctx.services.estilos.elegido(p.id, v.guionId, v.versiones[0]);
    return estilo && estilo !== (p.datos.opciones.estilo ?? ESTILO_BASE) ? { ...p, datos: { ...p.datos, opciones: { ...p.datos.opciones, estilo } } } : p;
  }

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

  function previstos(p: Proyecto, guion: Guion, e: Estimacion): Previsto[] {
    const { archivo, avatar } = catalogo.formato(p.datos.formato);
    return previstosDe(e, guion, {
      motor: p.motor, calidad: p.datos.calidad, revisaClips: revisaClips(ctx, p.motor), maxCorrecciones: ctx.services.maxCorreccionesImagen ?? 0, conPersona: avatar,
      // Con grabación de pantalla, las fotos solo salen en la tarjeta final.
      fotos: archivo?.tipo === "video" && !e.detalleClips ? [] : p.datos.brief.fotosProducto,
    });
  }
  /** Lo que se pediría para un video de esa duración, antes de tener su guion. */
  function supuestos(p: Proyecto): Previsto[] {
    const formato = catalogo.formato(p.datos.formato), { personas, avatar } = formato, { clips, segundosPorEscena } = medidas(formato, p.datos.duracion);
    const guion = guionSupuesto({ clips, guionPropio: "" }, avatar && hablan(formato) ? "dialogo" : "narrador", segundosPorEscena);
    if (personas === 2) guion.escenas.forEach((x, i) => { x.hablante = i % 2 ? "Luis" : "Ana"; });
    const e = productores.get(p.datos.formato)?.estimar?.(p, guion);
    return e ? previstos(p, guion, e) : [];
  }
  const o409 = <T>(calcular: () => T): T => {
    try { return calcular(); } catch (e) { throw e instanceof ErrorDefinitivo ? error(409, e.message) : e; }
  };
  /** Con todo ya encolado: si algo no se puede pedir o no tiene precio, no queda nada en marcha. */
  const exigirPrecio = (trabajos: string[]) => o409(() => ctx.services.costos.calcular(ctx.services.costos.prever(
    trabajos.flatMap((id) => queue.get(id) ?? []).filter((t) => t.status !== "listo"),
  )));

  const servicio: ServicioProduccion = {
    registrar(productor) {
      for (const f of productor.formatos) if (productores.has(f)) throw new Error(`El formato «${f}» ya tiene productor`);
      for (const f of productor.formatos) productores.set(f, productor);
    },
    formatos: () => [...productores.keys()],
    estimar(id) {
      const p = proyectos.proyecto(id);
      const { guiones } = p.leer("guiones") ?? { guiones: [] };
      if (!guiones.length) throw error(409, "Primero genera los guiones.");
      const productor = productorDe(p);
      // Un solo diseño sirve a todos los videos del proyecto.
      const pedidos: Previsto[] = ctx.services.cierres.estimar(p.datos.brief, p.motor);
      const delCierre = { minimo: suma(pedidos, "minimo"), maximo: suma(pedidos, "maximo") };
      const videos = guiones.map((g) => {
        const e = productor.estimar?.(p, g.guion);
        if (!e) return { guionId: g.id, titulo: g.guion.titulo, estimacion: null };
        pedidos.push(...previstos(p, g.guion, e).map((x) => (x.pedido.kind === "video" ? { ...x, pedido: conCalidadPosible(ctx, p.motor, x.pedido) } : x)));
        const { detalleClips: _, locucion: _l, ...estimacion } = e;
        return { guionId: g.id, titulo: g.guion.titulo, estimacion };
      });
      const sumar = (k: "minimo" | "maximo") => videos.reduce((s, v) => s + (v.estimacion?.[k] ?? 0), delCierre[k]);
      return { videos, minimo: sumar("minimo"), maximo: sumar("maximo"), ...o409(() => ({ costo: ctx.services.costos.calcular(pedidos), desglose: ctx.services.costos.desglosar(pedidos) })) };
    },
    comprobarPrecio(p) { ctx.services.costos.calcular([...ctx.services.cierres.estimar(p.datos.brief, p.motor), ...supuestos(p)]); },
    cotizar(datos, motor = motorPorDefecto(ctx.config.env)) {
      const p: Proyecto = { id: "", motor, creado: "", datos: prepararDatos(ctx, datos), leer: () => null, version: () => 0 };
      try {
        comprobarMotor(ctx.engines, ["text"], motor);
        return ctx.services.costos.cotizar([
          { motor, pedido: TEXTO, minimo: TEXTOS - 1, maximo: (TEXTOS - 1) * 2 },
          { motor, pedido: textoDe(medidas(catalogo.formato(p.datos.formato), p.datos.duracion).clips), minimo: 1, maximo: 2 }, ...ctx.services.cierres.estimar(p.datos.brief, motor), ...sinGuion(supuestos(p)),
        ], p.datos.calidad ?? CALIDAD_NORMAL);
      } catch (e) { throw e instanceof ErrorDefinitivo ? error(400, e.message) : e; }
    },
    ver(id) {
      const p = proyectos.proyecto(id);
      const videos = p.leer("produccion")?.videos ?? [];
      return { videos: videos.map((v) => verVideo(p, v)), avisos: [...new Set(videos.flatMap((v) => v.versiones.flatMap((x) => x.avisos)))] };
    },
    cancelar(id) {
      // En el mismo grupo puede haber un guion ajustándose, que no es de la producción.
      queue.cancelGroup(id, proyectos.leer(id, "produccion")?.videos.flatMap((v) => v.trabajos) ?? []);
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
      // Un video aprobado como estaba, después de cambiar de persona, rehace sus escenas con la de ahora.
      const avatares = v.avatares.length ? p.leer("avatar")!.personas.map((x) => x.avatarId) : [];
      ctx.db.exec("SAVEPOINT rehacer");
      try {
        const { plan: pedido, trabajos } = encolar(conSuEstilo(p, v), g, v.prefijo, avatares, undefined, (pedido) => productor.rehacer!(pedido, v.plan, escena));
        // Con otra persona, ni la pieza ni el video son ya los que dicen sus resúmenes: al volver a producir no se dan por buenos.
        const quien = (x: PlanProduccion) => JSON.stringify((queue.get(x.escenas.find((e) => e.numero === escena.numero)?.clipJobId ?? "")?.payload as CargaClip | undefined)?.personas);
        const otraCara = quien(pedido) !== quien(v.plan);
        const plan = otraCara ? { ...pedido, escenas: pedido.escenas.map((e) => (e.numero === escena.numero ? { ...e, huellas: undefined } : e)) } : pedido;
        // Repetir un cambio que se canceló o falló retoma sus mismos trabajos, también el montaje.
        for (const t of trabajos) queue.retry(t);
        exigirPrecio(trabajos);
        proyectos.guardar(id, "produccion", (antes) => ({ videos: antes!.videos.map((x) => (x.guionId === guionId ? { ...x, avatares, plan, trabajos, ...(otraCara && { huella: "" }) } : x)) }));
        proyectos.seguir(id, "produccion", (antes) => ({
          ...Object.fromEntries(Object.entries(antes).filter(([parte]) => !parte.startsWith(parteDe(guionId, "")))),
          ...Object.fromEntries(trabajos.map((t) => [parteDe(guionId, t), t])),
        }));
        for (const x of plan.versiones) proyectos.agregarTrabajo(id, "produccion", parteDe(guionId, x.nombre), entregaDe(x, guionId, true));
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
    for (const k of [...p.datos.brief.fotosProducto, p.datos.video, p.datos.brief.cierre?.imagen]) if (k) keys.delete(k);
    return [...keys];
  }

  const paso: DefinicionPaso<"produccion"> = {
    id: "produccion", nombre: "Producción", orden: ORDEN.produccion,
    ejecutar(e) {
      const { proyecto: p, antes, repetir } = e;
      const productor = productorDe(p);
      const { guiones } = proyectos.exigir(p.id, "guiones");
      const elegidas = catalogo.formato(p.datos.formato).avatar ? proyectos.exigir(p.id, "avatar") : null;
      const avatares = (elegidas?.personas ?? []).map((x) => x.avatarId);
      const caras = avatares.length ? personasDe(ctx, p, avatares) : [];
      const faltan = productor.faltan?.(p) ?? [];
      if (faltan.length) throw error(409, [...new Set(faltan)].join(" "));

      const videos = guiones.map((g): VideoProyecto => {
        const huella = createHash("sha256").update(JSON.stringify([g.guion, g.escrito, elegidas, caras, p.datos, proyectos.brief(p.id)])).digest("hex").slice(0, 16);
        const previo = antes?.videos.find((v) => v.guionId === g.id);
        // Lo que no cambió se conserva; si quedó a medias, sigue desde donde iba.
        if (previo && previo.huella === huella && !repetir) return previo;
        const base = productor.reutiliza && !repetir ? previo : undefined;
        const prefijo = base?.prefijo ?? randomUUID();
        const hecho = encolar(p, g, prefijo, avatares, base?.plan, (pedido) => productor.producir(pedido));
        exigirPrecio(hecho.trabajos);
        // Un montaje que ya existía se entrega aquí: su trabajo de entrega no vuelve a correr.
        const versiones = hecho.plan.versiones.flatMap(({ nombre, jobId }) =>
          queue.get(jobId)!.status === "listo" ? [versionDe(nombre, jobId)] : previo?.versiones.filter((x) => x.nombre === nombre) ?? []);
        for (const x of versiones) ctx.services.estilos.entregada(p.id, g.id, x, previo?.versiones.find((y) => y.nombre === x.nombre));
        return { guionId: g.id, huella, prefijo, avatares, versiones, ...hecho };
      });
      e.guardar({ videos });
      for (const v of videos) {
        if (completo(v)) continue;
        for (const id of v.trabajos) { e.anotar(parteDe(v.guionId, id), id); queue.retry(id); }
        for (const x of v.plan.versiones) queue.retry(e.encolar(parteDe(v.guionId, x.nombre), entregaDe(x, v.guionId)).id);
      }
    },
    revisar: (p, { videos }) => ({
      faltan: ctx.services.estilos.enMarcha(p.id) ? ["Se está cambiando el estilo de un video. Espera a que termine o cancélalo."] : [],
      porAceptar: videos.filter((v) => !completo(v)).map((v) => `No está listo el video de «${p.leer("guiones")?.guiones.find((g) => g.id === v.guionId)?.guion.titulo ?? v.guionId}».`),
    }),
    async borrar(p) {
      for (const k of archivosDe(p)) await ctx.storage.delete(k).catch((e) => console.warn(`No se pudo borrar ${k}: ${(e as Error).message}`));
    },
  };
  return { servicio, paso };
}
