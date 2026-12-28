// De un trabajo encolado a los pedidos que hará. Usa las mismas funciones con que cada trabajo arma los suyos.
import { vaPorPartes, type PedidoNarracion, type PedidoVozEscena } from "../audio/voz.ts";
import { TIPO_DISENO, TIPO_FONDO } from "../cierre/module.ts";
import type { Ctx, Trabajo } from "../contracts.ts";
import { revisaClips, revisaPiezas } from "../review/clip.ts";
import { TIPO_CANCION } from "../music/module.ts";
import { tramosPrevistos } from "../music/estimar.ts";
import { pedidoMusica, type PedidoCancion } from "../music/pedido.ts";
import { conCalidadPosible } from "../scenes/calidad.ts";
import { pedidoClip, pedidoImagen, segundosDeClip } from "../scenes/pedidos.ts";
import { TIPO_CLIP, TIPO_IMAGEN } from "../scenes/servicio.ts";
import type { CargaClip, CargaImagen, EstadoClip, EstadoImagen } from "../scenes/tipos.ts";
import { palabras } from "../script/reparto.ts";
import { PALABRAS_POR_SEGUNDO } from "../script/revision.ts";
import type { Previsto } from "./tipos.ts";

/** El precio de un texto o una voz no depende de lo que dice. La voz debe existir: hay motores que rechazan una desconocida. */
export const TEXTO: Previsto["pedido"] = { kind: "text", prompt: "-", jsonSchema: {} };
/** Uno que escribe un guion de esas escenas. */
export const textoDe = (escenas: number): Previsto["pedido"] => ({ ...TEXTO, escenas } as Previsto["pedido"]);
const REVISION: Previsto["pedido"] = { ...TEXTO, corta: true };
/** Lo normal es que una revisión cueste menos que un guion; el máximo cuenta por si el modelo piensa igual de largo. */
export const revisiones = (motor: string | undefined, minimo: number, maximo: number): Previsto[] =>
  [{ motor, pedido: REVISION, minimo, maximo: 0 }, { motor, pedido: TEXTO, minimo: 0, maximo }];
/** Lo medido en videos reales: quien habla suele decir una frase más corta que la que cabe en la escena. */
const FRASE_CORTA = 2;
/** Para un guion que la IA aún no escribe: el mínimo cuenta con frases más cortas en los clips hablados. */
export const sinGuion = (previstos: Previsto[]): Previsto[] => previstos.flatMap((p) => (p.pedido.kind === "video" && p.pedido.speech
  ? [{ ...p, pedido: { ...p.pedido, seconds: segundosDeClip(p.pedido.seconds - FRASE_CORTA) }, maximo: 0 }, { ...p, minimo: 0 }] : [p]));
const VOZ: Previsto["pedido"] = { kind: "voice", prompt: "-", language: "es", voice: "cercano" };
/** Una voz que lee eso; se cobra por lo que ocupa. */
export const vozDe = (texto: string): Previsto["pedido"] => ({ ...VOZ, prompt: texto || "-" });
/** Una de esas partes pedida por separado, a su tamaño medio. */
const enPartes = (partes: { texto: string }[]) => { const t = partes.map((p) => p.texto).join(" "); return vozDe(t.slice(0, Math.ceil(t.length / Math.max(1, partes.length)))); };

/** Lo que dura una voz: medido si ya se grabó; si no, según su texto. */
function segundosDeVoz(ctx: Ctx, id: string): number {
  const t = ctx.queue.get(id);
  const { seconds } = (t?.result ?? {}) as { seconds?: number };
  if (seconds) return seconds;
  const carga = t?.payload as Partial<PedidoVozEscena> & { narracionId?: string; parte?: string };
  const { narracionId, parte } = carga;
  if (!narracionId) return palabras(carga.texto ?? "").length / PALABRAS_POR_SEGUNDO;
  const fuente = ctx.queue.get(narracionId)!;
  const hecha = (fuente.result as { partes?: { id: string; seconds: number }[] } | null)?.partes?.find((p) => p.id === parte);
  if (hecha) return hecha.seconds;
  if (fuente.type === TIPO_CANCION) {
    const { secciones } = fuente.payload as PedidoCancion;
    return tramosPrevistos(secciones)[secciones.findIndex((s) => s.id === parte)] ?? 0;
  }
  return palabras((fuente.payload as PedidoNarracion).partes.find((p) => p.id === parte)?.texto ?? "").length / PALABRAS_POR_SEGUNDO;
}

const HOLGURA_CANTO = 1;
function sinCantar(ctx: Ctx, vozJobId: string): boolean {
  const { narracionId } = (ctx.queue.get(vozJobId)?.payload ?? {}) as { narracionId?: string };
  const fuente = narracionId ? ctx.queue.get(narracionId) : null;
  return fuente?.type === TIPO_CANCION && !fuente.result;
}

/** Ya salió un pedido que quizá se pueda recoger, sin pedir otro. */
function enviado({ state }: Trabajo): boolean {
  const s = (state ?? {}) as { id?: string; externalId?: string; unica?: { id?: string } | null };
  return !!(s.id || s.externalId || s.unica?.id);
}

export function crearPrevision(ctx: Ctx) {
  const porPartes = ctx.db.prepare("SELECT COUNT(*) AS sueltas, COUNT(*) - COUNT(audio) AS faltan FROM narracion_partes WHERE trabajo = ?");
  return (trabajos: Trabajo[]): Previsto[] => trabajos.flatMap((t): Previsto[] => {
    const { motor } = t.payload as { motor?: string };
    switch (t.type) {
      case TIPO_IMAGEN: {
        const c = t.payload as CargaImagen, { externalId, porRevisar, revisionId, intentos = [] } = (t.state ?? {}) as Partial<EstadoImagen>;
        const revisa = !!ctx.services.revisorImagen;
        const quedan = intentos.at(-1)?.aprobada ? 0 : Math.max(0, 1 + (revisa ? ctx.services.maxCorreccionesImagen ?? 0 : 0) - intentos.length);
        const imagenes = Math.max(0, quedan - (porRevisar ? 1 : 0));
        return [
          { motor, pedido: pedidoImagen(c, c.producto.fotos, []), minimo: porRevisar || externalId ? 0 : Math.min(1, imagenes), maximo: imagenes },
          ...(revisa ? revisiones(motor, revisionId ? 0 : Math.min(1, quedan), quedan) : []),
        ];
      }
      case TIPO_CLIP: {
        const revision = (minimo: number): Previsto[] => (revisaClips(ctx, motor) ? revisiones(motor, minimo, 1) : []);
        const c = t.payload as CargaClip, { vozJobId, segundos = 0 } = c.escena;
        const pedir = (s: number) => conCalidadPosible(ctx, motor, pedidoClip(c, "imagen.png", c.producto.fotos, s));
        // Nadie canta a la medida exacta: hasta tener la canción, cada clip puede durar un poco menos o más.
        if (vozJobId && sinCantar(ctx, vozJobId)) {
          const s = segundosDeVoz(ctx, vozJobId);
          return [{ motor, pedido: pedir(s - HOLGURA_CANTO), minimo: 1, maximo: 0 }, { motor, pedido: pedir(s + HOLGURA_CANTO), minimo: 0, maximo: 1 }, ...revision(1)];
        }
        const pedido = pedir(vozJobId ? segundosDeVoz(ctx, vozJobId) : segundos);
        // Con un clip anterior quizá no haga falta otro: depende de lo que dure la voz nueva.
        return [{ motor, pedido, minimo: c.anteriorJobId || (t.state as EstadoClip | null)?.externalId ? 0 : 1, maximo: 1 }, ...revision(c.anteriorJobId ? 0 : 1)];
      }
      case "voz.narracion": {
        // Si el audio no se puede cortar con seguridad, cada parte se pide además por separado.
        const { partes } = t.payload as PedidoNarracion, { length } = partes;
        // Si ya se empezó a pedir por separado, solo faltan las que no terminaron.
        const { sueltas, faltan } = porPartes.get(t.id) as { sueltas: number; faltan: number };
        if (sueltas) {
          const enviadas = Object.values((t.state as { partes?: Record<string, { id?: string } | null> } | null)?.partes ?? {}).filter((x) => x?.id).length;
          return [{ motor, pedido: enPartes(partes), minimo: Math.max(0, faltan - enviadas), maximo: faltan }];
        }
        if (!enviado(t) && vaPorPartes(ctx, partes, motor)) return [{ motor, pedido: enPartes(partes), minimo: length, maximo: length }];
        return [
          { motor, pedido: vozDe(partes.map((p) => p.texto).join("\n\n")), minimo: enviado(t) ? 0 : 1, maximo: 1 },
          ...(length > 1 ? [{ motor, pedido: enPartes(partes), minimo: 0, maximo: length }] : []),
        ];
      }
      case "voz.escena": return [{ motor, pedido: vozDe((t.payload as PedidoVozEscena).texto), minimo: enviado(t) ? 0 : 1, maximo: 1 }];
      case TIPO_CANCION: return [
        { motor, pedido: pedidoMusica(ctx, t.payload as PedidoCancion), minimo: enviado(t) ? 0 : 1, maximo: 1 },
        ...(revisaPiezas(ctx, motor) ? [{ motor, pedido: TEXTO, minimo: 0, maximo: 1 }] : []),
      ];
      case TIPO_DISENO: case TIPO_FONDO: return ctx.services.cierres.prever(t);
      // Un guion con defectos se pide corregir una vez.
      case "v1.guion": return [{ motor, pedido: TEXTO, minimo: enviado(t) ? 0 : 1, maximo: 2 }];
      default: return [];
    }
  });
}
