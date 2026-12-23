// Los pasos de un video: el guion encola todo lo demás y el montaje junta las piezas.
import type { Guion } from "../../shared/schemas.ts";
import type { AudioVoz, ResultadoNarracion } from "../audio/module.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx, type Trabajo } from "../contracts.ts";
import type { Lienzo } from "../montage/ffmpeg.ts";
import { TIPO_CLIP } from "../scenes/servicio.ts";
import type { CargaClip, EscenaVisual, ResultadoClipEscena } from "../scenes/tipos.ts";
import { TIPO_CANCION, type ResultadoCancion } from "../music/module.ts";
import { opcionesDeTrabajo } from "../script/pedir.ts";
import { palabras, repartirMomentos } from "../script/reparto.ts";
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

const seDice = (t: string) => palabras(t).length > 0;

/** `VIDEO_SALIDA=180x320` achica el resultado para pruebas. */
function lienzo(ctx: Ctx): Lienzo | undefined {
  const m = /^(\d+)x(\d+)$/.exec(ctx.config.env.VIDEO_SALIDA ?? "");
  return m ? { ancho: Number(m[1]), alto: Number(m[2]) } : undefined;
}

/** Montaje de las versiones vigentes; una escena cuyo último cambio no salió conserva la anterior. Con las mismas piezas sigue el que ya existe. */
export function encolarMontaje(ctx: Ctx, videoId: string, guion: Guion): Trabajo {
  const vigentes = ctx.services.escenas.vigentes(videoId, videoId);
  const grupo = ctx.queue.group(videoId);
  const clipDe = (numero: number) => {
    const { clip } = vigentes.find((v) => v.numero === numero)!;
    if (clip.status !== "fallido" && clip.status !== "cancelado") return clip.id;
    return (grupo.findLast((t) => t.type === TIPO_CLIP && t.status === "listo" && (t.payload as CargaClip).escena.numero === numero) ?? clip).id;
  };
  const vozDe = new Map(grupo.filter((t) => t.type === TIPO_VOZ).map((t) => [(t.payload as CargaVoz).parte, t.id]));
  const escenas = guion.escenas.map(({ numero }) => ({
    numero, clip: clipDe(numero), voz: vozDe.get(String(numero)),
  }));
  const vozCierre = vozDe.get(CIERRE);
  const cancion = grupo.find((t) => t.type === TIPO_CANCION)?.id;
  const montajes = grupo.filter((t) => t.type === TIPO_MONTAJE);
  const ultimo = montajes.at(-1);
  if (ultimo && (ultimo.payload as CargaMontaje).escenas.every((e, i) => e.clip === escenas[i]!.clip)) {
    ctx.queue.retry(ultimo.id);
    return ultimo;
  }
  return ctx.queue.enqueue({
    type: TIPO_MONTAJE, groupId: videoId, key: `${TIPO_MONTAJE}:${videoId}:${montajes.length + 1}`,
    payload: { videoId, escenas, vozCierre, cancion } satisfies CargaMontaje,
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

  /** Una canción para todo el video, repartida en un tramo por escena más el cierre. */
  function encolarCancion({ id, pedido: { brief, item, motor } }: FilaVideo, guion: Guion) {
    // En un guion propio el texto manda y no se sabe qué parte es el coro.
    const momentos = item.guionPropio.trim() ? [] : repartirMomentos(ctx.services.catalogo.tematica(item.tematica).estructura, guion.escenas.length);
    return ctx.services.canciones.encolar({
      groupId: id, clave: "v1", tematica: item.tematica, voz: item.voz, pais: brief.pais, motor,
      indicaciones: [item.indicaciones, brief.indicaciones].filter(Boolean).join("\n"),
      secciones: [
        ...guion.escenas.map((e, i) => ({ id: String(e.numero), texto: seDice(e.voz) ? e.voz : "", coro: /\bcoro\b/i.test(momentos[i]?.instruccion ?? "") })),
        { id: CIERRE, texto: seDice(guion.cierre.voz) ? guion.cierre.voz : "" },
      ],
    });
  }

  /** Todas las piezas a la vez: la voz y las imágenes no se esperan entre sí. Una canción sí va primero: si no sale, no se gasta en lo demás. */
  function encolarPiezas(fila: FilaVideo, guion: Guion, estiloVisual: string) {
    const { id, pedido: { brief, item, motor } } = fila;
    const { audio, catalogo, escenas } = ctx.services;
    // En los diálogos habla el propio clip; el narrador pone lo demás.
    const partes = [
      ...guion.escenas.filter((e) => e.tipo === "narrador" && seDice(e.voz)).map((e) => ({ id: String(e.numero), texto: e.voz })),
      ...(seDice(guion.cierre.voz) ? [{ id: CIERRE, texto: guion.cierre.voz }] : []),
    ];
    const voces = new Map<string, string>();
    const repartir = (narracionId: string, ids: string[]) => {
      for (const parte of ids)
        voces.set(parte, ctx.queue.enqueue({
          type: TIPO_VOZ, groupId: id, key: `${TIPO_VOZ}:${id}:${parte}`, dependsOn: [narracionId], payload: { narracionId, parte } satisfies CargaVoz,
        }).id);
    };
    const cancion = catalogo.tematica(item.tematica).tipoEscena === "cancion" ? encolarCancion(fila, guion) : undefined;
    if (cancion) repartir(cancion, [...guion.escenas.map((e) => String(e.numero)), CIERRE]);
    else if (partes.length)
      repartir(audio.encolarNarracion({ groupId: id, clave: "v1", partes, voz: item.voz, pais: brief.pais, motor }), partes.map((p) => p.id));
    const visual = ({ numero, queSeVe, objetivo, tipo, voz, hablante, inicio = 0, fin = 0 }: Guion["escenas"][number]): EscenaVisual => {
      const base = { numero, queSeVe, objetivo };
      const vozJobId = voces.get(String(numero));
      if (vozJobId) return { ...base, vozJobId };
      if (tipo === "mudo" || !seDice(voz)) return { ...base, segundos: Math.max(SEGUNDOS_MUDA, fin - inicio) };
      return {
        ...base, segundos: palabras(voz).length / PALABRAS_POR_SEGUNDO + 0.5,
        speech: { text: voz, language: catalogo.pais(brief.pais).idioma, voice: item.voz, speaker: hablante },
      };
    };
    escenas.encolar({
      groupId: id, prefijo: id, escenas: guion.escenas.map(visual), estiloVisual, aspecto: "9:16", motor, dependsOn: cancion ? [cancion] : [],
      producto: { nombre: brief.marca, descripcion: [brief.queVende, brief.comoFunciona].filter(Boolean).join("\n"), fotos: brief.fotosProducto },
    });
    encolarMontaje(ctx, id, guion);
  }

  ctx.queue.register(TIPO_GUION, async ({ videoId }: CargaGuion, trabajo) => {
    const v = video(videoId);
    const { brief, item, motor } = v.pedido;
    const tematica = ctx.services.catalogo.tematica(item.tematica);
    const referencia = await leerReferencia(item.referencia);
    const opts = { ...opcionesDeTrabajo(trabajo), motor };
    const comun = { tematica: item.tematica, clips: item.clips };
    // Antes de gastar en el guion: otro video pudo descubrir que el motor no canta.
    if (tematica.tipoEscena === "cancion") ctx.services.canciones.comprobar(motor);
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
    const voz = resultado<Pick<ResultadoNarracion, "partes">>(narracionId, "la narración").partes.find((p) => p.id === parte);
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

    const cancion = p.cancion ? resultado<ResultadoCancion>(p.cancion, "la canción") : undefined;
    const pista = cancion ? undefined : ctx.services.audio.listarMusica().find((m) => m.origen === "carpeta");
    const musicaKey = await ctx.services.audio.musicaDeFondo(pista?.id);
    const clips = p.escenas.map((e) => resultado<ResultadoClipEscena>(e.clip, `el clip de la escena ${e.numero}`));
    const { titular, oferta, detalle, llamado } = cierreFiel(ctx, pedido, guion!.cierre);
    const cierre = p.vozCierre ? resultado<AudioVoz>(p.vozCierre, "la voz del cierre") : undefined;
    const foto = brief.fotosProducto[0];
    const r = await ctx.services.montaje.montar({
      escenas: p.escenas.map((e, i) => {
        const { voz, tipo } = guion!.escenas.find((x) => x.numero === e.numero)!;
        const audio = e.voz ? resultado<AudioVoz>(e.voz, `la voz de la escena ${e.numero}`) : undefined;
        // Con canción, el texto es lo que suena en ese tramo: puede no coincidir justo con el verso de la escena.
        if (cancion) return { clipKey: clips[i]!.key, texto: audio!.words.map((w) => w.text).join(" "), words: audio!.words, seconds: audio!.seconds };
        return {
          clipKey: clips[i]!.key, texto: voz,
          ...(audio ? { vozKey: audio.key, words: audio.words } : { usarAudioClip: tipo !== "mudo" }),
        };
      }),
      tarjeta: {
        titular, oferta, detalle, llamado, marca: brief.marca, destino: brief.destino,
        ...(foto ? { fotoKey: foto } : { fondoKey: clips.at(-1)!.keyImagen }),
        ...(cierre && (cancion ? { seconds: cierre.seconds } : { vozKey: cierre.key })),
      },
      musicaKey: musicaKey ?? undefined, cancion: cancion && { key: cancion.key, seconds: cancion.seconds, fundido: cancion.fundido }, salida: lienzo(ctx),
    }, { signal, onProgress: progress });
    signal.throwIfAborted();
    if (!posteriores().some((t) => t.status === "listo")) tabla.guardarVideo(p.videoId, r.key);
    return r;
  }, { concurrency: 2 });
}
