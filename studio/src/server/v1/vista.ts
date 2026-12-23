// El estado de un video se calcula a partir de sus trabajos; solo la cancelación es un dato propio.
import type { Brief, Etapa, EstadoVideo, Guion } from "../../shared/schemas.ts";
import { ETAPAS } from "../../shared/schemas.ts";
import type { Ctx, Trabajo } from "../contracts.ts";
import type { EscenaVigente } from "../scenes/tipos.ts";
import type { Tabla } from "./tabla.ts";
import { TIPO_GUION, TIPO_MONTAJE, TIPO_VOZ, type FilaVideo, type ResultadoMontaje, type VistaVideo } from "./tipos.ts";

const PESO: Record<Etapa, number> = { guion: 0.1, voz: 0.1, imagenes: 0.3, clips: 0.35, montaje: 0.15 };

export interface Actuales { porEtapa: Record<Etapa, Trabajo[]>; escenas: EscenaVigente[]; montaje?: Trabajo<unknown, ResultadoMontaje> }

/** Los trabajos que cuentan: al rehacer una escena, sus versiones anteriores dejan de importar. */
export function actuales(ctx: Ctx, id: string): Actuales {
  const grupo = ctx.queue.group(id);
  const de = (...tipos: string[]) => grupo.filter((t) => tipos.includes(t.type));
  const escenas = ctx.services.escenas.vigentes(id, id);
  const montaje = de(TIPO_MONTAJE).at(-1) as Trabajo<unknown, ResultadoMontaje> | undefined;
  return {
    escenas, montaje,
    porEtapa: {
      guion: de(TIPO_GUION), voz: de("voz.narracion", TIPO_VOZ),
      imagenes: escenas.map((e) => e.imagen), clips: escenas.map((e) => e.clip), montaje: montaje ? [montaje] : [],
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
    case "voz": return "Grabando la voz";
    case "imagenes": return `Creando imágenes (${hechos(ts)} de ${ts.length})`;
    case "clips": return `Animando escenas (${hechos(ts)} de ${ts.length})`;
    case "montaje": return ts[0]?.stage || "Montando el video";
  }
}

function explicar(etapa: Etapa, t: Trabajo): string {
  const n = (t.payload as { escena?: { numero: number } }).escena?.numero;
  const que = {
    guion: "No se pudo escribir el guion", voz: "No se pudo grabar la voz", imagenes: `No se pudo crear la imagen de la escena ${n}`,
    clips: `No se pudo animar la escena ${n}`, montaje: "No se pudo montar el video",
  }[etapa];
  return t.error ? `${que}: ${t.error.slice(0, 300)}` : `${que}.`;
}

function textoAnuncio(guion: Guion, b: Brief, llamado: string): string {
  return guion.copy.textoPrincipal.trim()
    || [b.dolor, `${b.marca}: ${b.queVende}`, ...b.beneficios.map((x) => `✅ ${x}`), b.oferta, llamado].filter(Boolean).join("\n");
}

export function estadoDe(v: FilaVideo, { porEtapa, montaje }: Actuales): { estado: EstadoVideo; etapa: Etapa; roto?: Trabajo } {
  const pendiente = ETAPAS.find((e) => !terminada(porEtapa[e])) ?? "montaje";
  if (v.cancelado) return { estado: "cancelado", etapa: pendiente };
  for (const etapa of ETAPAS) {
    const roto = porEtapa[etapa].find((t) => t.status === "fallido");
    if (roto) return { estado: "fallido", etapa, roto };
  }
  const guion = porEtapa.guion[0];
  if (guion?.status !== "listo") return { estado: guion?.status === "pendiente" && !guion.attempts ? "en_cola" : "dirigiendo", etapa: "guion" };
  return { estado: montaje?.status === "listo" ? "completado" : "produciendo", etapa: pendiente };
}

export function ver(ctx: Ctx, tabla: Tabla, v: FilaVideo): VistaVideo {
  const a = actuales(ctx, v.id);
  const { estado, etapa, roto } = estadoDe(v, a);
  // Un trabajo que se repite vuelve a contar desde cero; lo que ve la persona no retrocede.
  const progreso = estado === "completado" ? 1 : Math.max(v.progreso, Math.min(0.99, Math.round(avance(a) * 1000) / 1000));
  if (progreso > v.progreso) tabla.avanzar(v.id, progreso);
  const { brief, item } = v.pedido;
  const { catalogo } = ctx.services;
  return {
    id: v.id, lote: v.lote, creado: v.creado, estado, etapa, progreso,
    ...((estado === "dirigiendo" || estado === "produciendo") && { etiqueta: etiquetaDe(etapa, a.porEtapa[etapa]) }),
    ...(roto && { error: explicar(etapa, roto) }),
    ...(v.videoKey && { videoKey: v.videoKey }),
    ...(v.guion && { guion: v.guion, textoAnuncio: textoAnuncio(v.guion, brief, catalogo.todo.destinos.find((d) => d.id === brief.destino)!.descripcion) }),
    avisos: [...v.avisos, ...a.escenas.flatMap((e) => e.imagen.result?.avisos ?? [])],
    escenas: a.escenas.map((e) => ({
      numero: e.numero, ...(e.imagen.result && { imagenKey: e.imagen.result.key }), ...(e.clip.result && { clipKey: e.clip.result.key }),
    })),
    pedido: { brief, item },
  };
}
