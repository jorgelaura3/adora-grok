// Los pasos de un video: el guion encola todo lo demás y el montaje junta las piezas.
import type { Guion } from "../../shared/schemas.ts";
import type { AudioVoz, ResultadoNarracion } from "../audio/module.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx, type Trabajo } from "../contracts.ts";
import type { Lienzo } from "../montage/ffmpeg.ts";
import { TIPO_CLIP } from "../scenes/servicio.ts";
import type { CargaClip, EscenaVisual, ResultadoClipEscena } from "../scenes/tipos.ts";
import { opcionesDeTrabajo } from "../script/pedir.ts";
import { palabras } from "../script/reparto.ts";
import { avisosDeGuion, PALABRAS_POR_SEGUNDO } from "../script/revision.ts";
import { cierreFiel, fuentesDe } from "./cierre.ts";
import type { Tabla } from "./tabla.ts";
import {
  TIPO_GUION, TIPO_MONTAJE, TIPO_VOZ, type CargaGuion, type CargaMontaje, type CargaVoz, type FilaVideo, type PedidoVideoV1, type ResultadoMontaje,
} from "./tipos.ts";

const CIERRE = "cierre";
const SEGUNDOS_MUDA = 3;

/** Copias iguales: cada una se escribe sin ver las otras, así que se les reparte cómo empezar. En letras: una cifra aquí autorizaría a usarla en el guion. */
const TOMAS: [orden: string, arranque: string][] = [
  ["primera", "una pregunta directa al comprador"],
  ["segunda", "una escena cotidiana que sale mal"],
  ["tercera", "una afirmación que contradice lo que la gente cree"],
  ["cuarta", "un detalle muy cercano que despierta curiosidad"],
  ["quinta", "alguien que duda y pone una objeción"],
  ["sexta", "el resultado ya logrado, para luego contar cómo se llegó"],
  ["séptima", "una comparación entre lo de siempre y lo nuevo"],
  ["octava", "una confesión en primera persona"],
  ["novena", "un momento de apuro que se resuelve"],
  ["décima", "una situación con humor"],
];

/** Cuando el texto es del vendedor, las copias solo pueden distinguirse por lo que se ve. */
const MIRADAS = [
  "planos cercanos con luz cálida de mañana", "planos abiertos al aire libre con luz de día", "vista desde arriba sobre una mesa ordenada",
  "luz de atardecer y sombras largas", "interior acogedor de noche con luz de lámparas", "fondo liso de color vivo y encuadre centrado",
  "cámara a la altura de las manos, siguiendo la acción", "espacio amplio y minimalista con mucha luz", "ambiente urbano con movimiento al fondo",
  "contraluz suave y reflejos",
];

function version(toma: number) {
  const tanda = Math.floor(toma / TOMAS.length);
  return `${TOMAS[toma % TOMAS.length]![0]} versión${tanda ? ` de la ${TOMAS[tanda % TOMAS.length]![0]} repetición` : ""}`;
}
/** Vacío si no es una copia con guion propio. Va también en cada imagen, por si las descripciones salen iguales. */
const miradaPropia = ({ item, toma, tomas }: PedidoVideoV1) =>
  (tomas > 1 && item.guionPropio.trim() ? `Dirección visual de la ${version(toma)}: ${MIRADAS[toma % MIRADAS.length]}.` : "");

function indicacionesPropio(p: PedidoVideoV1): string {
  const mirada = miradaPropia(p);
  return [p.brief.indicaciones, p.item.indicaciones.trim(), mirada && `${mirada} Este texto se graba en varias versiones: usa lugares, encuadres y acciones propios de esta.`]
    .filter(Boolean).join("\n");
}

function indicaciones({ item, toma, tomas }: PedidoVideoV1): string {
  const [, arranque] = TOMAS[toma % TOMAS.length]!;
  const copia = tomas > 1
    ? `Es la ${version(toma)} de una serie sobre el mismo producto${item.angulos.length ? " y el mismo ángulo" : ""}, y debe distinguirse de las demás. Empieza con ${arranque} y usa situaciones, frases y planos propios de esta versión.` : "";
  return [item.indicaciones.trim(), copia].filter(Boolean).join("\n");
}

export const seDice = (t: string) => palabras(t).length > 0;

/** `VIDEO_SALIDA=180x320` achica el resultado para pruebas. */
function lienzo(ctx: Ctx): Lienzo | undefined {
  const m = /^(\d+)x(\d+)$/.exec(ctx.config.env.VIDEO_SALIDA ?? "");
  return m ? { ancho: Number(m[1]), alto: Number(m[2]) } : undefined;
}

/** Lo que hace falta para que una persona diga ese texto en su propio clip. */
export const dicho = (texto: string) => ({ segundos: palabras(texto).length / PALABRAS_POR_SEGUNDO + 0.5, text: texto });

/** Se ve y se dice lo mismo. */
const mismoContenido = (a: EscenaVisual, b: EscenaVisual) =>
  a.queSeVe === b.queSeVe && a.vozJobId === b.vozJobId && a.speech?.text === b.speech?.text;

/**
 * Montaje de las versiones vigentes. Una escena que no se pudo repetir conserva la anterior; si lo que no salió fue
 * un cambio del guion, se vuelve a intentar, para que el video siempre diga lo que dice el guion.
 * Con las mismas piezas sigue el montaje que ya existe.
 */
export function encolarMontaje(ctx: Ctx, videoId: string, guion: Guion): Trabajo {
  const vigentes = ctx.services.escenas.vigentes(videoId, videoId);
  const grupo = ctx.queue.group(videoId);
  const clipDe = (numero: number) => {
    const { clip } = vigentes.find((v) => v.numero === numero)!;
    if (clip.status !== "fallido" && clip.status !== "cancelado") return clip;
    const anterior = grupo.findLast((t) => t.type === TIPO_CLIP && t.status === "listo" && (t.payload as CargaClip).escena.numero === numero) as typeof clip | undefined;
    return anterior && mismoContenido(anterior.payload.escena, clip.payload.escena) ? anterior : clip;
  };
  const escenas = guion.escenas.map(({ numero }) => {
    const clip = clipDe(numero);
    return { numero, clip: clip.id, voz: clip.payload.escena.vozJobId };
  });
  const vozCierre = grupo.find((t) => t.type === TIPO_VOZ && (t.payload as CargaVoz).parte === CIERRE)?.id;
  const montajes = grupo.filter((t) => t.type === TIPO_MONTAJE);
  const ultimo = montajes.at(-1);
  if (ultimo && (ultimo.payload as CargaMontaje).escenas.every((e, i) => e.clip === escenas[i]!.clip)) {
    ctx.queue.retry(ultimo.id);
    return ultimo;
  }
  return ctx.queue.enqueue({
    type: TIPO_MONTAJE, groupId: videoId, key: `${TIPO_MONTAJE}:${videoId}:${montajes.length + 1}`,
    payload: { videoId, escenas, vozCierre } satisfies CargaMontaje,
    dependsOn: [...escenas.flatMap((e) => [e.clip, ...(e.voz ? [e.voz] : [])]), ...(vozCierre ? [vozCierre] : [])],
  });
}

export function registrarTrabajos(ctx: Ctx, tabla: Tabla) {
  const video = (id: string): FilaVideo => {
    const v = tabla.get(id);
    if (!v) throw new ErrorDefinitivo("El video ya no existe");
    return v;
  };
  function resultado<T>(id: string, que: string): T {
    const r = ctx.queue.get(id)?.result;
    if (!r) throw new ErrorDefinitivo(`Falta ${que}`);
    return r as T;
  }
  async function leerReferencia(key: string | undefined): Promise<Record<string, unknown> | undefined> {
    return key ? JSON.parse(new TextDecoder().decode(await ctx.storage.get(key))) : undefined;
  }

  /** Todas las piezas a la vez: la voz y las imágenes no se esperan entre sí. */
  function encolarPiezas({ id, pedido: { brief, item, motor } }: FilaVideo, guion: Guion, estiloVisual: string) {
    const { audio, catalogo, escenas } = ctx.services;
    // En los diálogos habla el propio clip; el narrador pone lo demás.
    const partes = [
      ...guion.escenas.filter((e) => e.tipo === "narrador" && seDice(e.voz)).map((e) => ({ id: String(e.numero), texto: e.voz })),
      ...(seDice(guion.cierre.voz) ? [{ id: CIERRE, texto: guion.cierre.voz }] : []),
    ];
    const voces = new Map<string, string>();
    if (partes.length) {
      const narracionId = audio.encolarNarracion({ groupId: id, clave: "v1", partes, voz: item.voz, pais: brief.pais, motor });
      for (const { id: parte } of partes)
        voces.set(parte, ctx.queue.enqueue({
          type: TIPO_VOZ, groupId: id, key: `${TIPO_VOZ}:${id}:${parte}`, dependsOn: [narracionId], payload: { narracionId, parte } satisfies CargaVoz,
        }).id);
    }
    const visual = ({ numero, queSeVe, objetivo, tipo, voz, hablante, inicio = 0, fin = 0 }: Guion["escenas"][number]): EscenaVisual => {
      const base = { numero, queSeVe, objetivo };
      const vozJobId = voces.get(String(numero));
      if (vozJobId) return { ...base, vozJobId };
      if (tipo === "mudo" || !seDice(voz)) return { ...base, segundos: Math.max(SEGUNDOS_MUDA, fin - inicio) };
      const { segundos, text } = dicho(voz);
      return {
        ...base, segundos,
        speech: { text, language: catalogo.pais(brief.pais).idioma, voice: item.voz, speaker: hablante },
      };
    };
    escenas.encolar({
      groupId: id, prefijo: id, escenas: guion.escenas.map(visual), estiloVisual, aspecto: "9:16", motor,
      producto: { nombre: brief.marca, descripcion: [brief.queVende, brief.comoFunciona].filter(Boolean).join("\n"), fotos: brief.fotosProducto },
    });
    encolarMontaje(ctx, id, guion);
  }

  /** Al reemplazar un video, se revisan otra vez solo las escenas cuyo guion cambió respecto al que se veía. */
  function avisosAlDia(videoId: string, usados: CargaMontaje["escenas"]): string[] {
    const { pedido, guion, avisos, videoKey } = video(videoId);
    const previo = videoKey && ctx.queue.group(videoId).find((t) => t.type === TIPO_MONTAJE && (t.result as ResultadoMontaje | null)?.key === videoKey);
    if (!previo) return avisos;
    const escenaDe = (clip: string) => (ctx.queue.get(clip)!.payload as CargaClip).escena;
    const antes = new Map((previo.payload as CargaMontaje).escenas.map((e) => [e.numero, escenaDe(e.clip)]));
    const cambiadas = usados.filter((e) => !mismoContenido(antes.get(e.numero)!, escenaDe(e.clip))).map((e) => e.numero);
    const suyo = (a: string) => cambiadas.some((n) => a.startsWith(`Escena ${n}: `) || a.startsWith(`Imagen ${n}: `));
    return [...avisos.filter((a) => !suyo(a)), ...avisosDeGuion(guion!, pedido.brief, { fuentes: fuentesDe(pedido) }).filter(suyo)];
  }

  ctx.queue.register(TIPO_GUION, async ({ videoId }: CargaGuion, trabajo) => {
    const v = video(videoId);
    const { brief, item, motor } = v.pedido;
    const tematica = ctx.services.catalogo.tematica(item.tematica);
    const referencia = await leerReferencia(item.referencia);
    const opts = { ...opcionesDeTrabajo(trabajo), motor };
    const comun = { tematica: item.tematica, clips: item.clips };
    // Si el servidor se cerró con el guion ya guardado, no se pide otro.
    const escrito = v.guion ? { guion: v.guion, avisos: v.avisos }
      : item.guionPropio.trim()
        ? await ctx.services.guion.guionPropio({
          ...comun, texto: item.guionPropio, brief: { ...brief, indicaciones: indicacionesPropio(v.pedido) },
        }, opts)
        : await ctx.services.guion.escribirGuion({
          ...comun, brief, angulo: item.angulos[0], indicaciones: indicaciones(v.pedido) || undefined, referencia,
        }, opts);
    trabajo.signal.throwIfAborted();
    const guion = { ...escrito.guion, cierre: cierreFiel(ctx, v.pedido, escrito.guion.cierre) };
    // La tarjeta pudo cambiar: sus avisos se calculan sobre lo que de verdad se verá.
    const esCierre = (a: string) => a.startsWith("Cierre: ");
    const avisos = [...escrito.avisos.filter((a) => !esCierre(a)), ...avisosDeGuion(guion, brief, { fuentes: fuentesDe(v.pedido) }).filter(esCierre)];
    const propio = referencia?.estiloVisual;
    const estilo = tematica.estiloVisual || (typeof propio === "string" ? propio : "Video publicitario realista, luz natural");
    tabla.atomico(() => {
      tabla.guardarGuion(videoId, guion, avisos);
      encolarPiezas(v, guion, [estilo, miradaPropia(v.pedido)].filter(Boolean).join(". "));
    });
  }, { concurrency: 6 });

  ctx.queue.register(TIPO_VOZ, async ({ narracionId, parte }: CargaVoz): Promise<AudioVoz> => {
    const voz = resultado<ResultadoNarracion>(narracionId, "la narración").partes.find((p) => p.id === parte);
    if (!voz) throw new ErrorDefinitivo(`La narración no trae la parte «${parte}»`);
    return { key: voz.key, seconds: voz.seconds, words: voz.words };
  }, { concurrency: 8 });

  ctx.queue.register(TIPO_MONTAJE, async (p: CargaMontaje, { job, signal, progress }: ContextoTrabajo): Promise<ResultadoMontaje | null> => {
    const { pedido, guion } = video(p.videoId);
    const { brief } = pedido;
    const posteriores = () => {
      const montajes = ctx.queue.group(p.videoId).filter((t) => t.type === TIPO_MONTAJE);
      return montajes.slice(montajes.findIndex((t) => t.id === job.id) + 1);
    };
    // Se rehízo una escena antes de llegar aquí: este video ya no hace falta.
    if (posteriores().length) return null;

    const pista = ctx.services.audio.listarMusica().find((m) => m.origen === "carpeta");
    const musicaKey = await ctx.services.audio.musicaDeFondo(pista?.id);
    const clips = p.escenas.map((e) => resultado<ResultadoClipEscena>(e.clip, `el clip de la escena ${e.numero}`));
    const { titular, oferta, detalle, llamado } = cierreFiel(ctx, pedido, guion!.cierre);
    const foto = brief.fotosProducto[0];
    const r = await ctx.services.montaje.montar({
      escenas: p.escenas.map((e, i) => {
        const { voz, tipo } = guion!.escenas.find((x) => x.numero === e.numero)!;
        const audio = e.voz ? resultado<AudioVoz>(e.voz, `la voz de la escena ${e.numero}`) : undefined;
        return {
          clipKey: clips[i]!.key, texto: voz,
          ...(audio ? { vozKey: audio.key, words: audio.words } : { usarAudioClip: tipo !== "mudo" }),
        };
      }),
      tarjeta: {
        titular, oferta, detalle, llamado, marca: brief.marca, destino: brief.destino,
        ...(foto ? { fotoKey: foto } : { fondoKey: clips.at(-1)!.keyImagen }),
        vozKey: p.vozCierre && resultado<AudioVoz>(p.vozCierre, "la voz del cierre").key,
      },
      musicaKey: musicaKey ?? undefined, salida: lienzo(ctx),
    }, { signal, onProgress: progress });
    signal.throwIfAborted();
    if (!posteriores().some((t) => t.status === "listo")) tabla.guardarVideo(p.videoId, r.key, avisosAlDia(p.videoId, p.escenas));
    return r;
  }, { concurrency: 2 });
}
