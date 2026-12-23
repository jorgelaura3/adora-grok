// Paso «estrategia»: por qué compraría la gente, separando lo que se sabe de lo que la IA supuso.
import { z } from "zod";
import type { Ctx } from "../../contracts.ts";
import { pedirJson } from "../../script/pedir.ts";
import { ficha, JSON_SOLO, reglasDeVerdad, type Contexto } from "../../script/prompts.ts";
import { revisarTexto } from "../../script/revision.ts";
import type { Brief } from "../../../shared/schemas.ts";
import { agregado, comoTematica, conHechos, daPorHecho, seccionSinConfirmar, sinConfirmarDe, vigentes } from "./contexto.ts";
import { error } from "./errores.ts";
import { ESTADOS_SUPUESTO, ORDEN, type DefinicionPaso, type Estrategia, type Idea } from "./tipos.ts";

export const TAREA_ESTRATEGIA = "TAREA: preparar la estrategia de un anuncio";
const TIPO = "proyecto.estrategia";
const LISTAS = ["dolores", "deseos", "objeciones"] as const;
const NOMBRE = { dolores: "Dolor", deseos: "Deseo", objeciones: "Objeción" } as const;

const Texto = z.string().trim().min(1);
const IdeaIA = z.object({ texto: Texto, supuestos: z.array(z.string()) });
const Lista = z.array(IdeaIA).min(1).max(8);
export const EstrategiaIA = z.object({
  supuestos: z.array(z.object({ id: Texto, texto: Texto })).max(20),
  dolores: Lista, deseos: Lista, objeciones: Lista,
  mecanismo: z.object({ problema: IdeaIA, solucion: IdeaIA }),
});
export type EstrategiaIA = z.infer<typeof EstrategiaIA>;

function prompt(c: Contexto, formato: string, descartado: string[]) {
  return `${TAREA_ESTRATEGIA}
Eres estratega de anuncios para pequeños negocios que venden en español. Piensas en el comprador concreto y separas lo que sabes de lo que imaginas.
Prepara la estrategia de un video con el formato ${formato}

${ficha(c)}

# Qué entregar
- \`dolores\`, \`deseos\` y \`objeciones\`: de 3 a 5 de cada uno. Una frase corta y concreta, como la diría el comprador.
- \`mecanismo.problema\`: por qué le sigue pasando. \`mecanismo.solucion\`: por qué este producto lo resuelve, según la ficha.
- \`supuestos\`: todo lo que diste por hecho y la ficha no dice, sobre el producto, el comprador o el negocio. Una sola afirmación por supuesto, que el vendedor pueda confirmar o corregir. Usa los ids "s1", "s2"… Si no supusiste nada, déjalo vacío.
- En cada idea, \`supuestos\` lleva los ids de los que depende; vacío si sale de la ficha. No escribas una idea que dependa de algo no declarado.

${descartado.length ? `${seccionSinConfirmar(descartado)}\n\n` : ""}${reglasDeVerdad(c)}
- Una cifra o característica que no está en la ficha solo puede aparecer si está declarada en \`supuestos\`.

${JSON_SOLO}`;
}

/** Lo que falta declarar y lo que no se puede decir ni como supuesto. */
function revisarIdeas(e: EstrategiaIA, brief: Brief) {
  const supuestos = new Map(e.supuestos.map((s) => [s.id, s.texto]));
  const ideas: [string, Idea][] = [
    ...LISTAS.flatMap((l) => e[l].map((i, n): [string, Idea] => [`${NOMBRE[l]} ${n + 1}`, i])),
    ["Mecanismo, problema", e.mecanismo.problema], ["Mecanismo, solución", e.mecanismo.solucion],
  ];
  const vetado = (lugar: string, t: string) => revisarTexto(lugar, t, brief, [t]);
  return {
    vetados: e.supuestos.filter((s) => vetado("", s.texto).length).map((s) => s.id),
    ideas: ideas.map(([lugar, idea]) => {
      const veto = vetado(lugar, idea.texto);
      const sinDeclarar = [
        ...idea.supuestos.filter((s) => !supuestos.has(s)).map((s) => `${lugar}: el supuesto «${s}» no está en la lista.`),
        ...revisarTexto(lugar, idea.texto, brief, idea.supuestos.map((s) => supuestos.get(s) ?? "")).filter((d) => !veto.includes(d)),
      ];
      return { idea, veto, sinDeclarar };
    }),
  };
}
const defectosDe = (e: EstrategiaIA, brief: Brief) => {
  const r = revisarIdeas(e, brief);
  return [
    ...e.supuestos.flatMap((s) => revisarTexto(`Supuesto ${s.id}`, s.texto, brief, [s.texto])),
    ...r.ideas.flatMap((i) => [...i.veto, ...i.sinDeclarar]),
  ];
};

/** Lo que la IA no declaró pasa a ser un supuesto visible; lo prohibido se quita. */
function ordenar(ia: EstrategiaIA, brief: Brief, version: number, antes: Estrategia | null): Estrategia {
  const { vetados, ideas } = revisarIdeas(ia, brief);
  const id = (s: string) => `${version}-${s}`;
  const supuestos = ia.supuestos.filter((s, i, todos) => !vetados.includes(s.id) && todos.findIndex((x) => x.id === s.id) === i)
    .map((s) => ({ id: id(s.id), texto: s.texto, estado: "sin_confirmar" as const }));
  const listas = new Map<Idea, Idea | null>();
  ideas.forEach(({ idea, veto, sinDeclarar }, n) => {
    if (veto.length || idea.supuestos.some((s) => vetados.includes(s))) { listas.set(idea, null); return; }
    const propios = idea.supuestos.map(id).filter((s) => supuestos.some((x) => x.id === s));
    if (sinDeclarar.length) {
      const nuevo = id(`idea${n + 1}`);
      supuestos.push({ id: nuevo, texto: idea.texto, estado: "sin_confirmar" });
      propios.push(nuevo);
    }
    listas.set(idea, { texto: idea.texto, supuestos: propios });
  });
  const quedan = (l: Idea[]) => l.flatMap((i) => listas.get(i) ?? []);
  const una = (i: Idea) => listas.get(i) ?? { texto: "", supuestos: [] };
  return {
    dolores: quedan(ia.dolores), deseos: quedan(ia.deseos), objeciones: quedan(ia.objeciones),
    mecanismo: { problema: una(ia.mecanismo.problema), solucion: una(ia.mecanismo.solucion) },
    // Lo que la persona ya respondió no se vuelve a preguntar.
    supuestos: [...(antes?.supuestos ?? []).filter((s) => s.estado !== "sin_confirmar"), ...supuestos],
    escrito: antes?.escrito ?? [],
  };
}

const Escrito = z.string().trim().min(1).max(500);
const Cambio = z.union([
  z.strictObject({
    supuesto: z.object({ id: z.string(), estado: z.enum(ESTADOS_SUPUESTO), correccion: Escrito.optional() })
      .refine((s) => s.estado !== "corregido" || s.correccion, { path: ["correccion"], message: "Escribe qué es lo correcto" }),
  }),
  z.strictObject({
    dolores: z.array(Escrito).max(10).optional(), deseos: z.array(Escrito).max(10).optional(), objeciones: z.array(Escrito).max(10).optional(),
    mecanismo: z.object({ problema: z.string().trim().max(500), solucion: z.string().trim().max(500) }).partial().optional(),
  }),
]);

const ideasDe = (e: Estrategia) => [...LISTAS.flatMap((l) => e[l]), e.mecanismo.problema, e.mecanismo.solucion];
const todoEl = (e: Estrategia) => ideasDe(e).map((i) => i.texto).join("\n");

function editar(antes: Estrategia, cambio: z.infer<typeof Cambio>): Estrategia {
  if ("supuesto" in cambio) {
    const { id, estado, correccion } = cambio.supuesto;
    if (!antes.supuestos.some((s) => s.id === id)) throw error(404, "No existe ese supuesto");
    return { ...antes, supuestos: antes.supuestos.map((s) => (s.id === id ? { id, texto: s.texto, estado, ...(estado === "corregido" && { correccion }) } : s)) };
  }
  const previas = ideasDe(antes);
  const escrito = [...antes.escrito];
  const idea = (texto: string, original?: Idea): Idea => {
    const igual = previas.find((i) => i.texto === texto);
    if (igual) return igual;
    escrito.push(...agregado(original?.texto ?? "", texto));
    // Reescribir una idea la hace propia, salvo que siga diciendo lo mismo que un supuesto.
    return { texto, supuestos: (original?.supuestos ?? []).filter((id) => daPorHecho(texto, antes.supuestos.filter((s) => s.id === id).map((s) => s.texto)).length) };
  };
  const lista = (l: (typeof LISTAS)[number]) => cambio[l]?.map((t, i) => idea(t, antes[l][i])) ?? antes[l];
  const { problema, solucion } = antes.mecanismo;
  const nueva: Estrategia = {
    dolores: lista("dolores"), deseos: lista("deseos"), objeciones: lista("objeciones"),
    mecanismo: { problema: idea(cambio.mecanismo?.problema ?? problema.texto, problema), solucion: idea(cambio.mecanismo?.solucion ?? solucion.texto, solucion) },
    supuestos: antes.supuestos, escrito,
  };
  return { ...nueva, escrito: vigentes(escrito, todoEl(nueva)) };
}

export function pasoEstrategia(ctx: Ctx): DefinicionPaso<"estrategia"> {
  ctx.services.proyectos.registrarTrabajo("estrategia", TIPO, async ({ proyecto, opts }) => {
    const { datos } = proyecto;
    const { catalogo } = ctx.services;
    const previa = proyecto.leer("estrategia");
    const brief = conHechos(datos.brief, previa);
    const t = comoTematica(catalogo, datos);
    const contexto = { brief, pais: catalogo.pais(brief.pais), llamado: catalogo.todo.destinos.find((d) => d.id === brief.destino)!.descripcion };
    const ia = await pedirJson(ctx, {
      ...opts, schema: EstrategiaIA,
      prompt: prompt(contexto, `«${t.nombre}»: ${t.resumen}`, sinConfirmarDe(previa && { ...previa, supuestos: previa.supuestos.filter((s) => s.estado !== "sin_confirmar") })),
      inputs: brief.fotosProducto.map((key) => ({ role: "product", key })),
      revisar: (e) => defectosDe(e, brief),
    });
    return (antes, version) => ordenar(ia, brief, version, antes);
  });
  return {
    id: "estrategia", nombre: "Estrategia", orden: ORDEN.estrategia,
    ejecutar({ encolar }) { encolar("estrategia", { type: TIPO }); },
    editar(_p, antes, cambio) {
      if (!antes) throw error(409, "Primero genera la estrategia.");
      return editar(antes, Cambio.parse(cambio));
    },
  };
}
