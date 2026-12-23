import { randomUUID } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import { AssetKey, MAX_VIDEOS_POR_PEDIDO, type ItemCarrito, type PedidoV1 } from "../../shared/schemas.ts";
import type { Ctx } from "../contracts.ts";
import type { Tabla } from "./tabla.ts";
import { TIPO_GUION, type CargaGuion, type FilaVideo, type VistaVideo } from "./tipos.ts";
import { TIPO_CANCION } from "../music/module.ts";
import { encolarMontaje } from "./trabajos.ts";
import { actuales, estadoDe, ver } from "./vista.ts";

export interface ServicioVideos {
  crear(pedido: PedidoV1): Promise<{ lote: string; videos: Pick<VistaVideo, "id" | "estado">[] }>;
  ver(id: string): VistaVideo;
  deLote(lote: string): VistaVideo[];
  /** Los más nuevos primero; `siguiente` se pasa como `antes` para seguir. */
  recientes(p: { antes?: number; limite: number }): { videos: VistaVideo[]; siguiente: number | null };
  /** Sin trabajo en marcha no cambia nada. */
  cancelar(id: string): VistaVideo;
  /** Continúa un video fallido o cancelado conservando lo terminado. */
  reintentar(id: string): VistaVideo;
  rehacerEscena(id: string, numero: number, que: "imagen" | "clip" | "ambos"): VistaVideo;
  borrar(id: string): Promise<void>;
}

const error = (status: 400 | 404 | 409, message: string) => new HTTPException(status, { message });

export function crearVideos(ctx: Ctx, tabla: Tabla): ServicioVideos {
  const buscar = (id: string): FilaVideo => {
    const v = tabla.get(id);
    if (!v) throw error(404, "No existe ese video");
    return v;
  };
  const verId = (id: string) => ver(ctx, tabla, buscar(id));

  async function existe(key: string | undefined) {
    return AssetKey.safeParse(key).success && !!(await ctx.storage.head(key!));
  }
  /** Lo que se puede saber antes de gastar. */
  async function comprobar({ brief, carrito, motor }: PedidoV1) {
    const total = separar(carrito).length;
    if (total > MAX_VIDEOS_POR_PEDIDO) throw error(400, `Un pedido admite hasta ${MAX_VIDEOS_POR_PEDIDO} videos y este tiene ${total}. Divídelo en varios pedidos.`);
    const cantadas = new Set<string>();
    for (const item of carrito) {
      let tematica;
      try { tematica = ctx.services.catalogo.tematica(item.tematica); } catch (e) { throw error(400, (e as Error).message); }
      if (tematica.tipoEscena === "cancion") {
        cantadas.add(item.tematica);
        try { ctx.services.canciones.comprobar(motor); } catch (e) { throw error(400, `«${tematica.nombre}» necesita una canción. ${(e as Error).message}`); }
      }
      if (tematica.grupo === "referencia" && !item.referencia) throw error(400, "Primero sube el anuncio que quieres usar de referencia.");
      if (item.referencia && !(await existe(item.referencia))) throw error(400, "No se encontró el análisis del anuncio de referencia.");
    }
    for (const foto of brief.fotosProducto) if (!(await existe(foto))) throw error(400, "No se encontró una de las fotos del producto. Súbela otra vez.");
    const narrados = carrito.some((i) => !cantadas.has(i.tematica));
    for (const kind of ["text", ...(narrados ? ["voice" as const] : []), "image", "video"] as const)
      try { ctx.engines.resolve(kind, motor); } catch (e) { throw error(400, (e as Error).message); }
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

  return {
    async crear(pedido) {
      const { brief, motor, pedidoId } = pedido;
      const yaCreado = () => {
        const previos = pedidoId ? tabla.delPedido(pedidoId) : [];
        return previos.length ? { lote: previos[0]!.lote, videos: previos.map((v) => ({ id: v.id, estado: ver(ctx, tabla, v).estado })) } : null;
      };
      const previo = yaCreado();
      if (previo) return previo;
      await comprobar(pedido);
      // Otro envío igual pudo crearlo mientras se comprobaba.
      const simultaneo = yaCreado();
      if (simultaneo) return simultaneo;
      const lote = randomUUID();
      return tabla.atomico(() => {
        if (pedidoId) tabla.anotarPedido(pedidoId, lote);
        const videos = separar(pedido.carrito).map((parte) => {
          const id = randomUUID();
          tabla.crear(id, lote, { brief, motor, ...parte });
          ctx.queue.enqueue({ type: TIPO_GUION, groupId: id, key: `${TIPO_GUION}:${id}`, payload: { videoId: id } satisfies CargaGuion });
          return { id, estado: "en_cola" as const };
        });
        return { lote, videos };
      });
    },
    ver: verId,
    deLote: (lote) => tabla.lote(lote).map((v) => ver(ctx, tabla, v)),
    recientes({ antes = Number.MAX_SAFE_INTEGER, limite }) {
      const filas = tabla.recientes(antes, limite + 1);
      const pagina = filas.slice(0, limite);
      return { videos: pagina.map((v) => ver(ctx, tabla, v)), siguiente: filas.length > limite ? pagina.at(-1)!.seq : null };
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
          // En el orden de las etapas: lo que depende de otro paso revive con él.
          for (const t of Object.values(a.porEtapa).flat()) ctx.queue.retry(t.id);
        });
      }
      return verId(id);
    },
    rehacerEscena(id, numero, que) {
      const v = buscar(id);
      const { estado } = estadoDe(v, actuales(ctx, id));
      if (!v.guion) throw error(409, "El guion todavía no está listo.");
      if (!v.guion.escenas.some((e) => e.numero === numero)) throw error(404, `No existe la escena ${numero}`);
      if (!v.videoKey && (estado === "fallido" || estado === "cancelado")) throw error(409, "Primero reintenta el video; después podrás rehacer escenas.");
      tabla.atomico(() => {
        tabla.reanudar(id);
        // Una imagen nueva siempre trae su clip nuevo.
        ctx.services.escenas.repetir({ groupId: id, prefijo: id, numero, que: que === "clip" ? "clip" : "imagen" });
        encolarMontaje(ctx, id, v.guion!);
      });
      return verId(id);
    },
    async borrar(id) {
      const { pedido } = buscar(id);
      tabla.atomico(() => { tabla.borrar(id); ctx.queue.cancelGroup(id); });
      // Los que estaban en marcha sueltan sus archivos antes de borrarlos.
      const trabajos = await ctx.queue.idle(id, 10_000).catch(() => ctx.queue.group(id));
      const claves = trabajos.flatMap((t) => (t.type === "voz.narracion"
        ? ctx.services.audio.archivosDe(t.id) : [(t.result as { key?: string } | null)?.key]));
      const ajenas = new Set([...pedido.brief.fotosProducto, pedido.item.referencia]);
      await Promise.all([...new Set(claves)].map((k) => k && !ajenas.has(k) && !tabla.enUsoPorOtro(id, k)
        && ctx.storage.delete(k).catch((e) => console.warn(`No se pudo borrar ${k}: ${(e as Error).message}`))));
    },
  };
}
