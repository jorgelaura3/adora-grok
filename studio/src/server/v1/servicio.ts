import { randomUUID } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import { AssetKey, type ItemCarrito, type PedidoV1 } from "../../shared/schemas.ts";
import type { Ctx } from "../contracts.ts";
import type { Tabla } from "./tabla.ts";
import { TIPO_GUION, type CargaGuion, type FilaVideo, type VistaVideo } from "./tipos.ts";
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
    for (const item of carrito) {
      let tematica;
      try { tematica = ctx.services.catalogo.tematica(item.tematica); } catch (e) { throw error(400, (e as Error).message); }
      if (tematica.tipoEscena === "cancion") throw error(400, `«${tematica.nombre}» necesita una canción y todavía no está disponible. Elige otra temática.`);
      if (tematica.grupo === "referencia" && !item.referencia) throw error(400, "Primero sube el anuncio que quieres usar de referencia.");
      if (item.referencia && !(await existe(item.referencia))) throw error(400, "No se encontró el análisis del anuncio de referencia.");
    }
    for (const foto of brief.fotosProducto) if (!(await existe(foto))) throw error(400, "No se encontró una de las fotos del producto. Súbela otra vez.");
    for (const kind of ["text", "voice", "image", "video"] as const)
      try { ctx.engines.resolve(kind, motor); } catch (e) { throw error(400, (e as Error).message); }
  }

  /** Un pedido por video: los ángulos reemplazan a la cantidad. */
  const separar = (item: ItemCarrito) => (item.angulos.length
    ? item.angulos.map((a) => ({ item: { ...item, cantidad: 1, angulos: [a] }, toma: 0, tomas: 1 }))
    : Array.from({ length: item.cantidad }, (_, toma) => ({ item: { ...item, cantidad: 1 }, toma, tomas: item.cantidad })));

  return {
    async crear(pedido) {
      await comprobar(pedido);
      const { brief, motor } = pedido;
      const lote = randomUUID();
      const videos = tabla.atomico(() => pedido.carrito.flatMap(separar).map((parte) => {
        const id = randomUUID();
        tabla.crear(id, lote, { brief, motor, ...parte });
        ctx.queue.enqueue({ type: TIPO_GUION, groupId: id, key: `${TIPO_GUION}:${id}`, payload: { videoId: id } satisfies CargaGuion });
        return { id, estado: "en_cola" as const };
      }));
      return { lote, videos };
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
      if (estado === "fallido" || estado === "cancelado")
        tabla.atomico(() => {
          tabla.reanudar(id);
          // En el orden de las etapas: lo que depende de otro paso revive con él.
          for (const t of Object.values(a.porEtapa).flat()) ctx.queue.retry(t.id);
        });
      return verId(id);
    },
    rehacerEscena(id, numero, que) {
      const v = buscar(id);
      const { estado } = estadoDe(v, actuales(ctx, id));
      if (!v.guion) throw error(409, "El guion todavía no está listo.");
      if (!v.guion.escenas.some((e) => e.numero === numero)) throw error(404, `No existe la escena ${numero}`);
      if (estado === "fallido" || estado === "cancelado") throw error(409, "Primero reintenta el video; después podrás rehacer escenas.");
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
      const claves = trabajos.flatMap((t) => {
        const r = t.result as { key?: string; partes?: { key: string }[] } | null;
        return [r?.key, ...(r?.partes ?? []).map((p) => p.key)];
      });
      const ajenas = new Set(pedido.brief.fotosProducto);
      await Promise.all([...new Set(claves)].map((k) => k && !ajenas.has(k)
        && ctx.storage.delete(k).catch((e) => console.warn(`No se pudo borrar ${k}: ${(e as Error).message}`))));
    },
  };
}
