import { randomUUID } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import { AssetKey, type Brief, type Calidad, CALIDAD_NORMAL, conCalidad, MAX_VIDEOS_POR_PEDIDO, type ItemCarrito, type PedidoV1 } from "../../shared/schemas.ts";
import { ErrorDefinitivo, type Ctx } from "../contracts.ts";
import { revisaClips } from "../review/clip.ts";
import { sinGuion, textoDe } from "../costs/prever.ts";
import { TIPO_DISENO, TIPO_FONDO } from "../cierre/module.ts";
import type { Cotizacion, Previsto } from "../costs/tipos.ts";
import { comprobarMotor, motorPorDefecto } from "../engines/registry.ts";
import { ESTILOS } from "../montage/styles/index.ts";
import type { Tabla } from "./tabla.ts";
import { TIPO_CLIP, TIPO_IMAGEN } from "../scenes/servicio.ts";
import type { CargaClip } from "../scenes/tipos.ts";
import { conTiempos } from "../script/revision.ts";
import { guionSupuesto, medidaDe, supuestoDe } from "./supuesto.ts";
import type { Tematica } from "../../shared/catalog.ts";
import { fueraDeRango, rangoDe, segundosHablados } from "../script/duracion.ts";
import { segundosDe } from "../music/pedido.ts";
import { TIPO_APROBACION, TIPO_BOCETO, TIPO_GUION, TIPO_MONTAJE, type CambioCierre, type CargaGuion, type Estimacion, type EstimacionPedido, type FilaVideo, type PedidoVideoV1, type VistaVideo } from "./tipos.ts";
import { avisosDeEscenas, descartarReemplazados, dicho, encolarMontaje, seDice, sinAprobar, type EncolarPiezas } from "./trabajos.ts";
import { TIPO_CANCION } from "../music/module.ts";
import { actuales, bocetoDe, estadoDe, ver } from "./vista.ts";

export const FILTROS = ["en_curso", "por_aprobar", "completado", "fallido", "cancelado"] as const;
export type FiltroVideos = (typeof FILTROS)[number];

export interface ServicioVideos {
  crear(pedido: PedidoV1): Promise<{ lote: string; videos: Pick<VistaVideo, "id" | "estado">[] }>;
  /** Lo que costaría ese pedido, sin crearlo. Falla por lo mismo que `crear`, salvo por la calidad: esa trae su motivo. */
  estimarPedido(pedido: PedidoV1): Promise<EstimacionPedido>;
  ver(id: string): VistaVideo;
  deLote(lote: string): VistaVideo[];
  /** Los más nuevos primero; `siguiente` se pasa como `antes` para seguir. */
  recientes(p: { antes?: number; limite: number; estado?: FiltroVideos }): { videos: VistaVideo[]; siguiente: number | null };
  /** Sin trabajo en marcha no cambia nada. */
  cancelar(id: string): VistaVideo;
  /** Continúa un video fallido o cancelado conservando lo terminado. */
  reintentar(id: string): VistaVideo;
  rehacerEscena(id: string, numero: number, que: "imagen" | "clip" | "ambos"): VistaVideo;
  /** Cambia lo que se dice o se ve en una escena y rehace solo lo que depende de eso. Repetir el mismo cambio no hace nada. */
  cambiarEscena(id: string, numero: number, cambio: { voz?: string; queSeVe?: string }): VistaVideo;
  /** Cambia la llamada a la acción de un video terminado. Rehace solo su diseño, si hace falta, su voz si cambió, y el montaje. */
  cambiarCierre(id: string, cambio: CambioCierre): VistaVideo;
  /** Da por bueno el borrador animado: solo entonces se piden los clips, en esa calidad o en la del pedido. Repetirlo no hace nada. */
  aprobar(id: string, calidad?: Calidad): VistaVideo;
  /** Lo que falta gastar para terminar un video que espera aprobación. */
  estimarAprobacion(id: string, calidad?: Calidad): Cotizacion;
  /** Falla si la imagen de ese cierre no se puede usar. */
  comprobarCierre(cambio: CambioCierre): Promise<void>;
  /** Qué haría de verdad ese cambio (una llamada a este mismo servicio), sin hacerlo. */
  estimar(id: string, cambio: (videos: ServicioVideos) => unknown): Estimacion;
  /** Lo que pediría `reintentar`, sin hacerlo. Lo ya terminado o enviado no se vuelve a contar. */
  estimarReintento(id: string): Promise<Estimacion>;
  borrar(id: string): Promise<void>;
}

const error = (status: 400 | 404 | 409, message: string) => new HTTPException(status, { message });

export function crearVideos(ctx: Ctx, tabla: Tabla, encolarPiezas: EncolarPiezas): ServicioVideos {
  const buscar = (id: string): FilaVideo => {
    const v = tabla.get(id);
    if (!v) throw error(404, "No existe ese video");
    return v;
  };
  const verId = (id: string) => ver(ctx, tabla, buscar(id));

  async function existe(key: string | undefined) {
    return AssetKey.safeParse(key).success && !!(await ctx.storage.head(key!));
  }
  /** Lo que se cantará, aproximado mientras no haya guion. */
  const segundosCantados = (item: ItemCarrito) => {
    const { escenas, cierre } = supuestoDe(item, "cancion");
    return segundosDe([...escenas, cierre].map(({ voz }, i) => ({ id: String(i), texto: voz })));
  };
  /** Antes de gastar: la duración escrita y el largo del texto propio tienen que caber en lo que sale en un video. */
  function comprobarDuracion(item: ItemCarrito, { nombre, tipoEscena, grupo }: Tematica) {
    const { min, max } = rangoDe(tipoEscena);
    if (item.guionPropio.trim()) {
      if (item.segundos) throw error(400, "Con tu propio texto la duración sale de lo que escribiste: no se puede elegir otra.");
      const s = segundosHablados(item.guionPropio, tipoEscena);
      if (s > max) throw error(400, `En «${nombre}» tu texto dura unos ${s} segundos y un video llega a ${max}. Acórtalo.`);
    }
    if (!item.segundos) return;
    if (grupo === "referencia") throw error(400, `«${nombre}» dura lo que pide el anuncio que subiste: no se puede elegir otra duración.`);
    if (fueraDeRango(item.segundos, tipoEscena)) throw error(400, `«${nombre}» puede durar entre ${min} y ${max} segundos${tipoEscena === "cancion" ? ", porque una canción más corta no se puede crear" : ""}.`);
  }
  /** Lo que se puede saber antes de gastar. */
  async function comprobar({ brief, carrito, motor }: PedidoV1) {
    const total = separar(carrito).length;
    if (total > MAX_VIDEOS_POR_PEDIDO) throw error(400, `Un pedido admite hasta ${MAX_VIDEOS_POR_PEDIDO} videos y este tiene ${total}. Divídelo en varios pedidos.`);
    const cantadas = new Set<string>();
    for (const item of carrito) {
      let tematica;
      try { tematica = ctx.services.catalogo.tematica(item.tematica); } catch (e) { throw error(400, (e as Error).message); }
      if (item.estilo !== undefined && !Object.hasOwn(ESTILOS, item.estilo)) throw error(400, `No existe el estilo «${item.estilo}».`);
      comprobarDuracion(item, tematica);
      if (tematica.tipoEscena === "cancion") {
        cantadas.add(item.tematica);
        try { ctx.services.canciones.comprobar(motor, segundosCantados(item)); } catch (e) { throw error(400, `«${tematica.nombre}» necesita una canción. ${(e as Error).message}`); }
      }
      if (tematica.grupo === "referencia" && !item.referencia) throw error(400, "Primero sube el anuncio que quieres usar de referencia.");
      if (item.referencia && !(await existe(item.referencia))) throw error(400, "No se encontró el análisis del anuncio de referencia.");
    }
    for (const foto of brief.fotosProducto) if (!(await existe(foto))) throw error(400, "No se encontró una de las fotos del producto. Súbela otra vez.");
    const problema = await ctx.services.cierres.problema(brief);
    if (problema) throw error(400, problema);
    const narrados = carrito.some((i) => !cantadas.has(i.tematica));
    try { comprobarMotor(ctx.engines, ["text", ...(narrados ? ["voice" as const] : []), "image", "video"], motor); } catch (e) { throw error(400, (e as Error).message); }
  }

  /** Lo que pediría un video de esa idea después de su guion. */
  async function piezasDe({ brief, item, motor, calidad }: Pick<PedidoVideoV1, "brief" | "item" | "motor" | "calidad">): Promise<Previsto[]> {
    const ajeno = item.referencia ? await ctx.services.referencias.paraGuion(item.referencia, brief) : undefined;
    return tabla.ensayar(() => {
      const id = randomUUID();
      tabla.crear(id, id, { brief, motor, item, toma: 0, tomas: 1, ...conCalidad(calidad) });
      const { tipoEscena } = { ...ctx.services.catalogo.tematica(item.tematica), ...(ajeno && { tipoEscena: ajeno.referencia.tipoEscena }) };
      encolarPiezas(tabla.get(id)!, ajeno ? guionSupuesto(item, tipoEscena, ajeno.segundosPorEscena) : supuestoDe(item, tipoEscena), "-");
      // El diseño del cierre es uno para todo el pedido: se cuenta aparte.
      const previstos = ctx.services.costos.prever(ctx.queue.group(id).filter((t) => t.type !== TIPO_DISENO && t.type !== TIPO_FONDO));
      return item.guionPropio.trim() ? previstos : sinGuion(previstos);
    });
  }
  const escribir = (item: ItemCarrito) => textoDe(medidaDe(item, ctx.services.catalogo.tematica(item.tematica).tipoEscena).clips);
  /** Lo que pediría entero. `calcular` falla si algo no se puede hacer o no se sabe cuánto cuesta. */
  async function presupuestar<T>({ brief, carrito, motor }: PedidoV1, calcular: (previstos: Previsto[]) => T): Promise<T> {
    const previstos: Previsto[] = ctx.services.cierres.estimar(brief, motor);
    try {
      for (const item of carrito) {
        // Las copias y los ángulos cambian lo que se dice, no cuánto se pide.
        const veces = item.angulos.length || item.cantidad;
        // Un guion con defectos se pide corregir una vez.
        for (const p of [{ motor, pedido: escribir(item), minimo: 1, maximo: 2 }, ...await piezasDe({ brief, item, motor })])
          previstos.push({ ...p, minimo: p.minimo * veces, maximo: p.maximo * veces });
      }
      return calcular(previstos);
    } catch (e) { throw e instanceof ErrorDefinitivo ? error(400, e.message) : e; }
  }

  function costoDe(previstos: Previsto[], calidad?: Calidad) {
    try { return ctx.services.costos.calcular(previstos, calidad); }
    catch (e) { throw e instanceof ErrorDefinitivo ? error(409, e.message) : e; }
  }

  /** Al final de un cambio: si algo de lo encolado no se puede pedir o no tiene precio, se deshace todo. */
  const porPedir = (id: string) => ctx.services.costos.prever(ctx.queue.group(id).filter((t) => t.status === "pendiente"));
  const exigirPrecio = (id: string) => { costoDe(porPedir(id)); };

  /** Con un video hecho o un borrador animado a la vista, y nada en marcha. `que` completa «Podrás cambiar …». */
  function exigirEditable(v: FilaVideo, que: string) {
    const a = actuales(ctx, v.id), { estado } = estadoDe(v, a);
    if (!v.guion || (!v.videoKey && !bocetoDe(a))) throw error(409, `Podrás cambiar ${que} cuando el video esté listo.`);
    if (estado === "en_cola" || estado === "dirigiendo" || estado === "produciendo") throw error(409, "Hay un cambio en marcha. Espera a que termine o cancélalo.");
  }

  /** En el orden de las etapas: lo que depende de otro paso revive con él. */
  function revivir(id: string) {
    for (const t of ctx.queue.group(id)) if (t.type === TIPO_APROBACION) ctx.queue.retry(t.id);
    for (const t of Object.values(actuales(ctx, id).porEtapa).flat()) ctx.queue.retry(t.id);
    // El borrador animado que vale es el último.
    const boceto = ctx.queue.group(id).findLast((t) => t.type === TIPO_BOCETO);
    if (boceto) ctx.queue.retry(boceto.id);
    descartarReemplazados(ctx, id);
  }

  /** Un pedido por video: los ángulos reemplazan a la cantidad. Las copias de una misma idea se numeran en todo el lote. */
  function separar(carrito: ItemCarrito[]) {
    const items = carrito.flatMap((item) => (item.angulos.length
      ? item.angulos.map((a) => ({ ...item, cantidad: 1, angulos: [a] }))
      : Array.from({ length: item.cantidad }, () => ({ ...item, cantidad: 1 }))));
    const copias = new Map<string, number>();
    const partes = items.map((item) => {
      const idea = JSON.stringify([item.tematica, item.angulos, item.guionPropio, item.referencia]);
      const toma = copias.get(idea) ?? 0;
      copias.set(idea, toma + 1);
      return { item, idea, toma };
    });
    return partes.map(({ idea, ...p }) => ({ ...p, tomas: copias.get(idea)! }));
  }

  const servicio: ServicioVideos = {
    async crear(pedido) {
      const { brief, pedidoId } = pedido;
      // Se guarda siempre: cambiar después el motor por defecto no cambia los videos ya creados.
      const motor = pedido.motor || motorPorDefecto(ctx.config.env);
      const yaCreado = () => {
        const previos = pedidoId ? tabla.delPedido(pedidoId) : [];
        return previos.length ? { lote: previos[0]!.lote, videos: previos.map((v) => ({ id: v.id, estado: ver(ctx, tabla, v).estado })) } : null;
      };
      const previo = yaCreado();
      if (previo) return previo;
      await comprobar(pedido);
      await presupuestar(pedido, (previstos) => ctx.services.costos.calcular(previstos, pedido.calidad));
      // Otro envío igual pudo crearlo mientras se comprobaba.
      const simultaneo = yaCreado();
      if (simultaneo) return simultaneo;
      const lote = randomUUID();
      return tabla.atomico(() => {
        if (pedidoId) tabla.anotarPedido(pedidoId, lote);
        const videos = separar(pedido.carrito).map((parte) => {
          const id = randomUUID();
          tabla.crear(id, lote, { brief, motor, ...parte, ...conCalidad(pedido.calidad), ...(pedido.boceto && { boceto: true }) });
          ctx.services.recursos.anotar(id, "video", brief.marca);
          ctx.queue.enqueue({ type: TIPO_GUION, groupId: id, key: `${TIPO_GUION}:${id}`, payload: { videoId: id } satisfies CargaGuion });
          return { id, estado: "en_cola" as const };
        });
        return { lote, videos };
      });
    },
    async estimarPedido(pedido) {
      await comprobar(pedido);
      return presupuestar(pedido, (previstos) => ({ videos: separar(pedido.carrito).length, ...ctx.services.costos.cotizar(previstos, pedido.calidad) }));
    },
    ver: verId,
    deLote: (lote) => tabla.lote(lote).filter((v) => ctx.services.recursos.esVisible(v.id)).map((v) => ver(ctx, tabla, v)),
    recientes({ antes = Number.MAX_SAFE_INTEGER, limite, estado }) {
      const pasa = (v: VistaVideo) => !estado || estado === (v.estado === "en_cola" || v.estado === "dirigiendo" || v.estado === "produciendo" ? "en_curso" : v.estado);
      const videos: VistaVideo[] = [];
      let ultimo = antes;
      // El estado sale de los trabajos, no de la tabla: se avanza por tandas hasta llenar la página.
      for (;;) {
        const filas = tabla.recientes(ultimo, limite + 1);
        for (const fila of filas) {
          const v = ver(ctx, tabla, fila);
          if (!pasa(v)) { ultimo = fila.seq; continue; }
          if (videos.length === limite) return { videos, siguiente: ultimo };
          videos.push(v);
          ultimo = fila.seq;
        }
        if (filas.length <= limite) return { videos, siguiente: null };
      }
    },
    cancelar(id) {
      const { estado } = estadoDe(buscar(id), actuales(ctx, id));
      const enMarcha = ctx.queue.group(id).some((t) => t.status === "pendiente" || t.status === "corriendo");
      if (estado !== "completado" && enMarcha)
        tabla.atomico(() => { tabla.cancelar(id); ctx.queue.cancelGroup(id); });
      return verId(id);
    },
    reintentar(id) {
      const v = buscar(id);
      const a = actuales(ctx, id);
      const { estado } = estadoDe(v, a);
      if (estado === "fallido" || estado === "cancelado") {
        // Reintentar es también la forma de volver a probar un motor que respondió que no canta.
        const esCancion = ctx.services.catalogo.tematica(v.pedido.item.tematica).tipoEscena === "cancion";
        if (esCancion && !a.porEtapa.voz.some((t) => t.type === TIPO_CANCION && t.status === "listo")) ctx.services.canciones.permitir(v.pedido.motor);
        tabla.atomico(() => {
          tabla.reanudar(id);
          revivir(id);
        });
      }
      return verId(id);
    },
    rehacerEscena(id, numero, que) {
      const v = buscar(id);
      const { estado } = estadoDe(v, actuales(ctx, id));
      if (!v.guion) throw error(409, "El guion todavía no está listo.");
      if (!v.guion.escenas.some((e) => e.numero === numero)) throw error(404, `No existe la escena ${numero}`);
      if (sinAprobar(ctx.queue.group(id))) {
        if (que === "clip") throw error(409, "Los clips se crean después de aprobar el borrador animado.");
        exigirEditable(v, "las imágenes");
      } else if (!v.videoKey && (estado === "fallido" || estado === "cancelado")) throw error(409, "Primero reintenta el video; después podrás rehacer escenas.");
      tabla.atomico(() => {
        tabla.reanudar(id);
        // Una imagen nueva siempre trae su clip nuevo.
        ctx.services.escenas.repetir({ groupId: id, prefijo: id, numero, que: que === "clip" ? "clip" : "imagen" });
        encolarMontaje(ctx, v, v.guion!);
        revivir(id);
        exigirPrecio(id);
      });
      return verId(id);
    },
    cambiarEscena(id, numero, { voz, queSeVe }) {
      const v = buscar(id);
      const { guion, pedido } = v;
      const escena = guion?.escenas.find((e) => e.numero === numero);
      if (guion && !escena) throw error(404, `No existe la escena ${numero}`);
      if (!escena || (!v.videoKey && !sinAprobar(ctx.queue.group(id)))) throw error(409, "Podrás cambiar el guion cuando el video esté listo.");
      if (voz !== undefined && voz !== escena.voz && ctx.services.catalogo.tematica(pedido.item.tematica).tipoEscena === "cancion")
        throw error(400, "En un video cantado la letra es una sola canción y no se cambia por escena.");
      if (voz !== undefined && !seDice(escena.voz)) throw error(400, "En esta escena nadie habla.");
      if (voz !== undefined && !seDice(voz)) throw error(400, "Escribe lo que se dice en la escena.");
      const nueva = { ...escena, ...(voz !== undefined && { voz }), ...(queSeVe !== undefined && { queSeVe }) };
      const otraVoz = nueva.voz !== escena.voz;
      if (!otraVoz && nueva.queSeVe === escena.queSeVe) return verId(id);
      exigirEditable(v, "el guion");

      const cambiado = conTiempos({ ...guion!, escenas: guion!.escenas.map((e) => (e === escena ? nueva : e)) });
      tabla.atomico(() => {
        const { speech } = ctx.services.escenas.vigentes(id, id).find((e) => e.numero === numero)!.clip.payload.escena;
        const { segundos, text } = dicho(nueva.voz);
        ctx.services.escenas.cambiar({
          groupId: id, prefijo: id, numero,
          escena: {
            queSeVe: nueva.queSeVe,
            ...(otraVoz && (speech ? { segundos, speech: { ...speech, text } } : {
              vozJobId: ctx.services.audio.encolarVoz({
                groupId: id, clave: String(numero), texto: nueva.voz, voz: pedido.item.voz, pais: pedido.brief.pais, motor: pedido.motor,
              }),
            })),
          },
        });
        // Con un video hecho, los avisos cambian cuando cambie él.
        tabla.guardarGuion(id, cambiado, v.videoKey ? v.avisos : avisosDeEscenas(ctx, pedido, cambiado, v.avisos, [numero]));
        tabla.reanudar(id);
        encolarMontaje(ctx, v, cambiado);
        revivir(id);
        exigirPrecio(id);
      });
      return verId(id);
    },
    async comprobarCierre({ cierre }) {
      const problema = await ctx.services.cierres.problema({ cierre } as Brief);
      if (problema) throw error(400, problema);
    },
    cambiarCierre(id, { cierre, voz }) {
      const v = buscar(id);
      const { guion, pedido } = v;
      if (!guion || (!v.videoKey && !sinAprobar(ctx.queue.group(id)))) throw error(409, "Podrás cambiar la llamada a la acción cuando el video esté listo.");
      const otraVoz = voz !== undefined && voz !== guion.cierre.voz;
      if (otraVoz && ctx.services.catalogo.tematica(pedido.item.tematica).tipoEscena === "cancion")
        throw error(400, "En un video cantado la letra es una sola canción y no se cambia por partes.");
      if (otraVoz && !seDice(voz)) throw error(400, "Escribe lo que se dice al final.");
      exigirEditable(v, "la llamada a la acción");
      const { cierre: _, ...resto } = pedido.brief, brief: Brief = { ...resto, ...(cierre && { cierre }) };
      const nuevo = { ...guion, cierre: { ...guion.cierre, llamado: ctx.services.catalogo.llamado(brief), ...(otraVoz && { voz }) } };
      const cambiado = otraVoz ? conTiempos(nuevo) : nuevo;
      tabla.atomico(() => {
        if (otraVoz) ctx.services.audio.encolarVoz({ groupId: id, clave: "cierre", texto: voz, voz: pedido.item.voz, pais: brief.pais, motor: pedido.motor });
        tabla.guardarCierre(id, cierre);
        tabla.guardarGuion(id, cambiado, v.avisos);
        tabla.reanudar(id);
        encolarMontaje(ctx, { ...v, pedido: { ...pedido, brief } }, cambiado);
        revivir(id);
        exigirPrecio(id);
      });
      return verId(id);
    },
    aprobar(id, calidad) {
      const v = buscar(id), grupo = ctx.queue.group(id), aprobacion = grupo.find((t) => t.type === TIPO_APROBACION);
      if (!aprobacion || aprobacion.status === "listo") return verId(id);
      const a = actuales(ctx, id), { montaje } = a;
      if (estadoDe(v, a).estado !== "por_aprobar") throw error(409, "El borrador animado todavía no está listo para aprobarse.");
      const actual = v.pedido.calidad ?? CALIDAD_NORMAL;
      tabla.atomico(() => {
        if (calidad && calidad !== actual) {
          tabla.guardarCalidad(id, calidad);
          costoDe(porPedir(id), calidad);
          ctx.services.escenas.otraCalidad(id, id, calidad);
        }
        ctx.queue.completar(aprobacion.id);
        // Clips nuevos, montaje nuevo; el diseño del cierre es el que ya se vio.
        if (calidad && calidad !== actual) encolarMontaje(ctx, v, v.guion!, montaje!.payload.cierre);
        exigirPrecio(id);
      });
      return verId(id);
    },
    estimarAprobacion(id, calidad) {
      const v = buscar(id);
      if (estadoDe(v, actuales(ctx, id)).estado !== "por_aprobar") throw error(409, "Este video no está esperando tu aprobación.");
      try { return ctx.services.costos.cotizar(porPedir(id), calidad ?? v.pedido.calidad ?? CALIDAD_NORMAL); }
      catch (e) { throw e instanceof ErrorDefinitivo ? error(409, e.message) : e; }
    },
    estimar(id, cambio) {
      buscar(id);
      return tabla.ensayar(() => {
        const activos = () => ctx.queue.group(id).filter((t) => t.status === "pendiente" || t.status === "corriendo");
        const antes = new Set(activos().map((t) => t.id));
        cambio(servicio);
        // Antes de aprobar no se paga ningún clip: se cuentan al aprobar.
        const boceto = sinAprobar(ctx.queue.group(id)), encolados = activos().filter((t) => !antes.has(t.id));
        const nuevos = new Map(encolados.filter((t) => !boceto || t.type !== TIPO_CLIP).map((t) => [t.id, t]));
        const de = (...tipos: string[]) => [...nuevos.values()].filter((t) => tipos.includes(t.type));
        const imagenes = de(TIPO_IMAGEN).length, clips = de(TIPO_CLIP).map((t) => t.payload as CargaClip);
        const tocados = boceto ? encolados.filter((t) => t.type === TIPO_CLIP).map((t) => t.payload as CargaClip) : clips;
        const conRevision = !!ctx.services.revisorImagen;
        const porClip = clips.some((c) => revisaClips(ctx, c.motor)) ? 2 : 1;
        const maximo = imagenes * (conRevision ? 2 : 1) + clips.length * porClip + de("voz.escena", "voz.narracion").length;
        return {
          costo: costoDe(ctx.services.costos.prever([...nuevos.values()])),
          minimo: maximo - clips.filter((c) => c.anteriorJobId).length * porClip, maximo, puedeCorregir: conRevision && imagenes > 0,
          ...(boceto && { boceto }),
          escenas: tocados.map((c) => ({
            numero: c.escena.numero, imagen: nuevos.has(c.imagenJobId), voz: !!c.escena.vozJobId && nuevos.has(c.escena.vozJobId), clip: !boceto && !c.anteriorJobId,
          })).sort((a, b) => a.numero - b.numero),
        };
      });
    },
    async estimarReintento(id) {
      const v = buscar(id), guion = actuales(ctx, id).porEtapa.guion[0];
      const { estado } = estadoDe(v, actuales(ctx, id));
      if (v.guion || !guion || (estado !== "fallido" && estado !== "cancelado")) return servicio.estimar(id, (videos) => videos.reintentar(id));
      // Sin guion todavía no hay piezas encoladas: se suponen, como al crear.
      const costo = costoDe([...ctx.services.costos.prever([guion]).map((p) => ({ ...p, motor: v.pedido.motor, pedido: escribir(v.pedido.item) })), ...await piezasDe(v.pedido), ...ctx.services.cierres.estimar(v.pedido.brief, v.pedido.motor)]);
      const sumar = (k: "minimo" | "maximo") => costo.motores.reduce((n, m) => n + m.pedidos[k], 0);
      return { costo, minimo: sumar("minimo"), maximo: sumar("maximo"), puedeCorregir: !!ctx.services.revisorImagen, escenas: [] };
    },
    async borrar(id) {
      const { pedido } = buscar(id);
      tabla.atomico(() => { tabla.borrar(id); ctx.queue.cancelGroup(id); });
      // Los que estaban en marcha sueltan sus archivos antes de borrarlos.
      const trabajos = await ctx.queue.idle(id, 10_000).catch(() => ctx.queue.group(id));
      const claves = trabajos.flatMap((t) => {
        if (t.type === "voz.narracion") return ctx.services.audio.archivosDe(t.id);
        const r = t.result as { key?: string; original?: string } | null;
        return [r?.key, r?.original];
      });
      const ajenas = new Set([...pedido.brief.fotosProducto, pedido.item.referencia, pedido.brief.cierre?.imagen]);
      await Promise.all([...new Set(claves)].map((k) => k && !ajenas.has(k) && !tabla.enUsoPorOtro(id, k)
        && ctx.storage.delete(k).catch((e) => console.warn(`No se pudo borrar ${k}: ${(e as Error).message}`))));
    },
  };
  return servicio;
}
