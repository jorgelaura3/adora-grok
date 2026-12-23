// Lo que comparten los formatos de esta carpeta: narración, montaje con su cierre, y rehacer una escena.
import { createHash } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import type { Brief, Guion } from "../../../shared/schemas.ts";
import type { AudioVoz } from "../../audio/module.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx } from "../../contracts.ts";
import type { Lienzo } from "../../montage/ffmpeg.ts";
import type { EntradaMontaje, EscenaMontaje, TarjetaMontaje } from "../../montage/montar.ts";
import { ESTILOS } from "../../montage/styles/index.ts";
import { TIPO_CLIP } from "../../scenes/servicio.ts";
import type { CargaClip, ResultadoImagenEscena } from "../../scenes/tipos.ts";
import { palabras } from "../../script/reparto.ts";
import { cierreFiel } from "../../v1/cierre.ts";
import type { PedidoVideoV1 } from "../../v1/tipos.ts";
import type { Proyecto } from "../projects/tipos.ts";
import type { Estimacion, PedidoProduccion, PlanProduccion, VideoTerminado } from "../production/tipos.ts";
import { TIPO_VOZ, type CargaVoz } from "../production/trabajos.ts";

export const TIPO_MONTAJE = "grafico.montaje";
export const CIERRE = "cierre";
const SEGUNDOS_MUDA = 3;

export const seDice = (t: string) => palabras(t).length > 0;
type EscenaGuion = Guion["escenas"][number];
export const segundosMuda = ({ inicio = 0, fin = 0 }: EscenaGuion) => Math.max(SEGUNDOS_MUDA, fin - inicio);

export function resultado<T>(ctx: Ctx, id: string, que: string): T {
  const r = ctx.queue.get(id)?.result;
  if (!r) throw new ErrorDefinitivo(`Falta ${que}`);
  return r as T;
}

/** `VIDEO_SALIDA=180x320` achica el resultado para pruebas. */
export function lienzo(ctx: Ctx): Lienzo {
  const m = /^(\d+)x(\d+)$/.exec(ctx.config.env.VIDEO_SALIDA ?? "");
  return m ? { ancho: Number(m[1]), alto: Number(m[2]) } : { ancho: 1080, alto: 1920 };
}

/** La ficha con los datos confirmados, y lo que la persona escribió en el guion: también autoriza cifras. */
export function hechos(ctx: Ctx, { proyecto, guionId }: PedidoProduccion): { brief: Brief; fuentes: string[] } {
  return {
    brief: ctx.services.proyectos.brief(proyecto.id),
    fuentes: proyecto.leer("guiones")?.guiones.find((g) => g.id === guionId)?.escrito ?? [],
  };
}

/** Trabajo cuyo resultado es la voz de esa parte (`AudioVoz`): el número de una escena o CIERRE. */
export type Narracion = (parte: string | number) => string | undefined;

const partesDe = ({ cierre }: Guion, escenas: EscenaGuion[]) => [
  ...escenas.filter((e) => seDice(e.voz)).map((e) => ({ id: String(e.numero), texto: e.voz })),
  ...(seDice(cierre.voz) ? [{ id: CIERRE, texto: cierre.voz }] : []),
];

/** Un solo pedido de voz para las escenas indicadas y el cierre. */
export function narrar(ctx: Ctx, p: PedidoProduccion, escenas: EscenaGuion[], { voz, quien, dependsOn }: {
  voz: string; /** Descripción de quien habla. */ quien?: string; dependsOn?: string[];
}): Narracion {
  const partes = partesDe(p.guion, escenas);
  if (!partes.length) return () => undefined;
  const narracionId = ctx.services.audio.encolarNarracion({
    groupId: p.proyecto.id, clave: p.prefijo, partes, voz, quien, dependsOn, pais: p.proyecto.datos.brief.pais, motor: p.proyecto.motor,
  });
  const ids = new Map(partes.map(({ id }) => [id, p.encolar({
    type: TIPO_VOZ, key: `voz:${id}`, dependsOn: [narracionId], payload: { narracionId, parte: id } satisfies CargaVoz,
  })]));
  return (parte) => ids.get(String(parte));
}

interface EscenaCarga {
  numero: number; clipId: string; imagenId?: string; vozId?: string; texto: string;
  /** Lo que dura si no hay voz ni sonido propio. */
  segundos?: number;
  usarAudioClip?: boolean; franja?: EscenaMontaje["franja"];
}
interface CargaMontaje {
  escenas: EscenaCarga[];
  tarjeta: Omit<TarjetaMontaje, "vozKey" | "fondoKey">;
  vozCierre?: string; musica: boolean; estilo?: string;
  /** Trabajos que solo aportan avisos. */
  otros: string[];
}

/** Lo que impide producir y se sabe sin leer archivos. */
export function faltanMotores(ctx: Ctx, proyecto: Proyecto, tipos: ("image" | "video" | "voice")[]): string[] {
  return tipos.flatMap((tipo) => { try { ctx.engines.resolve(tipo, proyecto.motor); return []; } catch (e) { return [(e as Error).message]; } });
}
export const hayVoz = (proyecto: Proyecto) => (proyecto.leer("guiones")?.guiones ?? []).some(({ guion }) => partesDe(guion, guion.escenas).length);

/** `filmadas`: escenas con imagen y clip del motor. `textos` no tiene casilla propia: solo se suma a los totales. */
export function estimacion(ctx: Ctx, guion: Guion, { narradas, filmadas = 0, textos = 0 }: { narradas: EscenaGuion[]; filmadas?: number; textos?: number }): Estimacion {
  const partes = partesDe(guion, narradas).length, voces = partes ? 1 : 0, revisiones = ctx.services.revisorImagen ? filmadas : 0;
  const minimo = textos + voces + filmadas * 2 + revisiones;
  // Cada corrección es otra imagen y otra revisión. Si la narración no se puede cortar, cada parte se pide además por separado.
  return { imagenes: filmadas, clips: filmadas, voces, revisiones, minimo, maximo: minimo + (partes > 1 ? partes : 0) + 2 * revisiones * (ctx.services.maxCorreccionesImagen ?? 0) };
}

/** Encola el video terminado. Con las mismas piezas devuelve el que ya existe, y lo reintenta si había fallado. */
export function encolarMontaje(ctx: Ctx, p: PedidoProduccion, { escenas, vozCierre, otros = [], nombre = "Video" }: {
  escenas: EscenaCarga[]; vozCierre?: string; otros?: string[]; nombre?: string;
}): { nombre: string; jobId: string } {
  const { brief, fuentes } = hechos(ctx, p);
  const { titular, oferta, detalle, llamado } = cierreFiel(ctx, { brief, item: { indicaciones: fuentes.join("\n"), guionPropio: "" } } as PedidoVideoV1, p.guion.cierre);
  const { formato, opciones: { estilo } } = p.proyecto.datos;
  const carga: CargaMontaje = {
    escenas, vozCierre, otros, musica: ctx.services.catalogo.formato(formato).musica,
    tarjeta: { titular, oferta, detalle, llamado, marca: brief.marca, destino: brief.destino, fotoKey: brief.fotosProducto[0] },
    ...(estilo && ESTILOS[estilo] && { estilo }),
  };
  const piezas = createHash("sha256").update(JSON.stringify(escenas.map((e) => e.clipId))).digest("hex").slice(0, 12);
  const jobId = p.encolar({
    type: TIPO_MONTAJE, key: `montaje:${nombre}:${piezas}`, payload: carga,
    dependsOn: [...new Set([...escenas.flatMap((e) => [e.clipId, ...(e.vozId ? [e.vozId] : [])]), ...(vozCierre ? [vozCierre] : []), ...otros])],
  });
  ctx.queue.retry(jobId);
  return { nombre, jobId };
}

export function registrarComunes(ctx: Ctx) {
  ctx.queue.register(TIPO_MONTAJE, async (c: CargaMontaje, { signal, progress }: ContextoTrabajo): Promise<VideoTerminado> => {
    const pista = c.musica ? ctx.services.audio.listarMusica().find((m) => m.origen === "carpeta") : undefined;
    const musicaKey = await ctx.services.audio.musicaDeFondo(pista?.id);
    const clips = c.escenas.map((e) => resultado<{ key: string; keyImagen?: string; avisos?: string[] }>(ctx, e.clipId, `el clip de la escena ${e.numero}`));
    const fondoKey = clips.findLast((x) => x.keyImagen)?.keyImagen;
    const entrada: EntradaMontaje = {
      escenas: c.escenas.map((e, i) => {
        const voz = e.vozId ? resultado<AudioVoz>(ctx, e.vozId, `la voz de la escena ${e.numero}`) : undefined;
        return {
          clipKey: clips[i]!.key, texto: e.texto, franja: e.franja,
          ...(voz ? { vozKey: voz.key, words: voz.words } : { usarAudioClip: e.usarAudioClip, seconds: e.segundos }),
        };
      }),
      tarjeta: {
        ...c.tarjeta, ...(!c.tarjeta.fotoKey && fondoKey && { fondoKey }),
        vozKey: c.vozCierre && resultado<AudioVoz>(ctx, c.vozCierre, "la voz del cierre").key,
      },
      musicaKey: musicaKey ?? undefined, estilo: c.estilo, salida: lienzo(ctx),
    };
    const r = await ctx.services.montaje.montar(entrada, { signal, onProgress: progress });
    const imagenes = c.escenas.flatMap((e) => (e.imagenId ? resultado<ResultadoImagenEscena>(ctx, e.imagenId, "una imagen").avisos : []));
    const otros = c.otros.flatMap((id) => (ctx.queue.get(id)?.result as { avisos?: string[] } | null)?.avisos ?? []);
    return { ...r, avisos: [...new Set([...otros, ...imagenes, ...clips.flatMap((x) => x.avisos ?? [])])], entrada };
  }, { concurrency: 2 });
}

/** Rehace la imagen o el clip de una escena hecha por el motor. */
export function repetirEscena(ctx: Ctx, p: PedidoProduccion, plan: PlanProduccion, { numero, que }: { numero: number; que: "imagen" | "clip" }): PlanProduccion["escenas"] {
  const escena = plan.escenas.find((e) => e.numero === numero);
  if (!escena) throw new HTTPException(404, { message: `No existe la escena ${numero}` });
  if (!escena.imagenJobId) throw new HTTPException(409, { message: `La escena ${numero} muestra tu grabación: no se genera, así que no se puede rehacer.` });
  const { imagen, clip } = ctx.services.escenas.repetir({ groupId: p.proyecto.id, prefijo: p.prefijo, numero, que });
  const listos = ctx.queue.group(p.proyecto.id).filter((t) => t.type === TIPO_CLIP && t.status === "listo" && (t.payload as CargaClip).prefijo === p.prefijo);
  return plan.escenas.map((e) => {
    if (e === escena) return { ...e, imagenJobId: imagen, clipJobId: clip };
    // Si el último cambio de otra escena no salió, vale su último clip bueno.
    const bueno = listos.findLast((t) => (t.payload as CargaClip).escena.numero === e.numero);
    return bueno ? { ...e, imagenJobId: (bueno.payload as CargaClip).imagenJobId, clipJobId: bueno.id } : e;
  });
}

/** La imagen con la que se hizo un clip. */
export const imagenDe = (ctx: Ctx, clipId: string) => (ctx.queue.get(clipId)?.payload as CargaClip | undefined)?.imagenJobId;
