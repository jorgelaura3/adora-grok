// `producto-solo` y `animados`: imágenes y clips del motor, sin personas, con una dirección fija para todo el video.
import type { Ctx } from "../../contracts.ts";
import { palabras } from "../../script/reparto.ts";
import type { PedidoProduccion, PlanProduccion, ProductorFormato } from "../production/tipos.ts";
import { comprobarArchivos } from "./archivos.ts";
import { CIERRE, encolarMontaje, estimacion, faltanMotores, filmar, hayVoz, hechos, narrar, repetirEscena, segundosMuda, type Voces } from "./comun.ts";

type EscenaGuion = PedidoProduccion["guion"]["escenas"][number];

const ESTUDIO = "Fotografía publicitaria de producto en estudio: luz principal suave, contraluz que marca el contorno, reflejos limpios, fondo liso de un mismo color en todo el video. "
  + "Solo el producto exacto de las fotos y, como mucho, algún elemento sencillo de apoyo. Sin personas, manos ni partes del cuerpo";
/** Un plano distinto por escena; se repite el ciclo si hay más. */
const PLANOS = [
  "Plano detalle muy cercano a la parte más llamativa del producto; la cámara avanza despacio hacia él",
  "Plano medio de tres cuartos, el producto sobre una base; la cámara gira alrededor en un arco corto",
  "Plano cenital del producto con sombra marcada; la cámara desciende con suavidad",
  "Plano bajo y frontal que lo hace ver imponente; la cámara sube lentamente",
  "Plano lateral con una franja de luz que recorre la superficie; la cámara se desliza de lado",
  "Plano entero y frontal, centrado y con aire alrededor; la cámara se aleja muy despacio",
];

function armar(ctx: Ctx, p: PedidoProduccion, voces: Voces, escenas: PlanProduccion["escenas"]): PlanProduccion {
  return {
    versiones: [encolarMontaje(ctx, p, {
      vozCierre: voces[CIERRE]?.jobId,
      escenas: p.guion.escenas.map((e) => {
        const { imagenJobId, clipJobId } = escenas.find((x) => x.numero === e.numero)!;
        return { numero: e.numero, clipId: clipJobId!, imagenId: imagenJobId, vozId: voces[e.numero]?.jobId, texto: e.voz, segundos: segundosMuda(e) };
      }),
    })],
    escenas, voces,
  };
}

interface Direccion { estiloVisual: string; escena(e: EscenaGuion, i: number): string }
function productor(ctx: Ctx, formato: string, voz: string, direccion: (p: PedidoProduccion) => Direccion, exigeFoto = false): ProductorFormato {
  return {
    formatos: [formato], reutiliza: true,
    faltan: (proyecto) => [
      ...(exigeFoto && !proyecto.datos.brief.fotosProducto.length ? ["Falta al menos una foto del producto."] : []),
      ...faltanMotores(ctx, proyecto, ["image", "video", ...(hayVoz(proyecto) ? ["voice" as const] : [])]),
    ],
    estimar: (p, guion) => estimacion(ctx, guion, { narradas: guion.escenas, filmadas: guion.escenas.length, motor: p.motor }),
    producir(p) {
      const { brief } = hechos(ctx, p), { estiloVisual, escena } = direccion(p);
      const dependsOn = comprobarArchivos(p, { fotos: brief.fotosProducto });
      const voces = narrar(ctx, p, p.guion.escenas, { voz, dependsOn });
      return armar(ctx, p, voces, filmar(ctx, p, {
        estiloVisual, dependsOn, producto: { nombre: brief.marca, descripcion: [brief.queVende, brief.comoFunciona].filter(Boolean).join("\n"), fotos: brief.fotosProducto },
      }, p.guion.escenas.map((e, i) => {
        const vozJobId = voces[e.numero]?.jobId;
        return { numero: e.numero, objetivo: e.objetivo, queSeVe: escena(e, i), ...(vozJobId ? { vozJobId } : { segundos: segundosMuda(e) }) };
      })));
    },
    rehacer: (p, plan, escena) => armar(ctx, p, plan.voces!, repetirEscena(ctx, p, plan, escena)),
  };
}

const recortar = (t: string, max: number) => { const p = palabras(t); return p.length > max ? `${p.slice(0, max).join(" ")}…` : t; };

export const productorProducto = (ctx: Ctx) => productor(ctx, "producto-solo", "energico", () => ({
  estiloVisual: ESTUDIO,
  escena: (e, i) => `${PLANOS[i % PLANOS.length]}. Lo que se muestra: ${e.queSeVe}`,
}), true);

export const productorAnimados = (ctx: Ctx) => productor(ctx, "animados", "alegre", ({ guion, proyecto: { datos } }) => {
  const estilos = ctx.services.catalogo.todo.opciones.estiloAnimacion;
  const estilo = estilos.find((o) => o.id === datos.opciones.estiloAnimacion) ?? estilos[0]!;
  // La idea central va igual en cada pedido: quien dibuja una escena no ve las demás.
  return {
    estiloVisual: `${estilo.prompt} El mismo acabado, la misma paleta y los mismos personajes de animación en todas las escenas; nunca personas reales ni famosas. `
      + `Una sola metáfora visual de principio a fin, la que abre el video: «${recortar(guion.escenas[0]!.queSeVe, 45)}»${guion.angulo ? `, para contar esta idea: «${recortar(guion.angulo, 30)}»` : ""}. Cada escena es otro momento de esa misma metáfora`,
    escena: (e) => e.queSeVe,
  };
});
