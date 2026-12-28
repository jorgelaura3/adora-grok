// El estado de un video se calcula a partir de sus trabajos; solo la cancelación es un dato propio.
import type { Brief, Etapa, EstadoVideo, Guion } from "../../shared/schemas.ts";
import { conCalidad, ETAPAS } from "../../shared/schemas.ts";
import type { Ctx, Trabajo } from "../contracts.ts";
import { trabajosDeCierre } from "../cierre/module.ts";
import { TIPO_CLIP, TIPO_IMAGEN } from "../scenes/servicio.ts";
import type { CargaClip, CargaImagen, ResultadoClipEscena, ResultadoImagenEscena } from "../scenes/tipos.ts";
import { TIPO_CANCION, type ResultadoCancion } from "../music/module.ts";
import type { Tabla } from "./tabla.ts";
import { TIPO_APROBACION, TIPO_BOCETO, TIPO_GUION, TIPO_MONTAJE, type CargaMontaje, type CargaVoz, type FilaVideo, type ResultadoMontaje, type VistaVideo } from "./tipos.ts";

const PESO: Record<Etapa, number> = { guion: 0.1, voz: 0.1, imagenes: 0.3, clips: 0.35, montaje: 0.15 };

interface Piezas { numero: number; /** La del clip, si ya hay clip. */ imagen?: ResultadoImagenEscena; clip?: ResultadoClipEscena }
export interface Actuales { porEtapa: Record<Etapa, Trabajo[]>; /** Lo último terminado. */ escenas: Piezas[]; /** Del video guardado; vacío si aún no hay. */ delVideo: Piezas[]; montaje?: Trabajo<CargaMontaje, ResultadoMontaje>; /** Los borradores animados, del más viejo al más nuevo, mientras el video espere aprobación. */ bocetos?: Trabajo<unknown, ResultadoMontaje>[] }

/** Cuentan los trabajos que usa el último montaje: una versión reemplazada puede fallar o cancelarse sin consecuencias. */
export function actuales(ctx: Ctx, id: string, videoKey?: string | null): Actuales {
  const grupo = ctx.queue.group(id);
  const de = (...tipos: string[]) => grupo.filter((t) => tipos.includes(t.type));
  const montaje = de(TIPO_MONTAJE).at(-1) as Actuales["montaje"];
  const porId = new Map(grupo.map((t) => [t.id, t]));
  const clips = (montaje?.payload.escenas ?? []).map((e) => porId.get(e.clip) as Trabajo<CargaClip>);
  // Cada voz va después de la narración de la que sale: al reintentar hay que empezar por ella.
  const voces = [...(montaje?.payload.escenas ?? []).map((e) => e.voz), montaje?.payload.vozCierre]
    .flatMap((v) => (v ? [(porId.get(v)!.payload as Partial<CargaVoz>).narracionId, v] : []));
  const imagenes = clips.map((c) => porId.get(c.payload.imagenJobId)!);
  const terminado = (tipo: string, usado: Trabajo, numero: number) => (usado.status === "listo" ? usado
    : grupo.findLast((t) => t.type === tipo && t.status === "listo" && (t.payload as CargaImagen).escena.numero === numero));
  const piezas = (numero: number, clip?: Trabajo, imagen?: Trabajo) => ({
    numero, clip: clip?.result ?? undefined, imagen: (clip ? porId.get((clip.payload as CargaClip).imagenJobId) : imagen)?.result ?? undefined,
  }) as Piezas;
  const escenas = clips.map((c, i) => {
    const { numero } = c.payload.escena;
    return piezas(numero, terminado(TIPO_CLIP, c, numero), terminado(TIPO_IMAGEN, imagenes[i]!, numero));
  });
  const visto = videoKey ? de(TIPO_MONTAJE).find((t) => (t.result as ResultadoMontaje | null)?.key === videoKey) : undefined;
  const delVideo = visto ? (visto.payload as CargaMontaje).escenas.map((e) => piezas(e.numero, porId.get(e.clip))) : [];
  const [aprobacion] = de(TIPO_APROBACION);
  return {
    escenas, delVideo, montaje, ...(aprobacion && aprobacion.status !== "listo" && { bocetos: de(TIPO_BOCETO) as Actuales["bocetos"] }),
    porEtapa: {
      guion: de(TIPO_GUION), voz: [...new Set(voces)].flatMap((v) => (v ? [porId.get(v)!] : [])),
      imagenes, clips, montaje: montaje ? [...trabajosDeCierre(montaje.payload.cierre).map((x) => porId.get(x)!), montaje] : [],
    },
  };
}

const hechos = (ts: Trabajo[]) => ts.filter((t) => t.status === "listo").length;
const terminada = (ts: Trabajo[]) => hechos(ts) === ts.length;

function avance({ porEtapa }: Actuales): number {
  // Hasta que hay guion no se sabe cuánto trabajo queda.
  const guion = porEtapa.guion[0];
  if (guion?.status !== "listo") return PESO.guion * (guion?.progress ?? 0);
  return ETAPAS.reduce((suma, e) => {
    const ts = porEtapa[e];
    return suma + PESO[e] * (ts.length ? ts.reduce((s, t) => s + t.progress, 0) / ts.length : 1);
  }, 0);
}

function etiquetaDe(etapa: Etapa, ts: Trabajo[]): string {
  switch (etapa) {
    case "guion": return "Escribiendo el guion";
    case "voz": return ts.some((t) => t.type === TIPO_CANCION) ? "Creando la canción" : "Grabando la voz";
    case "imagenes": return `Creando imágenes (${hechos(ts)} de ${ts.length})`;
    case "clips": return `Animando escenas (${hechos(ts)} de ${ts.length})`;
    case "montaje": return ts.at(-1)?.stage || "Montando el video";
  }
}

function explicar(etapa: Etapa, t: Trabajo): string {
  const n = (t.payload as { escena?: { numero: number } }).escena?.numero;
  const que = {
    guion: "No se pudo escribir el guion", voz: t.type === TIPO_CANCION ? "No se pudo crear la canción" : "No se pudo grabar la voz", imagenes: `No se pudo crear la imagen de la escena ${n}`,
    clips: `No se pudo animar la escena ${n}`, montaje: `No se pudo montar el ${t.type === TIPO_BOCETO ? "borrador animado" : "video"}`,
  }[etapa];
  return t.error ? `${que}: ${t.error.slice(0, 300)}` : `${que}.`;
}

function textoAnuncio(guion: Guion, b: Brief, llamado: string): string {
  return guion.copy.textoPrincipal.trim()
    || [b.dolor, `${b.marca}: ${b.queVende}`, ...b.beneficios.map((x) => `✅ ${x}`), b.oferta, llamado].filter(Boolean).join("\n");
}

/** El último borrador animado terminado, mientras el video espere aprobación. */
export const bocetoDe = ({ bocetos }: Actuales) => bocetos?.findLast((t) => t.status === "listo")?.result ?? undefined;

export function estadoDe(v: FilaVideo, { porEtapa, montaje, bocetos }: Actuales): { estado: EstadoVideo; etapa: Etapa; roto?: Trabajo } {
  const pendiente = ETAPAS.find((e) => !terminada(porEtapa[e])) ?? "montaje";
  if (v.cancelado) return { estado: "cancelado", etapa: pendiente };
  for (const etapa of ETAPAS) {
    const roto = porEtapa[etapa].find((t) => t.status === "fallido");
    if (roto) return { estado: "fallido", etapa, roto };
  }
  const boceto = bocetos?.at(-1);
  if (boceto?.status === "fallido") return { estado: "fallido", etapa: "montaje", roto: boceto };
  const guion = porEtapa.guion[0];
  if (guion?.status !== "listo") return { estado: guion?.status === "pendiente" && !guion.attempts ? "en_cola" : "dirigiendo", etapa: "guion" };
  if (boceto) return boceto.status === "listo" ? { estado: "por_aprobar", etapa: "clips" } : { estado: "produciendo", etapa: pendiente === "clips" ? "montaje" : pendiente };
  return { estado: montaje?.status === "listo" ? "completado" : "produciendo", etapa: pendiente };
}

/** Lo que ve la persona: un cambio que no salió no quita el video que ya estaba listo. */
function paraMostrar(v: FilaVideo, a: Actuales): { estado: EstadoVideo; etapa: Etapa; error?: string } {
  const { estado, etapa, roto } = estadoDe(v, a);
  const error = roto && explicar(etapa, roto);
  if (!v.videoKey || (estado !== "fallido" && estado !== "cancelado")) return { estado, etapa, error };
  return {
    estado: "completado", etapa: "montaje",
    error: estado === "cancelado" ? "Se canceló el último cambio. El video anterior sigue disponible."
      : `El último cambio no se pudo hacer; el video anterior sigue disponible. ${error}`,
  };
}

export function ver(ctx: Ctx, tabla: Tabla, v: FilaVideo): VistaVideo {
  const a = actuales(ctx, v.id, v.videoKey);
  const { estado, etapa, error } = paraMostrar(v, a);
  // Un trabajo que se repite vuelve a contar desde cero; lo que ve la persona no retrocede.
  const progreso = estado === "completado" ? 1 : Math.max(v.progreso, Math.min(0.99, Math.round(avance(a) * 1000) / 1000));
  if (progreso > v.progreso) tabla.avanzar(v.id, progreso);
  const { brief, item } = v.pedido;
  const boceto = bocetoDe(a);
  const { catalogo, recursos } = ctx.services, pedidoPor = recursos.pedidoPor(v.id);
  return {
    id: v.id, lote: v.lote, creado: v.creado, estado, etapa, progreso,
    ...((estado === "dirigiendo" || estado === "produciendo") && { etiqueta: etapa === "montaje" && a.bocetos ? "Montando el borrador animado" : etiquetaDe(etapa, a.porEtapa[etapa]) }),
    ...(error && { error }),
    ...(v.videoKey && { videoKey: v.videoKey }), ...(boceto && { boceto }),
    ...(v.guion && { guion: v.guion, textoAnuncio: textoAnuncio(v.guion, brief, catalogo.llamado(brief)) }),
    avisos: [
      ...v.avisos, ...a.porEtapa.voz.flatMap((t) => (t.type === TIPO_CANCION ? (t.result as ResultadoCancion | null)?.avisos ?? [] : [])),
      ...ctx.services.cierres.avisos(a.montaje?.payload.cierre),
      ...(a.delVideo.length ? a.delVideo : a.escenas).flatMap((e) => [...(e.imagen?.avisos ?? []), ...(e.clip?.avisos ?? [])]),
    ],
    escenas: a.escenas.map((e) => ({
      numero: e.numero, ...(e.imagen && { imagenKey: e.imagen.key }), ...(e.clip && { clipKey: e.clip.key }),
    })),
    ...(catalogo.tematica(item.tematica).tipoEscena === "cancion" && { cantado: true }),
    pedido: { brief, item, ...conCalidad(v.pedido.calidad) }, ...(pedidoPor && { pedidoPor }),
    ...(v.pedido.motor && { motor: { id: v.pedido.motor, nombre: ctx.engines.list().find((m) => m.id === v.pedido.motor)?.nombre ?? v.pedido.motor, ...(v.pedido.motorDeducido && { deducido: true as const }) } }),
  };
}
