// Paso «ángulos»: la IA propone y la persona elige hasta tres; cada uno será un video.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Angulo } from "../../../shared/schemas.ts";
import type { Ctx } from "../../contracts.ts";
import { agregado, comoTematica, conHechos, conocidoDe, daPorHecho, seccionEstrategia, sinConfirmarDe, vigentes } from "./contexto.ts";
import { error } from "./errores.ts";
import { ORDEN, type AnguloProyecto, type AngulosProyecto, type DefinicionPaso } from "./tipos.ts";

const TIPO = "proyecto.angulos";
export const MAX_ANGULOS = 3;
const PROPUESTOS = 5;

const Escrito = z.string().trim().max(500);
const Cambio = z.strictObject({
  elegidos: z.array(z.string()).max(MAX_ANGULOS, `Elige hasta ${MAX_ANGULOS} ángulos`).optional(),
  /** Con `id` edita ese ángulo; sin él agrega uno propio. */
  angulo: Angulo.extend({ id: z.string().optional(), nombre: Escrito.min(1), motivacion: Escrito.default(""), gancho: Escrito.min(1), situacion: Escrito.default("") }).optional(),
});
const CAMPOS = ["nombre", "motivacion", "gancho", "situacion"] as const;

function editar(antes: AngulosProyecto, { elegidos, angulo }: z.infer<typeof Cambio>): AngulosProyecto {
  let { propuestos } = antes;
  if (angulo) {
    const previo = propuestos.find((a) => a.id === angulo.id);
    if (angulo.id && !previo) throw error(404, "No existe ese ángulo");
    const escrito = [...(previo?.escrito ?? []), ...CAMPOS.flatMap((c) => agregado(previo?.[c] ?? "", angulo[c]))];
    const { nombre, motivacion, gancho, situacion } = angulo;
    const nuevo: AnguloProyecto = { nombre, motivacion, gancho, situacion, id: previo?.id ?? randomUUID(), escrito: vigentes(escrito, CAMPOS.map((c) => angulo[c]).join("\n")) };
    propuestos = previo ? propuestos.map((a) => (a === previo ? nuevo : a)) : [...propuestos, nuevo];
  }
  const lista = elegidos ? [...new Set(elegidos)] : antes.elegidos;
  if (lista.some((id) => !propuestos.some((a) => a.id === id))) throw error(400, "Uno de los ángulos elegidos no existe");
  return { propuestos, elegidos: lista };
}

export function pasoAngulos(ctx: Ctx): DefinicionPaso<"angulos"> {
  ctx.services.proyectos.registrarTrabajo<"angulos", { repetir: boolean }>("angulos", TIPO, async ({ proyecto, carga, opts }) => {
    const { datos } = proyecto;
    const estrategia = proyecto.leer("estrategia")!;
    const brief = conHechos(datos.brief, estrategia);
    const sinConfirmar = sinConfirmarDe(estrategia), conocido = conocidoDe(brief);
    /** Se conserva lo que escribió la persona y, si solo pidió más ideas, lo que ya eligió. */
    const seQuedan = (a: AngulosProyecto | null) => (a?.propuestos ?? []).filter((x) => x.escrito.length || (carga.repetir && a!.elegidos.includes(x.id)));
    const previos = proyecto.leer("angulos");
    const nuevos = await ctx.services.guion.proponerAngulos({
      brief, tematica: comoTematica(ctx.services.catalogo, datos), cantidad: PROPUESTOS,
      evitar: (carga.repetir ? previos?.propuestos ?? [] : seQuedan(previos)).map((a) => a.nombre),
      extra: seccionEstrategia(estrategia),
      revisar: (a) => daPorHecho(Object.values(a).join("\n"), sinConfirmar, conocido).map((s) => `da por hecho «${s}», que no está confirmado.`),
    }, opts);
    return (antes) => ({
      propuestos: [...seQuedan(antes), ...nuevos.map((a) => ({ ...a, id: randomUUID(), escrito: [] }))],
      elegidos: carga.repetir ? antes?.elegidos ?? [] : [],
    });
  });
  return {
    id: "angulos", nombre: "Ángulos", orden: ORDEN.angulos,
    ejecutar({ encolar, repetir }) { encolar("angulos", { type: TIPO, payload: { repetir } }); },
    editar: (_p, antes, cambio) => editar(antes ?? { propuestos: [], elegidos: [] }, Cambio.parse(cambio)),
    revisar: (_p, { elegidos }) => ({ faltan: elegidos.length ? [] : ["Elige al menos un ángulo."] }),
  };
}
