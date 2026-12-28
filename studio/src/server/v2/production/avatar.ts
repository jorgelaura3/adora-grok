// Paso «avatar»: quién sale en los videos y con qué voz del catálogo habla.
import { z } from "zod";
import { VOCES } from "../../../shared/schemas.ts";
import type { Ctx } from "../../contracts.ts";
import { grupoDe } from "../avatar/servicio.ts";
import type { PedidoAvatar } from "../avatar/tipos.ts";
import { error } from "../projects/errores.ts";
import { ORDEN, type DefinicionPaso, type Proyecto, type VistaProyecto } from "../projects/tipos.ts";
import { asignarLetras, hablantes } from "./plan.ts";
import type { AvatarProyecto, PapelProyecto, PersonaProyecto } from "./tipos.ts";

const Etiqueta = z.enum(["A", "B"], "Usa A o B");
const Voz = z.enum(VOCES, "Voz no válida");
const Cambio = z.strictObject({ personas: z.array(z.strictObject({ etiqueta: Etiqueta, avatarId: z.string().min(1), opcion: z.number().int().positive().optional(), voz: Voz.optional() })).max(2, "Un video admite una o dos personas") });
/** Dos personas deben sonar distinto. */
const VOZ_INICIAL = { A: "cercano", B: "alegre" } as const;

/** Lo demás son los datos de la persona; marca, público y país salen de la ficha. */
export const NuevaPersona = z.looseObject({ etiqueta: Etiqueta.default("A"), voz: Voz.optional() });

/** Qué letra es cada nombre de los guiones. Los que ya tenían letra la conservan, aunque el guion cambie de orden. */
function nombresDe(ctx: Ctx, p: Proyecto, antes: AvatarProyecto | null): NonNullable<AvatarProyecto["nombres"]> {
  const guiones = (p.leer("guiones")?.guiones ?? []).map((g) => g.guion);
  if (ctx.services.catalogo.formato(p.datos.formato).personas > 1) return asignarLetras(guiones, antes?.nombres).letras;
  return Object.fromEntries(guiones.flatMap(hablantes).map((n) => [n, "A"]));
}

/** Los papeles del proyecto, con quién los hace si ya se eligió. */
export function papeles(ctx: Ctx, id: string): PapelProyecto[] {
  const p = ctx.services.proyectos.proyecto(id);
  const { avatar, personas } = ctx.services.catalogo.formato(p.datos.formato);
  if (!avatar) throw error(404, "Este proyecto no tiene ese paso");
  const antes = p.leer("avatar"), nombres = nombresDe(ctx, p, antes);
  const vivos = new Set((p.leer("guiones")?.guiones ?? []).flatMap((g) => hablantes(g.guion)));
  return (["A", "B"] as const).slice(0, personas).map((etiqueta) => {
    const elegida = antes?.personas.find((x) => x.etiqueta === etiqueta);
    return { etiqueta, nombres: Object.keys(nombres).filter((n) => vivos.has(n) && nombres[n] === etiqueta), ...(elegida && { avatarId: elegida.avatarId, voz: elegida.voz }) };
  });
}

const poner = (antes: AvatarProyecto | null, p: Omit<PersonaProyecto, "voz"> & { voz?: PersonaProyecto["voz"] }): AvatarProyecto => {
  const previa = antes?.personas.find((x) => x.etiqueta === p.etiqueta);
  const opcion = p.opcion ?? (previa?.avatarId === p.avatarId ? previa.opcion : undefined);
  const persona = { etiqueta: p.etiqueta, avatarId: p.avatarId, ...(opcion && { opcion }), voz: p.voz ?? previa?.voz ?? VOZ_INICIAL[p.etiqueta] };
  return { ...antes, personas: [...(antes?.personas ?? []).filter((x) => x !== previa), persona].sort((a, b) => a.etiqueta.localeCompare(b.etiqueta)) };
};

/** Las personas del proyecto, cada una con la opción que se eligió en él. */
export function personasDe(ctx: Ctx, p: Proyecto, ids: string[]) {
  const elegidas = p.leer("avatar")?.personas ?? [];
  return ctx.services.avatares.personas(ids, ids.map((id) => elegidas.find((x) => x.avatarId === id)?.opcion));
}

export function pasoAvatar(ctx: Ctx): DefinicionPaso<"avatar"> {
  const { avatares, catalogo } = ctx.services;
  /** Sin opción propia, se queda con la última que se eligió para esa persona. */
  const conOpcion = <P extends { avatarId: string; opcion?: number }>(x: P): P => {
    const opcion = x.opcion ?? avatares.obtener(x.avatarId).elegida;
    return opcion ? { ...x, opcion } : x;
  };
  return {
    id: "avatar", nombre: "Personas", orden: ORDEN.avatar,
    aplica: (datos) => catalogo.formato(datos.formato).avatar,
    editar(p, antes, cambio) {
      const { personas } = Cambio.parse(cambio);
      for (const { avatarId } of personas)
        if (!antes?.personas.some((x) => x.avatarId === avatarId) && !ctx.services.recursos.esVisible(grupoDe(avatarId))) throw error(404, "No existe esa persona");
      const max = catalogo.formato(p.datos.formato).personas;
      if (new Set(personas.map((x) => x.etiqueta)).size < personas.length) throw error(400, "Hay dos personas con la misma letra.");
      if (max === 1 && personas.some((x) => x.etiqueta === "B")) throw error(400, "En este formato sale una sola persona.");
      if (new Set(personas.map((x) => x.avatarId)).size < personas.length) throw error(400, "Elige dos personas distintas.");
      return personas.reduce<AvatarProyecto>((r, x) => {
        const previa = antes?.personas.find((y) => y.etiqueta === x.etiqueta);
        return poner(r, conOpcion({ ...x, opcion: x.opcion ?? (previa?.avatarId === x.avatarId ? previa.opcion : undefined), voz: x.voz ?? previa?.voz }));
      }, { personas: [], nombres: nombresDe(ctx, p, antes) });
    },
    alAprobar: (p, datos) => ({ ...datos, personas: datos.personas.map(conOpcion), nombres: nombresDe(ctx, p, datos) }),
    revisar(p, { personas }) {
      const n = catalogo.formato(p.datos.formato).personas;
      return {
        faltan: [
          ...(personas.length < n ? [n === 1 ? "Elige a la persona del video." : "Este formato necesita dos personas."] : []),
          ...personas.filter((x) => avatares.obtener(x.avatarId, x.opcion).estado !== "listo").map((x) => `La persona ${x.etiqueta} aún no está lista.`),
        ],
      };
    },
  };
}

/** Crea una persona con los datos de la ficha y la deja puesta en el proyecto; después se elige una de sus opciones. */
export function crearPersonas(ctx: Ctx) {
  const creando = new Set<string>();
  return async (id: string, entrada: z.output<typeof NuevaPersona>): Promise<VistaProyecto> => {
    const { proyectos, avatares, catalogo } = ctx.services;
    const { etiqueta, voz, ...datos } = entrada;
    proyectos.exigir(id, "guiones");
    const p = proyectos.proyecto(id);
    const formato = catalogo.formato(p.datos.formato);
    if (!formato.avatar) throw error(404, "Este proyecto no tiene ese paso");
    if (etiqueta === "B" && formato.personas < 2) throw error(400, "En este formato sale una sola persona.");
    const actual = p.leer("avatar")?.personas.find((x) => x.etiqueta === etiqueta);
    const clave = `${id}:${etiqueta}`;
    if (creando.has(clave) || (actual && avatares.obtener(actual.avatarId).estado === "creando")) throw error(409, "Todavía se está creando esa persona.");
    creando.add(clave);
    try {
      const { marca, queVende, publico, pais } = p.datos.brief;
      const nueva = await avatares.crear({ ...datos, etiqueta, marca, queVende, publico, pais, motor: p.motor } as z.input<typeof PedidoAvatar>);
      return proyectos.guardar(id, "avatar", (antes) => ({ ...poner(antes, { etiqueta, avatarId: nueva.id, voz }), nombres: nombresDe(ctx, proyectos.proyecto(id), antes) }));
    } finally { creando.delete(clave); }
  };
}

/** Elige una opción de la persona para este proyecto. Lo que ya se hizo con otra queda desactualizado. */
export function elegirOpcion(ctx: Ctx, id: string, etiqueta: string, opcion: number): VistaProyecto {
  const { proyectos, avatares } = ctx.services;
  proyectos.exigir(id, "guiones");
  const persona = proyectos.leer(id, "avatar")?.personas.find((x) => x.etiqueta === etiqueta);
  if (!persona) throw error(404, "Todavía no hay nadie en ese papel.");
  avatares.elegir(persona.avatarId, opcion);
  return proyectos.guardar(id, "avatar", (antes) => poner(antes, { ...persona, opcion }));
}
