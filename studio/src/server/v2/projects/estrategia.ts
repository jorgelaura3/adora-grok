// Paso «estrategia»: por qué compraría la gente, separando lo que se sabe de lo que la IA supuso.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Ctx } from "../../contracts.ts";
import { pedirJson } from "../../script/pedir.ts";
import { ficha, JSON_SOLO, reglasDeVerdad, type Contexto } from "../../script/prompts.ts";
import { plano, revisarTexto } from "../../script/revision.ts";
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
type IdeaIA = z.infer<typeof IdeaIA>;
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
  const ideas: [string, IdeaIA][] = [
    ...LISTAS.flatMap((l) => e[l].map((i, n): [string, IdeaIA] => [`${NOMBRE[l]} ${n + 1}`, i])),
    ["Mecanismo, problema", e.mecanismo.problema], ["Mecanismo, solución", e.mecanismo.solucion],
  ];
  const vetado = (lugar: string, t: string, salud = true) => revisarTexto(lugar, t, brief, [t], { salud });
  return {
    vetados: e.supuestos.filter((s) => vetado("", s.texto).length).map((s) => s.id),
    ideas: ideas.map(([lugar, idea]) => {
      // "Quiere bajar de peso" lo dice el comprador; en el mecanismo sería una promesa.
      const salud = lugar.startsWith("Mecanismo");
      const veto = vetado(lugar, idea.texto, salud);
      const sinDeclarar = [
        ...idea.supuestos.filter((s) => !supuestos.has(s)).map((s) => `${lugar}: el supuesto «${s}» no está en la lista.`),
        ...revisarTexto(lugar, idea.texto, brief, idea.supuestos.map((s) => supuestos.get(s) ?? ""), { salud }).filter((d) => !veto.includes(d)),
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

const igual = (a: string, b: string) => { const n = (t: string) => plano(t).replace(/[^\p{L}\p{N}]+/gu, " ").trim(); return n(a) === n(b); };

/** Lo que la IA no declaró pasa a ser un supuesto visible; lo prohibido se quita; lo de la persona se queda. */
function ordenar(ia: EstrategiaIA, brief: Brief, version: number, antes: Estrategia | null): Estrategia {
  const { vetados, ideas } = revisarIdeas(ia, brief);
  const propias = (l: Idea[] = []) => l.filter((i) => i.propia);
  const citados = new Set(antes ? propias(ideasDe(antes)).flatMap((i) => i.supuestos) : []);
  // Lo que la persona ya respondió no se vuelve a preguntar.
  const supuestos = (antes?.supuestos ?? []).filter((s) => s.estado !== "sin_confirmar" || citados.has(s.id));
  /** Id con que queda el supuesto; null si la persona ya dijo que es así. */
  const anotar = (id: string, texto: string): string | null => {
    if (supuestos.some((s) => s.correccion && igual(s.correccion, texto))) return null;
    const previo = supuestos.find((s) => igual(s.texto, texto));
    if (previo) return previo.id;
    supuestos.push({ id: `${version}-${id}`, texto, estado: "sin_confirmar" });
    return supuestos.at(-1)!.id;
  };
  const ids = new Map<string, string | null>();
  for (const s of ia.supuestos) if (!vetados.includes(s.id) && !ids.has(s.id)) ids.set(s.id, anotar(s.id, s.texto));
  const listas = new Map<IdeaIA, Idea | null>();
  ideas.forEach(({ idea, veto, sinDeclarar }, n) => {
    if (veto.length || idea.supuestos.some((s) => vetados.includes(s))) { listas.set(idea, null); return; }
    const deps = [...idea.supuestos.map((s) => ids.get(s)), ...(sinDeclarar.length ? [anotar(`idea${n + 1}`, idea.texto)] : [])];
    listas.set(idea, { id: randomUUID(), texto: idea.texto, supuestos: [...new Set(deps.filter((s) => s != null))] });
  });
  const lista = (l: (typeof LISTAS)[number]) => {
    const suyas = propias(antes?.[l]);
    return [...suyas, ...ia[l].flatMap((i) => listas.get(i) ?? []).filter((i) => !suyas.some((s) => igual(s.texto, i.texto)))];
  };
  const una = (k: "problema" | "solucion") => propias(antes ? [antes.mecanismo[k]] : [])[0] ?? listas.get(ia.mecanismo[k]) ?? { id: randomUUID(), texto: "", supuestos: [] };
  return {
    dolores: lista("dolores"), deseos: lista("deseos"), objeciones: lista("objeciones"),
    mecanismo: { problema: una("problema"), solucion: una("solucion") },
    supuestos, escrito: antes?.escrito ?? [],
  };
}

const Escrito = z.string().trim().min(1).max(500);
/** Con `id` cambia esa idea; sin él es nueva. La lista enviada reemplaza a la anterior. */
const Ideas = z.array(z.union([Escrito.transform((texto) => ({ texto, id: undefined })), z.object({ id: z.string().optional(), texto: Escrito })])).max(16);
const Cambio = z.union([
  z.strictObject({
    supuesto: z.object({ id: z.string(), estado: z.enum(ESTADOS_SUPUESTO), correccion: Escrito.optional() })
      .refine((s) => s.estado !== "corregido" || s.correccion, { path: ["correccion"], message: "Escribe qué es lo correcto" }),
  }),
  z.strictObject({
    dolores: Ideas.optional(), deseos: Ideas.optional(), objeciones: Ideas.optional(),
    mecanismo: z.object({ problema: z.string().trim().max(500), solucion: z.string().trim().max(500) }).partial().optional(),
  }),
]);

const ideasDe = (e: Estrategia) => [...LISTAS.flatMap((l) => e[l]), e.mecanismo.problema, e.mecanismo.solucion];
function editar(antes: Estrategia, cambio: z.infer<typeof Cambio>): Estrategia {
  if ("supuesto" in cambio) {
    const { id, estado, correccion } = cambio.supuesto;
    if (!antes.supuestos.some((s) => s.id === id)) throw error(404, "No existe ese supuesto");
    return { ...antes, supuestos: antes.supuestos.map((s) => (s.id === id ? { id, texto: s.texto, estado, ...(estado === "corregido" && { correccion }) } : s)) };
  }
  /** Sigue dependiendo de los supuestos que todavía afirma. */
  const poner = (texto: string, original?: Idea): Idea => (original?.texto === texto ? original
    : { id: original?.id ?? randomUUID(), texto, supuestos: antes.supuestos.filter((s) => daPorHecho(texto, [s.texto]).length).map((s) => s.id), propia: true });
  const lista = (l: (typeof LISTAS)[number]) => cambio[l]?.map(({ id, texto }) => {
    const original = antes[l].find((i) => (id ? i.id === id : i.texto === texto));
    if (id && !original) throw error(404, "No existe esa idea");
    return poner(texto, original);
  }) ?? antes[l];
  const m = antes.mecanismo;
  const mecanismo = { problema: poner(cambio.mecanismo?.problema ?? m.problema.texto, m.problema), solucion: poner(cambio.mecanismo?.solucion ?? m.solucion.texto, m.solucion) };
  const escrito = [...antes.escrito, ...agregado(m.problema.texto, mecanismo.problema.texto), ...agregado(m.solucion.texto, mecanismo.solucion.texto)];
  return {
    dolores: lista("dolores"), deseos: lista("deseos"), objeciones: lista("objeciones"), mecanismo,
    supuestos: antes.supuestos, escrito: vigentes(escrito, `${mecanismo.problema.texto}\n${mecanismo.solucion.texto}`),
  };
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
