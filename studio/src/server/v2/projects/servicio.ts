// Mecanismo de pasos: qué paso toca, qué está aprobado o desactualizado y cómo se genera sin repetir gasto.
// No sabe nada de estrategias ni guiones; eso lo pone cada `DefinicionPaso`.
import { randomUUID } from "node:crypto";
import { ErrorDefinitivo, type Ctx, type Trabajo } from "../../contracts.ts";
import { comprobarMotor, motorPorDefecto } from "../../engines/registry.ts";
import { opcionesDeTrabajo } from "../../script/pedir.ts";
import { conHechos } from "./contexto.ts";
import { prepararDatos } from "./datos.ts";
import { error } from "./errores.ts";
import type { FilaPaso, FilaProyecto, Tabla } from "./tabla.ts";
import type { Aplicar, DefinicionPaso, Ejecucion, EstadoPaso, IdPaso, Pasos, Proyecto, ServicioProyectos, TrabajoDePaso, VistaPaso, VistaProyecto } from "./tipos.ts";

type Def = DefinicionPaso<IdPaso, any>;
interface CargaPaso { proyectoId: string; parte: string }

export function crearProyectos(ctx: Ctx, tabla: Tabla): ServicioProyectos {
  const defs: Def[] = [];

  const filaDe = (id: string): FilaProyecto => {
    const f = tabla.get(id);
    if (!f) throw error(404, "No existe ese proyecto");
    return f;
  };
  const proyectoDe = ({ id, motor, creado }: FilaProyecto): Proyecto => ({
    id, motor, creado,
    datos: tabla.paso(id, "datos").datos as Proyecto["datos"],
    leer: (paso) => tabla.paso(id, paso).datos as any,
    version: (paso) => tabla.paso(id, paso).version,
  });
  /** Los pasos que recorre este proyecto, en orden. */
  const pasosDe = (p: Proyecto) => defs.filter((d) => d.aplica?.(p.datos) ?? true);
  function defDe(p: Proyecto, paso: string): Def {
    const d = pasosDe(p).find((x) => x.id === paso);
    if (!d) throw error(404, "Este proyecto no tiene ese paso");
    return d;
  }
  const anteriores = (p: Proyecto, d: Def) => { const todos = pasosDe(p); return todos.slice(0, todos.indexOf(d)); };
  const baseDe = (p: Proyecto, d: Def) => anteriores(p, d).map((a) => `${a.id}:${p.version(a.id)}`).join(" ");

  const trabajosDe = (f: FilaPaso) => Object.entries(f.trabajos).flatMap(([parte, id]) => {
    const t = ctx.queue.get(id);
    return t ? [{ parte, t }] : [];
  });
  const enMarcha = ({ t }: { t: Trabajo }) => t.status === "pendiente" || t.status === "corriendo";
  const roto = ({ t }: { t: Trabajo }) => t.status === "fallido" || t.status === "cancelado";
  const viejo = (p: Proyecto, d: Def, f: FilaPaso) => f.datos !== null && f.base !== null && f.base !== baseDe(p, d);

  function verPaso(p: Proyecto, d: Def): VistaPaso {
    const f = tabla.paso(p.id, d.id);
    const trabajos = trabajosDe(f);
    const rotos = trabajos.filter(roto);
    const estado: EstadoPaso = trabajos.some(enMarcha) ? "generando"
      : f.datos === null ? (rotos.length ? "fallido" : "pendiente")
        : viejo(p, d, f) ? "desactualizado"
          : f.aprobado ? "aprobado"
            : rotos.length ? "fallido" : "listo";
    return {
      id: d.id, nombre: d.nombre, estado, generable: !!d.ejecutar, version: f.version, datos: f.datos as any,
      progreso: trabajos.length ? trabajos.reduce((s, { t }) => s + t.progress, 0) / trabajos.length : f.datos === null ? 0 : 1,
      // El que falló de verdad explica más que los cancelados por él.
      error: (rotos.find(({ t }) => t.status === "fallido") ?? rotos[0])?.t.error ?? null,
      partes: Object.fromEntries(trabajos.filter(({ t }) => t.status !== "listo")
        .map(({ parte, t }) => [parte, { estado: t.status, progreso: t.progress, error: t.status === "fallido" || t.status === "cancelado" ? t.error : null }])),
    };
  }
  function verFila(f: FilaProyecto): VistaProyecto {
    const p = proyectoDe(f);
    const pasos = pasosDe(p).map((d) => verPaso(p, d)), pedidoPor = ctx.services.recursos.pedidoPor(f.id);
    return {
      id: f.id, nombre: p.datos.brief.marca, formato: p.datos.formato, creado: f.creado, actualizado: f.actualizado,
      actual: pasos.find((x) => x.estado !== "aprobado")?.id ?? null, pasos, ...(pedidoPor && { pedidoPor }),
      ...(p.motor && { motor: { id: p.motor, nombre: ctx.engines.list().find((m) => m.id === p.motor)?.nombre ?? p.motor } }),
    };
  }
  const ver = (id: string) => verFila(filaDe(id));

  function abrir(id: string, paso: string) {
    const p = proyectoDe(filaDe(id));
    const d = defDe(p, paso);
    return { p, d, f: tabla.paso(id, paso) };
  }
  /** Nada avanza sin que la persona haya aprobado lo anterior. */
  function exigirAnteriores(p: Proyecto, d: Def) {
    for (const a of anteriores(p, d)) {
      const { estado } = verPaso(p, a);
      if (estado !== "aprobado")
        throw error(409, estado === "desactualizado" ? `«${a.nombre}» quedó desactualizado: vuelve a generarlo o apruébalo antes de seguir.` : `Primero aprueba «${a.nombre}».`);
    }
  }
  const exigirQuieto = (f: FilaPaso, d: Def) => {
    if (trabajosDe(f).some(enMarcha)) throw error(409, `«${d.nombre}» se está generando. Espera a que termine.`);
  };

  /** Devuelve false si el resultado es el mismo. */
  function poner(f: FilaPaso, datos: unknown): boolean {
    if (JSON.stringify(datos) === JSON.stringify(f.datos)) return false;
    Object.assign(f, { datos, version: f.version + 1, aprobado: false });
    return true;
  }
  const encolar = (id: string, f: FilaPaso, parte: string, { payload, ...t }: TrabajoDePaso) => {
    const job = ctx.queue.enqueue({ maxAttempts: 2, ...t, groupId: id, payload: { ...payload, proyectoId: id, parte } satisfies CargaPaso });
    f.trabajos[parte] = job.id;
    return job;
  };

  function guardar(id: string, paso: IdPaso, aplicar: (antes: any, version: number) => unknown) {
    tabla.atomico(() => {
      const { p, d, f } = abrir(id, paso);
      if (poner(f, aplicar(f.datos, f.version + 1))) f.base ??= baseDe(p, d);
      tabla.guardarPaso(id, paso, f);
    });
    return ver(id);
  }

  const servicio: ServicioProyectos = {
    registrarPaso(def) {
      if (defs.some((d) => d.id === def.id)) throw new Error(`El paso «${def.id}» ya está registrado`);
      defs.push(def as unknown as Def);
      defs.sort((a, b) => a.orden - b.orden);
    },
    registrarTrabajo(paso, type, hacer, opts) {
      ctx.queue.register(type, async (carga: CargaPaso, trabajo) => {
        const { proyectoId: id, parte } = carga;
        /** Un trabajo reemplazado ya no escribe, y uno guardado antes de una caída no se repite. */
        const vigente = () => {
          if (!tabla.get(id)) return null;
          const f = tabla.paso(id, paso);
          return f.trabajos[parte] === trabajo.job.id && f.aplicados[parte] !== trabajo.job.id ? f : null;
        };
        if (!vigente()) return null;
        const proyecto = proyectoDe(filaDe(id));
        const aplicar = await hacer({ proyecto, parte, carga: carga as any, trabajo, opts: { ...opcionesDeTrabajo(trabajo), motor: proyecto.motor } });
        trabajo.signal.throwIfAborted();
        tabla.atomico(() => {
          const f = vigente();
          if (!f) return;
          poner(f, aplicar(f.datos as any, f.version + 1));
          f.aplicados[parte] = trabajo.job.id;
          // El resultado vale para la base pedida solo cuando están todas sus partes. La cola marca «listo» un poco después de guardar.
          if (f.ejecucion && trabajosDe(f).every(({ parte, t }) => f.aplicados[parte] === t.id || t.status === "listo")) f.base = f.ejecucion.base;
          tabla.guardarPaso(id, paso, f);
        });
        return null;
      }, opts);
    },

    crear({ datos, motor, pedidoId }) {
      const previo = pedidoId && tabla.delPedido(pedidoId);
      if (previo) return verFila(previo);
      const listos = prepararDatos(ctx, datos);
      const elegido = motor || motorPorDefecto(ctx.config.env);
      const { usaMotorVideo } = ctx.services.catalogo.formato(listos.formato);
      const id = randomUUID();
      try {
        comprobarMotor(ctx.engines, ["text", ...(usaMotorVideo ? ["image", "video"] as const : [])], elegido);
        tabla.atomico(() => {
          tabla.crear(id, pedidoId, elegido);
          ctx.services.recursos.anotar(id, "proyecto", listos.brief.marca);
          tabla.guardarPaso(id, "datos", { ...tabla.paso(id, "datos"), datos: listos, version: 1, base: "" });
          ctx.services.produccion?.comprobarPrecio(proyectoDe(filaDe(id)));
        });
      } catch (e) { throw e instanceof ErrorDefinitivo ? error(400, e.message) : e; }
      return ver(id);
    },
    ver,
    recientes({ antes = Number.MAX_SAFE_INTEGER, limite }) {
      const filas = tabla.recientes(antes, limite + 1);
      const pagina = filas.slice(0, limite);
      return {
        proyectos: pagina.map((f) => {
          const { pasos, ...resto } = verFila(f);
          return { ...resto, estado: pasos.find((x) => x.id === resto.actual)?.estado ?? null };
        }),
        siguiente: filas.length > limite ? pagina.at(-1)!.seq : null,
      };
    },
    async borrar(id) {
      const p = proyectoDe(filaDe(id));
      ctx.queue.cancelGroup(id);
      await ctx.queue.idle(id, 10_000).catch(() => {});
      for (const d of defs) await d.borrar?.(p);
      tabla.borrar(id);
    },

    proyecto: (id) => proyectoDe(filaDe(id)),
    leer: (id, paso) => proyectoDe(filaDe(id)).leer(paso),
    exigir(id, paso) {
      const { p, d, f } = abrir(id, paso);
      exigirAnteriores(p, d);
      if (verPaso(p, d).estado !== "aprobado") throw error(409, `Primero aprueba «${d.nombre}».`);
      return f.datos as any;
    },
    guardar: (id, paso, aplicar) => guardar(id, paso, aplicar as any),
    brief(id) {
      const p = proyectoDe(filaDe(id));
      return conHechos(p.datos.brief, p.leer("estrategia"));
    },

    ejecutar(id, paso, { parametros, desde } = {}) {
      const { p, d, f } = abrir(id, paso);
      if (!d.ejecutar) throw error(400, `«${d.nombre}» no se genera: lo completas tú.`);
      const listos = d.parametros ? d.parametros.parse(parametros ?? {}) : {};
      exigirAnteriores(p, d);
      const pedido = JSON.stringify(listos), base = baseDe(p, d);
      const mismo = f.ejecucion?.pedido === pedido && (desde === undefined || f.ejecucion.desde === desde);
      const trabajos = trabajosDe(f);
      if (trabajos.some(enMarcha)) {
        if (mismo) return ver(id);
        throw error(409, `«${d.nombre}» ya se está generando. Espera a que termine.`);
      }
      if (mismo && f.ejecucion!.base === base) {
        const rotos = trabajos.filter(roto);
        if (rotos.length) {
          for (const { t } of rotos) ctx.queue.retry(t.id);
          return ver(id);
        }
        if (desde !== undefined && desde !== f.version) return ver(id);
      }
      if (desde !== undefined && desde !== f.version) throw error(409, `«${d.nombre}» cambió desde que lo abriste. Revisa la versión actual.`);
      const alDia = f.datos !== null && f.base !== null && f.base === base;
      if (alDia && desde === undefined && f.ejecucion?.pedido === pedido) return ver(id);

      tabla.atomico(() => {
        const numero = (f.ejecucion?.numero ?? 0) + 1;
        Object.assign(f, { ejecucion: { numero, pedido, desde: desde ?? null, base }, trabajos: {} } satisfies Partial<FilaPaso>);
        const e: Ejecucion<IdPaso> = {
          proyecto: p, parametros: listos, antes: f.datos as any, repetir: alDia,
          encolar: (parte, t) => encolar(id, f, parte, { key: `${id}:${paso}:${numero}:${parte}`, ...t }),
          anotar: (parte, jobId) => { f.trabajos[parte] = jobId; },
          guardar: (datos) => { poner(f, datos); },
        };
        d.ejecutar!(e);
        if (!Object.keys(f.trabajos).length) f.base = base;
        tabla.guardarPaso(id, paso, f);
      });
      return ver(id);
    },
    agregarTrabajo(id, paso, parte, trabajo) {
      tabla.atomico(() => {
        const { p, d, f } = abrir(id, paso);
        exigirAnteriores(p, d);
        const previo = f.trabajos[parte];
        const job = encolar(id, f, parte, trabajo);
        if (previo !== job.id && previo && enMarcha({ t: ctx.queue.get(previo)! })) throw error(409, "Todavía se está aplicando otro cambio. Espera a que termine.");
        ctx.queue.retry(job.id);
        tabla.guardarPaso(id, paso, f);
      });
      return ver(id);
    },
    seguir(id, paso, cambiar) {
      tabla.atomico(() => {
        const { p, d, f } = abrir(id, paso);
        exigirAnteriores(p, d);
        tabla.guardarPaso(id, paso, { ...f, trabajos: cambiar(f.trabajos) });
      });
      return ver(id);
    },
    editar(id, paso, { version, cambio }) {
      tabla.atomico(() => {
        const { p, d, f } = abrir(id, paso);
        if (!d.editar) throw error(400, `«${d.nombre}» no se edita a mano.`);
        exigirAnteriores(p, d);
        exigirQuieto(f, d);
        const nuevos = d.editar(p, f.datos as any, cambio, f.version + 1);
        // El mismo cambio enviado otra vez no es un conflicto.
        if (JSON.stringify(nuevos) === JSON.stringify(f.datos)) return;
        if (version !== f.version) throw error(409, `«${d.nombre}» cambió desde que lo abriste. Revisa la versión actual.`);
        poner(f, nuevos);
        f.base ??= Object.keys(f.trabajos).length ? null : baseDe(p, d);
        tabla.guardarPaso(id, paso, f);
      });
      return ver(id);
    },
    async aprobar(id, paso, { version, aceptarAvisos, aceptarCambio }) {
      const comprobar = () => {
        const { p, d, f } = abrir(id, paso);
        exigirAnteriores(p, d);
        exigirQuieto(f, d);
        if (f.datos === null) throw error(409, `«${d.nombre}» todavía no tiene nada que aprobar.`);
        if (version !== f.version) throw error(409, `«${d.nombre}» cambió desde que lo abriste. Revisa la versión actual.`);
        return { p, d, f };
      };
      const { p, d, f } = comprobar();
      if (verPaso(p, d).estado === "aprobado") return ver(id);
      const { faltan = [], porAceptar = [], porCambio = [] } = (await d.revisar?.(p, f.datos as any)) ?? {};
      if (viejo(p, d, f)) porCambio.unshift("Se hizo con datos que después cambiaron.");
      if (!aceptarCambio) porAceptar.unshift(...porCambio);
      if (faltan.length) throw error(409, faltan.join(" "));
      if (porAceptar.length && !aceptarAvisos) throw error(409, `Revisa esto antes de aprobar: ${porAceptar.join(" ")}`);
      tabla.atomico(() => {
        const { p, d, f } = comprobar();
        // Aprobar también da por bueno lo desactualizado y olvida los intentos fallidos.
        const base = baseDe(p, d);
        if (f.ejecucion) f.ejecucion.base = base;
        Object.assign(f, { aprobado: true, base, datos: d.alAprobar?.(p, f.datos as any) ?? f.datos, trabajos: Object.fromEntries(trabajosDe(f).filter((x) => !roto(x)).map(({ parte, t }) => [parte, t.id])) });
        tabla.guardarPaso(id, paso, f);
      });
      return ver(id);
    },
    volver(id, paso) {
      const { d, f } = abrir(id, paso);
      if (f.datos === null) throw error(409, `«${d.nombre}» todavía no se ha hecho.`);
      if (f.aprobado) tabla.guardarPaso(id, paso, { ...f, aprobado: false });
      return ver(id);
    },
  };
  return servicio;
}
