// Los pasos de un video: el guion encola todo lo demás y el montaje junta las piezas.
import type { Guion } from "../../shared/schemas.ts";
import type { AudioVoz, ResultadoNarracion } from "../audio/module.ts";
import type { PedidoVozEscena } from "../audio/voz.ts";
import { trabajosDeCierre, type CierreEncargado } from "../cierre/module.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx, type Trabajo } from "../contracts.ts";
import { lienzoBoceto, lienzoDe } from "../montage/lienzo.ts";
import type { EntradaMontaje, EscenaMontaje } from "../montage/montar.ts";
import { segundosDeClip } from "../scenes/pedidos.ts";
import { TIPO_CLIP } from "../scenes/servicio.ts";
import type { CargaClip, EscenaVigente, EscenaVisual, ResultadoClipEscena, ResultadoImagenEscena } from "../scenes/tipos.ts";
import { TIPO_CANCION, type ResultadoCancion } from "../music/module.ts";
import { opcionesDeTrabajo } from "../script/pedir.ts";
import { palabras, repartirMomentos } from "../script/reparto.ts";
import { avisosDeGuion, PALABRAS_POR_SEGUNDO } from "../script/revision.ts";
import { avisosDeDuracion } from "../script/duracion.ts";
import { cierreFiel, fuentesDe } from "./cierre.ts";
import { medidaDe } from "./supuesto.ts";
import type { Tabla } from "./tabla.ts";
import {
  TIPO_APROBACION, TIPO_BOCETO, TIPO_GUION, TIPO_MONTAJE, TIPO_VOZ, type CargaBoceto, type CargaGuion, type CargaMontaje, type CargaVoz, type FilaVideo, type PedidoVideoV1, type ResultadoMontaje,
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

/** Lo que hace falta para que una persona diga ese texto en su propio clip. */
export const dicho = (texto: string) => ({ segundos: palabras(texto).length / PALABRAS_POR_SEGUNDO + 0.5, text: texto });

/** Se ve y se dice lo mismo. */
const mismoContenido = (a: EscenaVisual, b: EscenaVisual) =>
  a.queSeVe === b.queSeVe && a.vozJobId === b.vozJobId && a.speech?.text === b.speech?.text;

/** Los avisos sobre esas escenas, y el de la duración, se calculan otra vez con el guion de ahora. */
export function avisosDeEscenas(ctx: Ctx, pedido: PedidoVideoV1, guion: Guion, avisos: string[], numeros: number[]): string[] {
  const { item } = pedido, { segundosPorEscena } = medidaDe(item, ctx.services.catalogo.tematica(item.tematica).tipoEscena);
  const suyo = (a: string) => a.startsWith("Duración: ") || numeros.some((n) => a.startsWith(`Escena ${n}: `) || a.startsWith(`Imagen ${n}: `));
  return [...avisos.filter((a) => !suyo(a)), ...avisosDeGuion(guion, pedido.brief, { fuentes: fuentesDe(pedido), segundosPorEscena }).filter(suyo), ...(item.segundos ? avisosDeDuracion(guion, item.segundos) : [])];
}

/**
 * Montaje de las versiones vigentes. Una escena que no se pudo repetir conserva la anterior; si lo que no salió fue
 * un cambio del guion, se vuelve a intentar, para que el video siempre diga lo que dice el guion.
 * Con las mismas piezas sigue el montaje que ya existe. Mientras el video espera aprobación, encola también su borrador animado.
 */
export function encolarMontaje(ctx: Ctx, { id: videoId, lote, pedido: { brief, motor } }: FilaVideo, guion: Guion, cierreHecho?: CierreEncargado): Trabajo {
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
  const cancion = grupo.find((t) => t.type === TIPO_CANCION)?.id;
  // La que se grabó con el guion o, si después se cambió lo que se dice al final, la de ese texto.
  const vozCierre = cancion || seDice(guion.cierre.voz)
    ? (grupo.findLast((t) => t.type === "voz.escena" && (t.payload as PedidoVozEscena).texto === guion.cierre.voz)
      ?? grupo.find((t) => t.type === TIPO_VOZ && (t.payload as CargaVoz).parte === CIERRE))?.id : undefined;
  const cierre = cierreHecho ?? ctx.services.cierres.encargar({ brief, ambito: lote, motor }, (t) => ctx.queue.enqueue({ ...t, groupId: videoId, key: `${videoId}:${t.key}` }).id);
  const montajes = grupo.filter((t) => t.type === TIPO_MONTAJE);
  const ultimo = montajes.at(-1);
  const previo = ultimo?.payload as CargaMontaje | undefined;
  if (ultimo && previo!.escenas.every((e, i) => e.clip === escenas[i]!.clip) && previo!.vozCierre === vozCierre && JSON.stringify(previo!.cierre) === JSON.stringify(cierre)) {
    ctx.queue.retry(ultimo.id);
    if (sinAprobar(grupo)) encolarBoceto(ctx, ultimo as Trabajo<CargaMontaje>, vigentes);
    return ultimo;
  }
  const montaje = ctx.queue.enqueue({
    type: TIPO_MONTAJE, groupId: videoId, key: `${TIPO_MONTAJE}:${videoId}:${montajes.length + 1}`,
    payload: { videoId, escenas, vozCierre, cancion, cierre } satisfies CargaMontaje,
    dependsOn: [...escenas.flatMap((e) => [e.clip, ...(e.voz ? [e.voz] : [])]), ...(vozCierre ? [vozCierre] : []), ...trabajosDeCierre(cierre)],
  });
  if (sinAprobar(grupo)) encolarBoceto(ctx, montaje as Trabajo<CargaMontaje>, vigentes);
  return montaje;
}

/** El video lleva borrador animado y todavía nadie lo aprobó. */
export const sinAprobar = (grupo: Trabajo[]) => grupo.some((t) => t.type === TIPO_APROBACION && t.status !== "listo");

/** Lo reemplazado antes de aprobar todavía espera su turno: no debe salir después. */
export function descartarReemplazados(ctx: Ctx, id: string) {
  const grupo = ctx.queue.group(id);
  if (!sinAprobar(grupo)) return;
  const montaje = grupo.findLast((t) => t.type === TIPO_MONTAJE), boceto = grupo.findLast((t) => t.type === TIPO_BOCETO);
  const usados = new Set([montaje?.id, boceto?.id, ...((montaje?.payload as CargaMontaje | undefined)?.escenas ?? []).map((e) => e.clip)]);
  ctx.queue.cancelGroup(id, grupo.filter((t) => [TIPO_CLIP, TIPO_MONTAJE, TIPO_BOCETO].includes(t.type) && !usados.has(t.id)).map((t) => t.id));
}

/** Uno por montaje: con las mismas piezas no se repite. */
function encolarBoceto(ctx: Ctx, { id, payload: { escenas, ...resto }, groupId }: Trabajo<CargaMontaje>, vigentes: EscenaVigente[]) {
  const piezas = escenas.map(({ numero, voz }): CargaBoceto["escenas"][number] => {
    const { imagenJobId: imagen, escena } = vigentes.find((v) => v.numero === numero)!.clip.payload;
    return { numero, imagen, ...(voz ? { voz } : { segundos: segundosDeClip(escena.segundos!) }) };
  });
  const boceto = ctx.queue.enqueue({
    type: TIPO_BOCETO, groupId, key: `${TIPO_BOCETO}:${id}`, payload: { ...resto, escenas: piezas } satisfies CargaBoceto,
    dependsOn: [...piezas.flatMap((e) => [e.imagen, ...(e.voz ? [e.voz] : [])]), ...(resto.vozCierre ? [resto.vozCierre] : []), ...trabajosDeCierre(resto.cierre)],
  });
  ctx.queue.retry(boceto.id);
}

export type EncolarPiezas = (fila: FilaVideo, guion: Guion, estiloVisual: string) => void;
export function registrarTrabajos(ctx: Ctx, tabla: Tabla): { encolarPiezas: EncolarPiezas } {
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
    const { id, pedido: { brief, item, motor, calidad } } = fila;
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
    // Dos personajes con el mismo nombre no se distinguen: vale el primero.
    const elenco = [...new Map((guion.personajes ?? []).toReversed().map((p) => [p.nombre, p])).values()].toReversed();
    const nombres = new Set(elenco.map((p) => p.nombre));
    const visual = ({ numero, queSeVe, objetivo, tipo, voz, hablante, personajes = [], inicio = 0, fin = 0 }: Guion["escenas"][number]): EscenaVisual => {
      const base = { numero, queSeVe, objetivo, nombraProducto: true, personas: personajes.filter((n) => nombres.has(n)) };
      const vozJobId = voces.get(String(numero));
      if (vozJobId) return { ...base, vozJobId };
      if (tipo === "mudo" || !seDice(voz)) return { ...base, segundos: Math.max(SEGUNDOS_MUDA, fin - inicio) };
      const { segundos, text } = dicho(voz);
      return {
        ...base, segundos,
        speech: { text, language: catalogo.pais(brief.pais).idioma, voice: item.voz, speaker: hablante },
      };
    };
    const aprobacion = fila.pedido.boceto && ctx.queue.enqueue({ type: TIPO_APROBACION, groupId: id, key: `${TIPO_APROBACION}:${id}`, payload: {}, aMano: true });
    escenas.encolar({
      groupId: id, prefijo: id, escenas: guion.escenas.map(visual), estiloVisual, aspecto: "9:16", calidad, motor,
      personas: elenco.map(({ nombre, descripcion }) => ({ label: nombre, descripcion, keys: [] })), dependsOn: cancion ? [cancion] : [], antesDeClips: aprobacion ? [aprobacion.id] : [],
      producto: { nombre: brief.marca, descripcion: [brief.queVende, brief.comoFunciona].filter(Boolean).join("\n"), fotos: brief.fotosProducto },
    });
    encolarMontaje(ctx, fila, guion);
  }

  /** Al reemplazar un video, se revisan otra vez solo las escenas cuyo guion cambió respecto al que se veía. */
  function avisosAlDia(videoId: string, usados: CargaMontaje["escenas"]): string[] {
    const { pedido, guion, avisos, videoKey } = video(videoId);
    const previo = videoKey && ctx.queue.group(videoId).find((t) => t.type === TIPO_MONTAJE && (t.result as ResultadoMontaje | null)?.key === videoKey);
    if (!previo) return avisos;
    const escenaDe = (clip: string) => (ctx.queue.get(clip)!.payload as CargaClip).escena;
    const antes = new Map((previo.payload as CargaMontaje).escenas.map((e) => [e.numero, escenaDe(e.clip)]));
    const cambiadas = usados.filter((e) => !mismoContenido(antes.get(e.numero)!, escenaDe(e.clip))).map((e) => e.numero);
    return avisosDeEscenas(ctx, pedido, guion!, avisos, cambiadas);
  }

  ctx.queue.register(TIPO_GUION, async ({ videoId }: CargaGuion, trabajo) => {
    const v = video(videoId);
    const { brief, item, motor } = v.pedido;
    const tematica = ctx.services.catalogo.tematica(item.tematica);
    const ajeno = item.referencia ? await ctx.services.referencias.paraGuion(item.referencia, brief,
      [...Object.values(item.angulos[0] ?? {}), item.indicaciones, item.guionPropio]) : undefined;
    const opts = { ...opcionesDeTrabajo(trabajo), motor };
    const comun = { tematica: item.tematica, ...medidaDe(item, tematica.tipoEscena) };
    // Antes de gastar en el guion: otro video pudo descubrir que el motor no canta.
    if (tematica.tipoEscena === "cancion") ctx.services.canciones.comprobar(motor);
    // Si el servidor se cerró con el guion ya guardado, no se pide otro.
    const escrito = v.guion ? { guion: v.guion, avisos: v.avisos }
      : item.guionPropio.trim()
        ? await ctx.services.guion.guionPropio({
          ...comun, texto: item.guionPropio, brief: { ...brief, indicaciones: indicacionesPropio(v.pedido) }, referencia: ajeno?.referencia,
        }, opts)
        : await ctx.services.guion.escribirGuion({
          ...comun, duracion: item.segundos, brief, angulo: item.angulos[0], indicaciones: indicaciones(v.pedido) || undefined, ...ajeno,
        }, opts);
    trabajo.signal.throwIfAborted();
    const guion = { ...escrito.guion, cierre: cierreFiel(ctx, v.pedido, escrito.guion.cierre) };
    // La tarjeta pudo cambiar: sus avisos se calculan sobre lo que de verdad se verá.
    const esCierre = (a: string) => a.startsWith("Cierre: ");
    const avisos = [...escrito.avisos.filter((a) => !esCierre(a)), ...avisosDeGuion(guion, brief, { fuentes: fuentesDe(v.pedido) }).filter(esCierre)];
    const estilo = tematica.estiloVisual || ajeno?.referencia.estiloVisual || "Video publicitario realista, luz natural";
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

  /** `cuadro` es la imagen de la última escena. */
  async function entradaDe(p: Omit<CargaMontaje, "escenas">, escenas: { numero: number; voz?: string; pieza: Pick<EscenaMontaje, "clipKey" | "zonas" | "fija" | "seconds"> }[], cuadro: string): Promise<EntradaMontaje> {
    const { pedido, guion } = video(p.videoId);
    const { brief } = pedido;
    const cancion = p.cancion ? resultado<ResultadoCancion>(p.cancion, "la canción") : undefined;
    const pista = cancion ? undefined : ctx.services.audio.listarMusica().find((m) => m.origen === "carpeta");
    const musicaKey = await ctx.services.audio.musicaDeFondo(pista?.id);
    const { titular, oferta, detalle, llamado } = cierreFiel(ctx, pedido, guion!.cierre);
    const cierre = p.vozCierre ? resultado<AudioVoz>(p.vozCierre, "la voz del cierre") : undefined;
    const foto = brief.fotosProducto[0];
    return {
      escenas: escenas.map((e) => {
        const { voz, tipo } = guion!.escenas.find((x) => x.numero === e.numero)!;
        const audio = e.voz ? resultado<AudioVoz>(e.voz, `la voz de la escena ${e.numero}`) : undefined;
        // Con canción, el texto es lo que suena en ese tramo: puede no coincidir justo con el verso de la escena.
        if (cancion) return { ...e.pieza, texto: audio!.words.map((w) => w.text).join(" "), words: audio!.words, seconds: audio!.seconds };
        return { ...e.pieza, texto: voz, ...(audio ? { vozKey: audio.key, words: audio.words } : { usarAudioClip: tipo !== "mudo" }) };
      }),
      tarjeta: {
        titular, oferta, detalle, llamado, marca: brief.marca, destino: brief.destino,
        ...(foto ? { fotoKey: foto } : { fondoKey: cuadro }),
        ...ctx.services.cierres.tarjeta(p.cierre, cuadro),
        ...(cierre && (cancion ? { seconds: cierre.seconds } : { vozKey: cierre.key })),
      },
      musicaKey: musicaKey ?? undefined, cancion: cancion && { key: cancion.key, seconds: cancion.seconds, fundido: cancion.fundido }, estilo: pedido.item.estilo,
    };
  }

  ctx.queue.register(TIPO_BOCETO, async (p: CargaBoceto, { signal, progress }: ContextoTrabajo): Promise<ResultadoMontaje> => {
    const imagenes = p.escenas.map((e) => resultado<ResultadoImagenEscena>(e.imagen, `la imagen de la escena ${e.numero}`));
    const entrada = await entradaDe(p, p.escenas.map(({ numero, voz, segundos }, i) => {
      const { key: clipKey, zonas } = imagenes[i]!;
      return { numero, voz, pieza: { clipKey, zonas, fija: true, seconds: segundos } };
    }), imagenes.at(-1)!.key);
    return ctx.services.montaje.montar({ ...entrada, salida: lienzoBoceto(ctx) }, { signal, onProgress: progress });
  }, { concurrency: 2 });

  ctx.queue.register(TIPO_MONTAJE, async (p: CargaMontaje, { job, signal, progress }: ContextoTrabajo): Promise<ResultadoMontaje | null> => {
    const { pedido } = video(p.videoId);
    const posteriores = () => {
      const montajes = ctx.queue.group(p.videoId).filter((t) => t.type === TIPO_MONTAJE);
      return montajes.slice(montajes.findIndex((t) => t.id === job.id) + 1);
    };
    // Se rehízo una escena antes de llegar aquí: este video ya no hace falta.
    if (posteriores().length) return null;

    const clips = p.escenas.map((e) => resultado<ResultadoClipEscena>(e.clip, `el clip de la escena ${e.numero}`));
    const entrada = await entradaDe(p, p.escenas.map(({ numero, voz }, i) => {
      const { key: clipKey, zonas } = clips[i]!;
      return { numero, voz, pieza: { clipKey, zonas } };
    }), clips.at(-1)!.keyImagen);
    const r = await ctx.services.montaje.montar({ ...entrada, salida: lienzoDe(ctx, pedido.calidad) }, { signal, onProgress: progress });
    signal.throwIfAborted();
    if (!posteriores().some((t) => t.status === "listo")) tabla.guardarVideo(p.videoId, r.key, avisosAlDia(p.videoId, p.escenas));
    return r;
  }, { concurrency: 2 });

  return { encolarPiezas };
}
