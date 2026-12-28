// Paso «guiones»: uno por ángulo elegido, cada uno en su propio trabajo para que ninguno dependa de otro.
import { createHash } from "node:crypto";
import { z } from "zod";
import { Guion } from "../../../shared/schemas.ts";
import type { Ctx } from "../../contracts.ts";
import { avisosDeDuracion } from "../../script/duracion.ts";
import { avisosDeGuion, conTiempos } from "../../script/revision.ts";
import type { Parecido } from "../../clone/copias.ts";
import { guiaDeReferencia } from "../trend/referencia.ts";
import { agregado, comoTematica, conHechos, crearRevisor, seccionEstrategia, supuestosEnGuion } from "./contexto.ts";
import { error } from "./errores.ts";
import { fueraDeLoSugerido, medidas } from "./medidas.ts";
import { ORDEN, type AnguloProyecto, type DefinicionPaso, type GuionesProyecto, type GuionProyecto, type Proyecto, type VistaProyecto } from "./tipos.ts";

const TIPO = "proyecto.guion", TIPO_AJUSTE = "proyecto.ajuste";
const resumir = (...x: unknown[]) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);

/** Mismo orden de campos y tiempos al día, para poder comparar dos guiones. */
const normalizar = (g: Guion) => Guion.parse(conTiempos(Guion.parse({
  ...g, escenas: g.escenas.map((e, i) => ({ ...e, numero: i + 1 })),
})));
const textos = ({ titulo, angulo, escenas, cierre: c, copy }: Guion) =>
  [titulo, angulo, ...escenas.flatMap((e) => [e.voz, e.queSeVe]), c.titular, c.oferta, c.detalle, c.voz, ...Object.values(copy)].join("\n");

/** Quien cita una frase en una nota suele pedir que se quite. */
const sinCitas = (nota: string) => nota.replace(/«[^»]*»|“[^”]*”|"[^"]*"|‘[^’]*’|(?<!\p{L})'[^']*'(?!\p{L})|[“”„"][^“”"]*[“”"]/gu, "\n");
const parecidos = ({ graves, dudas }: Parecido) => [...graves, ...dudas];

/** Todo lo que hace falta para escribir, ajustar o revisar los guiones de un proyecto. */
function preparar(ctx: Ctx, p: Proyecto) {
  const { catalogo } = ctx.services;
  const estrategia = p.leer("estrategia")!;
  const formato = catalogo.formato(p.datos.formato);
  const brief = conHechos(p.datos.brief, estrategia);
  const guia = guiaDeReferencia(ctx, p.datos, brief);
  const tematica = guia?.tematica ?? comoTematica(catalogo, p.datos);
  const { clips, segundosPorEscena } = guia ?? medidas(formato, p.datos.duracion);
  const duracion = fueraDeLoSugerido(formato, p.datos.duracion) ? p.datos.duracion : undefined;
  const propuestos = p.leer("angulos")?.propuestos ?? [], elegidos = p.leer("angulos")?.elegidos ?? [];
  const extra = seccionEstrategia(estrategia);
  const supuestos = (g: Guion, fuentes: string[]) => supuestosEnGuion(g, crearRevisor(estrategia, p.datos.brief, fuentes));
  const propios = (fuentes: string[]) => (g: Guion) => {
    const voces = new Set(g.escenas.filter((e) => e.voz).map((e) => e.hablante));
    return [
      ...supuestos(g, fuentes).seguros,
      ...(tematica.tipoEscena === "dialogo" && formato.personas === 2 && voces.size !== 2 ? [`Personas: hablan ${voces.size} y en este formato conversan 2.`] : []),
    ];
  };
  /** Lo que repite del video de referencia, si el formato sigue uno. */
  const copias = ({ id, escrito = [], notas = [] }: Partial<GuionProyecto>) => (g: Guion): Parecido => {
    // El ángulo lo eligió la persona: tampoco cuenta como copia.
    const { nombre = "", motivacion = "", gancho = "", situacion = "", escrito: delAngulo = [] } = propuestos.find((a) => a.id === id) ?? {};
    return guia?.comparar(g, [nombre, motivacion, gancho, situacion, ...delAngulo, ...escrito.map((t) => (notas.includes(t) ? sinCitas(t) : t))]) ?? { graves: [], dudas: [] };
  };
  return {
    guia, copias, brief, tematica, clips, segundosPorEscena, duracion, extra, supuestos, propios,
    angulos: elegidos.map((id) => propuestos.find((a) => a.id === id)!),
    /** Con una sola persona, la IA a veces le cambia el nombre entre escenas. */
    unaVoz(g: Guion): Guion {
      const quien = g.escenas.find((e) => e.voz)?.hablante;
      return normalizar(formato.personas === 1 && quien ? { ...g, escenas: g.escenas.map((e) => ({ ...e, hablante: quien })) } : g);
    },
    avisos: ({ guion: g, ...p }: GuionProyecto, fuentes: string[]) => [...parecidos(copias(p)(g)), ...avisosDeGuion(g, brief, { segundosPorEscena, fuentes }), ...(duracion ? avisosDeDuracion(g, duracion) : []), ...propios(fuentes)(g), ...supuestos(g, fuentes).dudosos],
    huella: (a: AnguloProyecto) => resumir(brief, tematica, clips, segundosPorEscena, extra, a, ...(guia ? [guia.clave] : [])),
  };
}
type Preparado = ReturnType<typeof preparar>;

/** Pone el guion en el lugar de su ángulo y deja los demás como están. */
const colocar = (antes: GuionesProyecto | null, nuevo: GuionProyecto, orden: AnguloProyecto[]): GuionesProyecto => {
  const todos = [...(antes?.guiones ?? []).filter((g) => g.id !== nuevo.id), nuevo];
  const lugar = (g: GuionProyecto) => { const i = orden.findIndex((a) => a.id === g.id); return i < 0 ? orden.length : i; };
  return { guiones: todos.sort((a, b) => lugar(a) - lugar(b)) };
};
const buscar = (g: GuionesProyecto | null, id: string): GuionProyecto => {
  const x = g?.guiones.find((e) => e.id === id);
  if (!x) throw error(404, "No existe ese guion");
  return x;
};
/** En orden: lo último que dijo la persona es lo que vale. */
const fuentesDe = (c: Preparado, g: GuionProyecto) => [...(c.angulos.find((a) => a.id === g.id)?.escrito ?? []), ...g.escrito];

const Cambio = z.strictObject({ id: z.string(), guion: Guion });
export const Ajuste = z.object({ nota: z.string().trim().min(1).max(1500), version: z.number().int() });

/** Cambia un solo guion según la nota. La misma nota sobre la misma versión no se aplica dos veces. */
export function ajustarGuion(ctx: Ctx, id: string, guionId: string, { nota, version }: z.infer<typeof Ajuste>): VistaProyecto {
  const { proyectos } = ctx.services;
  const vista = proyectos.ver(id);
  const g = buscar(proyectos.leer(id, "guiones"), guionId);
  if (g.version !== version) {
    if (g.ajuste?.desde === version && g.ajuste.nota === nota) return vista;
    throw error(409, "El guion cambió desde que lo abriste. Revisa la versión actual.");
  }
  if (vista.pasos.find((p) => p.id === "guiones")!.estado === "desactualizado")
    throw error(409, "Cambió un paso anterior: vuelve a generar los guiones o apruébalos antes de ajustarlos.");
  return proyectos.agregarTrabajo(id, "guiones", guionId, { type: TIPO_AJUSTE, key: `${id}:ajuste:${guionId}:${version}:${resumir(nota)}`, payload: { nota, desde: version } });
}

export function pasoGuiones(ctx: Ctx): DefinicionPaso<"guiones"> {
  const { proyectos, guion: servicio } = ctx.services;

  proyectos.registrarTrabajo<"guiones", { huella: string }>("guiones", TIPO, async ({ proyecto, parte, carga: { huella }, opts }) => {
    const c = preparar(ctx, proyecto);
    const a = c.angulos.find((x) => x.id === parte);
    if (!a) throw error(409, "Ese ángulo ya no está elegido.");
    const { nombre, motivacion, gancho, situacion, escrito } = a;
    const r = await servicio.escribirGuion({
      brief: c.brief, tematica: c.tematica, clips: c.clips, segundosPorEscena: c.segundosPorEscena, duracion: c.duracion, extra: c.extra,
      angulo: { nombre, motivacion, gancho, situacion },
      // El ángulo es una idea de la IA; de él solo son datos los trozos que escribió la persona.
      indicaciones: escrito.length ? `Datos que el vendedor escribió en el ángulo: ${escrito.join("; ")}` : undefined,
      revisar: c.propios(escrito),
      ...(c.guia && { referencia: c.guia.referencia, comparar: c.copias({ id: a.id }) }),
    }, opts);
    const avisos = [...r.avisos, ...c.supuestos(r.guion, escrito).dudosos];
    return (antes, version) => colocar(antes, { id: a.id, version, guion: c.unaVoz(r.guion), avisos, escrito: [], huella }, c.angulos);
  });

  proyectos.registrarTrabajo<"guiones", { nota: string; desde: number }>("guiones", TIPO_AJUSTE, async ({ proyecto, parte, carga: { nota, desde }, opts }) => {
    const c = preparar(ctx, proyecto);
    const g = buscar(proyecto.leer("guiones"), parte);
    const fuentes = fuentesDe(c, g);
    const conNota = { ...g, escrito: [...g.escrito, nota], notas: [...(g.notas ?? []), nota] };
    const r = await servicio.ajustarGuion({
      brief: c.brief, guion: g.guion, nota, fuentes, segundosPorEscena: c.segundosPorEscena,
      extra: `# Formato del video\n${c.tematica.nombre}: ${c.tematica.resumen}${c.tematica.estiloVisual && ` ${c.tematica.estiloVisual}.`}\n\n${c.extra}`,
      revisar: (x) => [...parecidos(c.copias(conNota)(x)), ...c.propios([...fuentes, nota])(x)],
    }, opts);
    const avisos = [...r.avisos, ...c.supuestos(r.guion, [...fuentes, nota]).dudosos];
    return (antes, version) => colocar(antes, { ...buscar(antes, parte), version, guion: c.unaVoz(r.guion), avisos, escrito: conNota.escrito, notas: conNota.notas, ajuste: { desde, nota } }, c.angulos);
  });

  return {
    id: "guiones", nombre: "Guiones", orden: ORDEN.guiones,
    ejecutar({ proyecto, antes, repetir, encolar, guardar }) {
      const c = preparar(ctx, proyecto);
      const alDia = (a: AnguloProyecto) => !repetir && antes?.guiones.some((g) => g.id === a.id && g.huella === c.huella(a));
      if (antes) guardar({ guiones: c.angulos.flatMap((a) => antes.guiones.find((g) => g.id === a.id) ?? []) });
      for (const a of c.angulos) if (!alDia(a)) encolar(a.id, { type: TIPO, payload: { huella: c.huella(a) } });
    },
    editar(p, antes, cambio, version) {
      const { id, guion } = Cambio.parse(cambio);
      const g = buscar(antes, id);
      const c = preparar(ctx, p);
      const nuevo = normalizar({ ...guion, escenas: guion.escenas.map((e) => ({ ...e, tipo: e.voz.trim() ? (e.tipo === "mudo" ? c.tematica.tipoEscena : e.tipo) : "mudo" })) });
      if (JSON.stringify(nuevo) === JSON.stringify(g.guion)) return antes!;
      const escrito = [...g.escrito, ...agregado(textos(g.guion), textos(nuevo))];
      const editado: GuionProyecto = { ...g, version, guion: nuevo, escrito };
      return colocar(antes, { ...editado, avisos: c.avisos(editado, fuentesDe(c, editado)) }, c.angulos);
    },
    /** Los que se dieron por buenos no se vuelven a escribir por cambiar otro ángulo. */
    alAprobar(p, { guiones }) {
      const c = preparar(ctx, p);
      return { guiones: guiones.map((g) => { const a = c.angulos.find((x) => x.id === g.id); return a ? { ...g, huella: c.huella(a) } : g; }) };
    },
    revisar(p, { guiones }) {
      const c = preparar(ctx, p);
      const de = (a: AnguloProyecto) => guiones.find((g) => g.id === a.id);
      return {
        faltan: c.angulos.flatMap((a) => {
          const g = de(a);
          return g ? c.copias(g)(g.guion).graves.map((x) => `«${a.nombre}», ${x}`) : [`Falta el guion de «${a.nombre}».`];
        }),
        porCambio: c.angulos.flatMap((a) => { const g = de(a); return g && g.huella !== c.huella(a) ? [`«${a.nombre}» se escribió con datos anteriores.`] : []; }),
        porAceptar: c.angulos.flatMap((a) => {
          const g = de(a);
          if (!g) return [];
          return [
            ...(c.copias(g)(g.guion).literales ?? []).map((x) => `«${a.nombre}», ${x}`),
            ...c.supuestos(g.guion, fuentesDe(c, g)).seguros.map((s) => `«${a.nombre}», ${s}`),
          ];
        }),
      };
    },
  };
}
