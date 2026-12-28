// Lo que comparten los formatos de esta carpeta: narración, montaje con su cierre, y rehacer una escena.
import { createHash, randomUUID } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import type { Brief, Guion } from "../../../shared/schemas.ts";
import { trabajosDeCierre, type CierreEncargado } from "../../cierre/module.ts";
import type { AudioVoz } from "../../audio/module.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx } from "../../contracts.ts";
import type { Lienzo } from "../../montage/ffmpeg.ts";
import type { EntradaMontaje, EscenaMontaje, TarjetaMontaje } from "../../montage/montar.ts";
import { ESTILOS } from "../../montage/styles/index.ts";
import { segundosDeClip } from "../../scenes/pedidos.ts";
import { TIPO_CLIP } from "../../scenes/servicio.ts";
import type { CargaClip, EscenaVisual, PedidoEscenas, ResultadoImagenEscena } from "../../scenes/tipos.ts";
import { palabras } from "../../script/reparto.ts";
import { cierreFiel } from "../../v1/cierre.ts";
import type { PedidoVideoV1 } from "../../v1/tipos.ts";
import type { Proyecto } from "../projects/tipos.ts";
import type { Estimacion, PedidoProduccion, PlanProduccion, VideoTerminado } from "../production/tipos.ts";
import { revisaClips } from "../../review/clip.ts";
import { personasDe } from "../production/avatar.ts";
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

export const resumir = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);

/** Por parte (el número de una escena o CIERRE), el trabajo cuyo resultado es su voz (`AudioVoz`). */
export type Voces = NonNullable<PlanProduccion["voces"]>;

const partesDe = ({ cierre }: Guion, escenas: EscenaGuion[]) => [
  ...escenas.filter((e) => seDice(e.voz)).map((e) => ({ id: String(e.numero), texto: e.voz })),
  ...(seDice(cierre.voz) ? [{ id: CIERRE, texto: cierre.voz }] : []),
];

/** Un trabajo cancelado puede esperar a la revisión de un archivo que ya se cambió: retomarlo fallaría siempre. */
const vale = (ctx: Ctx, id?: string) => !!id && ctx.queue.get(id)?.status !== "cancelado";

/** Un solo pedido de voz para las escenas indicadas y el cierre. Lo que ya estaba grabado igual no se repite. */
export function narrar(ctx: Ctx, p: PedidoProduccion, escenas: EscenaGuion[], { dependsOn, ...quienHabla }: {
  voz: string; /** Descripción de quien habla. */ quien?: string; dependsOn: string[];
}): Voces {
  const locucion = { ...quienHabla, pais: p.proyecto.datos.brief.pais, motor: p.proyecto.motor }, voces: Voces = {};
  const nuevas = partesDe(p.guion, escenas).filter(({ id, texto }) => {
    const huella = resumir([texto, locucion]), previa = p.anterior?.voces?.[id];
    voces[id] = { huella, jobId: previa?.huella === huella && vale(ctx, previa.jobId) ? previa.jobId : "" };
    return !voces[id].jobId;
  });
  if (!nuevas.length) return voces;
  const narracionId = ctx.services.audio.encolarNarracion({ groupId: p.proyecto.id, clave: [p.prefijo, ...dependsOn].join(":"), partes: nuevas, dependsOn, ...locucion });
  for (const { id: parte } of nuevas)
    voces[parte]!.jobId = p.encolar({ type: TIPO_VOZ, key: `voz:${parte}:${narracionId}`, dependsOn: [narracionId], payload: { narracionId, parte } satisfies CargaVoz });
  return voces;
}

type Piezas = PlanProduccion["escenas"];
const cargaDe = (ctx: Ctx, clipId?: string) => ctx.queue.get(clipId!)?.payload as CargaClip | undefined;

/** Imagen y clip de cada escena. Solo se piden otra vez los que cambian en algo que ve el motor. */
export function filmar(ctx: Ctx, p: PedidoProduccion, { dependsOn, ...comun }: Pick<PedidoEscenas, "estiloVisual" | "producto" | "personas" | "dependsOn">, escenas: EscenaVisual[]): Piezas {
  const pedido = { ...comun, motor: p.proyecto.motor, aspecto: "9:16" as const };
  const comparar = (previas: Piezas) => escenas.map((e) => {
    const imagen = resumir([pedido, e.personas, e.queSeVe, e.objetivo]);
    const huellas = { imagen, clip: resumir([imagen, e.segundos && segundosDeClip(e.segundos), e.vozJobId, e.tono, e.speech]) };
    const igual = (que: "imagen" | "clip") => {
      const sirven = previas.filter((x) => vale(ctx, x[`${que}JobId`]) && x.imagenJobId && x.huellas?.[que] === huellas[que]);
      return sirven.find((x) => x.numero === e.numero) ?? sirven[0];
    };
    const clip = igual("clip");
    return { numero: e.numero, imagenJobId: (clip ?? igual("imagen"))?.imagenJobId, clipJobId: clip?.clipJobId, huellas };
  });
  let piezas = comparar(p.anterior?.escenas ?? []), { producto } = comun;
  // Sin fotos, las escenas copiaron el producto de una de ellas: las nuevas también deben copiarlo.
  const guia = piezas.some((x) => x.imagenJobId) && p.anterior!.escenas.map((e) => cargaDe(ctx, e.clipJobId)?.referenciaJobId).find(Boolean);
  if (guia) {
    const r = ctx.queue.get(guia)?.result as ResultadoImagenEscena | undefined;
    if (r) producto = { ...producto, fotos: [r.key] }; else piezas = comparar([]);
  }
  const nuevas = escenas.flatMap((e, i) => (piezas[i]!.clipJobId ? [] : [{ ...e, imagenJobId: piezas[i]!.imagenJobId }]));
  if (!nuevas.length) return piezas;
  const ids = ctx.services.escenas.encolar({
    ...pedido, producto, groupId: p.proyecto.id, dependsOn, escenas: nuevas, prefijo: p.anterior ? `${p.prefijo}-${randomUUID().slice(0, 8)}` : p.prefijo,
  });
  return piezas.map((x) => {
    const i = nuevas.findIndex((e) => e.numero === x.numero);
    return i < 0 ? x : { ...x, imagenJobId: ids.imagenes[i]!, clipJobId: ids.clips[i]! };
  });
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
  cierre?: CierreEncargado;
  /** Trabajos que solo aportan avisos. */
  otros: string[];
}

/** Lo que impide producir y se sabe sin leer archivos. */
export function faltanMotores(ctx: Ctx, proyecto: Proyecto, tipos: ("image" | "video" | "voice")[]): string[] {
  return tipos.flatMap((tipo) => { try { ctx.engines.resolve(tipo, proyecto.motor); return []; } catch (e) { return [(e as Error).message]; } });
}
export const hayVoz = (proyecto: Proyecto) => (proyecto.leer("guiones")?.guiones ?? []).some(({ guion }) => partesDe(guion, guion.escenas).length);

/** `filmadas`: escenas con imagen y clip del motor. `textos` no tiene casilla propia: solo se suma a los totales. */
export function estimacion(ctx: Ctx, guion: Guion, { narradas, filmadas = 0, textos = 0, motor }: { narradas: EscenaGuion[]; filmadas?: number; textos?: number; motor?: string }): Estimacion {
  const partes = partesDe(guion, narradas).length, voces = partes ? 1 : 0, revisiones = ctx.services.revisorImagen ? filmadas : 0;
  const minimo = textos + voces + filmadas * 2 + revisiones + (revisaClips(ctx, motor) ? filmadas : 0);
  // Cada corrección es otra imagen y otra revisión. Si la narración no se puede cortar, cada parte se pide además por separado.
  return { imagenes: filmadas, clips: filmadas, voces, revisiones, minimo, maximo: minimo + (partes > 1 ? partes : 0) + 2 * revisiones * (ctx.services.maxCorreccionesImagen ?? 0) };
}

/** Encola el video terminado. Con las mismas piezas y textos devuelve el que ya existe. */
export function encolarMontaje(ctx: Ctx, p: PedidoProduccion, { escenas, vozCierre, otros = [], nombre = "Video" }: {
  escenas: EscenaCarga[]; vozCierre?: string; otros?: string[]; nombre?: string;
}): { nombre: string; jobId: string } {
  const { brief, fuentes } = hechos(ctx, p);
  const { titular, oferta, detalle, llamado } = cierreFiel(ctx, { brief, item: { indicaciones: fuentes.join("\n"), guionPropio: "" } } as PedidoVideoV1, p.guion.cierre);
  const { formato, opciones: { estilo } } = p.proyecto.datos;
  const cierre = ctx.services.cierres.encargar({ brief, ambito: p.proyecto.id, motor: p.proyecto.motor }, p.encolar);
  const carga: CargaMontaje = {
    escenas, vozCierre, otros, musica: ctx.services.catalogo.formato(formato).musica,
    tarjeta: { titular, oferta, detalle, llamado, marca: brief.marca, destino: brief.destino, fotoKey: brief.fotosProducto[0] },
    ...(estilo && ESTILOS[estilo] && { estilo }), ...(cierre && { cierre }),
  };
  const jobId = p.encolar({
    type: TIPO_MONTAJE, key: `montaje:${nombre}:${resumir(carga)}`, payload: carga,
    dependsOn: [...new Set([...escenas.flatMap((e) => [e.clipId, ...(e.vozId ? [e.vozId] : [])]), ...(vozCierre ? [vozCierre] : []), ...trabajosDeCierre(cierre), ...otros])],
  });
  return { nombre, jobId };
}

export function registrarComunes(ctx: Ctx) {
  ctx.queue.register(TIPO_MONTAJE, async (c: CargaMontaje, { signal, progress }: ContextoTrabajo): Promise<VideoTerminado> => {
    const pista = c.musica ? ctx.services.audio.listarMusica().find((m) => m.origen === "carpeta") : undefined;
    const musicaKey = await ctx.services.audio.musicaDeFondo(pista?.id);
    const clips = c.escenas.map((e) => resultado<{ key: string; keyImagen?: string; avisos?: string[]; zonas?: EscenaMontaje["zonas"] }>(ctx, e.clipId, `el clip de la escena ${e.numero}`));
    const fondoKey = clips.findLast((x) => x.keyImagen)?.keyImagen;
    const entrada: EntradaMontaje = {
      escenas: c.escenas.map((e, i) => {
        const voz = e.vozId ? resultado<AudioVoz>(ctx, e.vozId, `la voz de la escena ${e.numero}`) : undefined;
        return {
          clipKey: clips[i]!.key, texto: e.texto, franja: e.franja, zonas: clips[i]!.zonas,
          ...(voz ? { vozKey: voz.key, words: voz.words } : { usarAudioClip: e.usarAudioClip, seconds: e.segundos }),
        };
      }),
      tarjeta: {
        ...c.tarjeta, ...(!c.tarjeta.fotoKey && fondoKey && { fondoKey }), ...ctx.services.cierres.tarjeta(c.cierre, fondoKey),
        vozKey: c.vozCierre && resultado<AudioVoz>(ctx, c.vozCierre, "la voz del cierre").key,
      },
      musicaKey: musicaKey ?? undefined, estilo: c.estilo, salida: lienzo(ctx),
    };
    const r = await ctx.services.montaje.montar(entrada, { signal, onProgress: progress });
    const imagenes = c.escenas.flatMap((e) => (e.imagenId ? resultado<ResultadoImagenEscena>(ctx, e.imagenId, "una imagen").avisos : []));
    const otros = [...c.otros, ...trabajosDeCierre(c.cierre)].flatMap((id) => (ctx.queue.get(id)?.result as { avisos?: string[] } | null)?.avisos ?? []);
    return { ...r, avisos: [...new Set([...otros, ...imagenes, ...clips.flatMap((x) => x.avisos ?? [])])], entrada };
  }, { concurrency: 2 });
}

/** Rehace la imagen o el clip de una escena hecha por el motor. */
export function repetirEscena(ctx: Ctx, p: PedidoProduccion, plan: PlanProduccion, { numero, que }: { numero: number; que: "imagen" | "clip" }): Piezas {
  const groupId = p.proyecto.id, escena = plan.escenas.find((e) => e.numero === numero);
  if (!escena) throw new HTTPException(404, { message: `No existe la escena ${numero}` });
  if (!escena.imagenJobId) throw new HTTPException(409, { message: `La escena ${numero} muestra tu grabación: no se genera, así que no se puede rehacer.` });
  // Cada pieza guarda con qué prefijo y número se encargó: puede venir de una producción anterior.
  const suyo = cargaDe(ctx, escena.clipJobId)!;
  const { imagen, clip } = ctx.services.escenas.repetir({ groupId, prefijo: suyo.prefijo, numero: suyo.escena.numero, que, ...(p.avatares.length && { personas: personasDe(ctx, p.proyecto, p.avatares) }) });
  const listos = ctx.queue.group(groupId).filter((t) => t.type === TIPO_CLIP && t.status === "listo");
  return plan.escenas.map((e) => {
    if (e === escena) return { ...e, imagenJobId: imagen, clipJobId: clip };
    if (!e.imagenJobId) return e;
    // Si el último cambio de otra escena no salió, vale su último clip bueno.
    const c = cargaDe(ctx, e.clipJobId)!;
    const bueno = listos.findLast((t) => { const x = t.payload as CargaClip; return x.prefijo === c.prefijo && x.escena.numero === c.escena.numero; });
    return bueno ? { ...e, imagenJobId: (bueno.payload as CargaClip).imagenJobId, clipJobId: bueno.id } : e;
  });
}
