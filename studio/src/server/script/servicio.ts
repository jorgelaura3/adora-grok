import { z } from "zod";
import type { Tematica } from "../../shared/catalog.ts";
import type { Entrada } from "../../shared/engine.ts";
import { Guion, OBJETIVOS, type Angulo, type Brief, type Escena } from "../../shared/schemas.ts";
import { ErrorDefinitivo, type Ctx, type OpcionesMotor } from "../contracts.ts";
import { pedirJson } from "./pedir.ts";
import { promptAjuste, promptAngulos, promptGuion, promptPropio, type Contexto } from "./prompts.ts";
import { dividirTexto, normalizar, palabras, repartirMomentos } from "./reparto.ts";
import { avisosDeGuion, conTiempos, plano, revisarTexto, SEGUNDOS_POR_ESCENA } from "./revision.ts";

export interface PedidoAngulos { brief: Brief; tematica: string; evitar?: string[]; cantidad?: number }
export interface PedidoGuion {
  brief: Brief; tematica: string; clips: number; angulo?: Angulo; indicaciones?: string;
  /** Análisis de un anuncio ajeno, para `clonar`. */
  referencia?: unknown;
  segundosPorEscena?: number;
}
export interface PedidoAjuste { brief: Brief; guion: Guion; nota: string }
export interface PedidoGuionPropio { brief: Brief; tematica: string; texto: string; clips: number }
export interface GuionConAvisos { guion: Guion; avisos: string[] }

/** Cada método equivale a un solo pedido: basta guardar un `externalId` por trabajo para retomarlo. */
export interface ServicioGuion {
  proponerAngulos(p: PedidoAngulos, opts?: OpcionesMotor): Promise<Angulo[]>;
  escribirGuion(p: PedidoGuion, opts?: OpcionesMotor): Promise<GuionConAvisos>;
  ajustarGuion(p: PedidoAjuste, opts?: OpcionesMotor): Promise<GuionConAvisos>;
  /** Conserva las palabras de `texto`; el cierre queda sin voz. */
  guionPropio(p: PedidoGuionPropio, opts?: OpcionesMotor): Promise<GuionConAvisos>;
}

const Texto = z.string().trim();
const Lleno = Texto.min(1);
const VisualIA = z.object({ objetivo: z.enum(OBJETIVOS), hablante: Texto, queSeVe: Lleno });
const TarjetaIA = z.object({ titular: Lleno, oferta: Texto, detalle: Texto, llamado: Lleno });
const BaseIA = z.object({
  titulo: Lleno, angulo: Texto,
  copy: z.object({ titulo: Lleno, textoPrincipal: Lleno, mensajePrecargado: Texto }),
});
const AnguloIA = z.object({ nombre: Lleno, motivacion: Lleno, gancho: Lleno, situacion: Lleno });
const GuionIA = (n: number) => BaseIA.extend({ escenas: z.array(VisualIA.extend({ voz: Lleno })).length(n), cierre: TarjetaIA.extend({ voz: Lleno }) });
const PropioIA = (n: number) => BaseIA.extend({ escenas: z.array(VisualIA).length(n), cierre: TarjetaIA });
const AjusteIA = BaseIA.extend({ escenas: z.array(VisualIA.extend({ voz: Texto })).min(1).max(15), cierre: TarjetaIA.extend({ voz: Texto }) });

const clave = (t: string) => plano(t).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const fotos = (b: Brief): Entrada[] => b.fotosProducto.map((key) => ({ role: "product", key }));
const hilo = (t: Tematica) => t.estructura.map((e) => e.instruccion).join("\n");

function armar(ia: z.output<typeof AjusteIA>, tipo: Escena["tipo"]): Guion {
  const quien = (h: string) => ({ narrador: "Narrador", mudo: "Narrador", cancion: "Cantante", dialogo: h || "Personaje" })[tipo];
  return conTiempos(Guion.parse({
    ...ia,
    escenas: ia.escenas.map((e, i) => ({ ...e, numero: i + 1, tipo: e.voz ? tipo : "mudo", hablante: quien(e.hablante) })),
  }));
}

export function crearServicioGuion(ctx: Ctx): ServicioGuion {
  const contexto = (brief: Brief): Contexto => {
    const { catalogo } = ctx.services;
    return { brief, pais: catalogo.pais(brief.pais), llamado: catalogo.todo.destinos.find((d) => d.id === brief.destino)!.descripcion };
  };

  return {
    async proponerAngulos({ brief, tematica, evitar = [], cantidad = 5 }, opts) {
      const t = ctx.services.catalogo.tematica(tematica);
      const vistos = evitar.map(clave).filter(Boolean);
      const esNuevo = (a: Angulo, i: number, todos: Angulo[]) => {
        const nombre = clave(a.nombre), gancho = clave(a.gancho);
        return !vistos.some((v) => v === nombre || v.includes(gancho))
          && todos.findIndex((b) => clave(b.nombre) === nombre || clave(b.gancho) === gancho) === i;
      };
      const { angulos } = await pedirJson(ctx, {
        ...opts,
        schema: z.object({ angulos: z.array(AnguloIA).min(cantidad) }),
        prompt: promptAngulos(contexto(brief), t, cantidad, evitar.slice(-40)),
        revisar: ({ angulos }) => angulos.flatMap((a, i) => [
          ...(esNuevo(a, i, angulos) ? [] : [`Ángulo ${i + 1}: «${a.nombre}» repite otro o ya se mostró.`]),
          ...revisarTexto(`Ángulo ${i + 1}`, Object.values(a).join("\n"), brief, [hilo(t)]),
        ]),
      });
      const nuevos = angulos.filter(esNuevo).slice(0, cantidad);
      if (!nuevos.length) throw new ErrorDefinitivo("La IA solo repitió ángulos ya mostrados. Cambia la ficha o escribe tu propio ángulo.");
      return nuevos;
    },

    async escribirGuion({ brief, tematica, clips, angulo, indicaciones, referencia, segundosPorEscena = SEGUNDOS_POR_ESCENA }, opts) {
      const t = ctx.services.catalogo.tematica(tematica);
      const revision = { segundosPorEscena, fuentes: [hilo(t), indicaciones ?? "", ...Object.values(angulo ?? {})] };
      const ia = await pedirJson(ctx, {
        ...opts,
        schema: GuionIA(clips),
        prompt: promptGuion(contexto(brief), {
          tematica: t, momentos: repartirMomentos(t.estructura, clips), segundos: segundosPorEscena, angulo, indicaciones, referencia,
        }),
        inputs: fotos(brief),
        revisar: (g) => avisosDeGuion(armar(g, t.tipoEscena), brief, revision),
      });
      const guion = armar({ ...ia, angulo: ia.angulo || angulo?.nombre || "" }, t.tipoEscena);
      return { guion, avisos: avisosDeGuion(guion, brief, revision) };
    },

    async ajustarGuion({ brief, guion, nota }, opts) {
      const tipo = guion.escenas.find((e) => e.tipo !== "mudo")?.tipo ?? "narrador";
      const revision = { fuentes: [nota] };
      // Lo que la persona ya tenía no se corrige sin que lo pida.
      const previos = new Set(avisosDeGuion(guion, brief, revision));
      const ia = await pedirJson(ctx, {
        ...opts,
        schema: AjusteIA,
        prompt: promptAjuste(contexto(brief), guion, nota, tipo, SEGUNDOS_POR_ESCENA),
        inputs: fotos(brief),
        revisar: (g) => avisosDeGuion(armar(g, tipo), brief, revision).filter((a) => !previos.has(a)),
      });
      const nuevo = armar(ia, tipo);
      return { guion: nuevo, avisos: avisosDeGuion(nuevo, brief, revision) };
    },

    async guionPropio({ brief, tematica, texto, clips }, opts) {
      const t = ctx.services.catalogo.tematica(tematica);
      if (!palabras(texto).length) throw new ErrorDefinitivo("El guion propio está vacío.");
      const voces = dividirTexto(texto, clips);
      if (normalizar(voces.join(" ")) !== normalizar(texto)) throw new ErrorDefinitivo("No se pudo dividir el guion sin cambiar sus palabras.");
      // La voz no se toma de la IA, así no puede cambiarla.
      const conVoz = (ia: z.output<ReturnType<typeof PropioIA>>) => armar({
        ...ia, escenas: ia.escenas.map((e, i) => ({ ...e, voz: voces[i]! })), cierre: { ...ia.cierre, voz: "" },
      }, t.tipoEscena);
      const revision = { fuentes: [texto, hilo(t)] };
      const ia = await pedirJson(ctx, {
        ...opts,
        schema: PropioIA(voces.length),
        prompt: promptPropio(contexto(brief), t, voces, repartirMomentos(t.estructura, voces.length)),
        inputs: fotos(brief),
        // Los avisos de las escenas son sobre el texto del vendedor; la IA no puede corregirlos.
        revisar: (g) => avisosDeGuion(conVoz(g), brief, revision).filter((a) => !a.startsWith("Escena ")),
      });
      const guion = conVoz(ia);
      const avisos = avisosDeGuion(guion, brief, revision);
      if (voces.length !== clips)
        avisos.unshift(`Pediste ${clips} escenas y tu texto se dividió en ${voces.length}${voces.length > clips ? " por sus líneas en blanco" : ": es muy corto para más"}.`);
      return { guion, avisos };
    },
  };
}
