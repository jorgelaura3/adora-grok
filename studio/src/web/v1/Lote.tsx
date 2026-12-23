// Avance de un pedido recién creado. La biblioteca completa es otra pantalla.
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import type { Catalogo } from "../../shared/catalog.ts";
import type { Brief, EstadoVideo, Etapa, ItemCarrito } from "../../shared/schemas.ts";
import { api, ApiError } from "../api.ts";
import { mensaje, pausa } from "./ideas.ts";

interface Video {
  id: string; lote: string; estado: EstadoVideo; etapa: Etapa | null; progreso: number;
  etiqueta?: string; error?: string; videoKey?: string; avisos?: string[]; pedido: { brief: Brief; item: ItemCarrito };
}
const ESTADO: Record<EstadoVideo, string> = {
  en_cola: "En espera", dirigiendo: "Escribiendo el guion", produciendo: "En producción", completado: "Listo", fallido: "Falló", cancelado: "Cancelado",
};
const ETAPA: Record<Etapa, string> = {
  guion: "Escribiendo el guion", voz: "Grabando la voz", imagenes: "Creando las imágenes", clips: "Animando las escenas", montaje: "Uniendo todo",
};
const terminado = (v: Video) => v.estado === "completado" || v.estado === "fallido" || v.estado === "cancelado";

function nombreArchivo(v: Video, n: number) {
  const marca = v.pedido.brief.marca.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${[marca, v.pedido.item.tematica, n].filter(Boolean).join("-")}.${v.videoKey!.split(".").at(-1)}`;
}

export function Lote() {
  const { lote = "" } = useParams();
  const [videos, setVideos] = useState<Video[]>();
  const [aviso, setAviso] = useState<string | null>(null);
  const [noExiste, setNoExiste] = useState(false);
  const [cat, setCat] = useState<Catalogo>();
  /** Aumenta para volver a consultar cuando ya no quedaba nada en marcha. */
  const [vuelta, setVuelta] = useState(0);
  const [reintento, setReintento] = useState<{ id: string; error?: string }>();

  useEffect(() => { api<Catalogo>("/catalog").then(setCat, () => { /* sin catálogo se muestra el id */ }); }, []);
  useEffect(() => { setVideos(undefined); setNoExiste(false); }, [lote]);
  useEffect(() => {
    const corte = new AbortController();
    const { signal } = corte;
    void (async () => {
      for (; !signal.aborted; await pausa(2000, signal)) {
        try {
          const r = await api<{ videos: Video[] }>(`/videos?lote=${encodeURIComponent(lote)}`, { signal });
          if (signal.aborted) return;
          setAviso(null);
          if (!r.videos.length) return setNoExiste(true);
          setVideos(r.videos);
          if (r.videos.every(terminado)) return;
        } catch (e) {
          if (signal.aborted) return;
          if (e instanceof ApiError && e.status === 404) return setNoExiste(true);
          setAviso(`${mensaje(e)} Seguimos intentando.`);
        }
      }
    })();
    return () => corte.abort();
  }, [lote, vuelta]);

  async function reintentar(id: string) {
    setReintento({ id });
    try {
      const nuevo = await api<Video>(`/videos/${id}/reintentar`, { method: "POST" });
      setVideos((vs) => vs?.map((v) => (v.id === id ? nuevo : v)));
      setReintento(undefined);
      setVuelta((n) => n + 1);
    } catch (e) { setReintento({ id, error: mensaje(e) }); }
  }

  const listos = videos?.filter((v) => v.estado === "completado").length ?? 0;
  const activos = videos?.filter((v) => !terminado(v)).length ?? 0;
  const fallidos = videos?.filter((v) => v.estado === "fallido").length ?? 0;
  return (
    <div className="v1">
      <div className="v1-cabeza">
        <h1>{activos ? "Tus videos están en camino" : "Tus videos"}</h1>
        <Link className="btn" to="/v1">Crear otro pedido</Link>
      </div>
      {noExiste && <p>No encontramos este pedido. Revisa la dirección o crea uno nuevo.</p>}
      {!videos && !noExiste && !aviso && <p role="status">Buscando tu pedido…</p>}
      {aviso && <p role="alert" className="error">{aviso}</p>}
      {videos && (
        <>
          <p role="status" className="muted">
            {listos} de {videos.length} {videos.length === 1 ? "listo" : "listos"}{fallidos > 0 && `, ${fallidos} con error`}.
            {activos > 0 && " Puedes cerrar esta página: la producción continúa y esta dirección los seguirá mostrando."}
          </p>
          <ul className="grid v1-lote">
            {videos.map((v, i) => {
              const { item } = v.pedido;
              const tema = cat?.tematicas.find((t) => t.id === item.tematica)?.nombre ?? item.tematica;
              const angulo = item.angulos?.length === 1 ? item.angulos[0]!.nombre : item.guionPropio ? "Con tu guion" : "";
              const estado = v.etiqueta || (v.estado === "produciendo" && v.etapa && ETAPA[v.etapa]) || ESTADO[v.estado];
              const avance = Math.round(Math.min(1, Math.max(0, v.progreso || 0)) * 100);
              const idTitulo = `video-${v.id}`;
              return (
                <li key={v.id} className="panel" aria-labelledby={idTitulo}>
                  <h2 id={idTitulo}>{i + 1}. {tema}</h2>
                  {angulo && <p className="muted">{angulo}</p>}
                  {!terminado(v) && (
                    <>
                      <p className="v1-estado"><span>{estado}</span><span>{avance} %</span></p>
                      <progress max={100} value={avance} aria-labelledby={idTitulo} />
                    </>
                  )}
                  {v.estado === "fallido" && <p className="error"><strong>No se pudo crear.</strong> {v.error || "No tenemos más detalles."}</p>}
                  {v.estado === "cancelado" && <p>Cancelado</p>}
                  {v.estado === "completado" && v.error && <p role="status">{v.error}</p>}
                  {(v.estado === "fallido" || v.estado === "cancelado" || (v.estado === "completado" && v.error)) && (
                    <>
                      <button type="button" aria-label={`Intentar otra vez el video ${i + 1}`} disabled={reintento?.id === v.id && !reintento.error} onClick={() => void reintentar(v.id)}>Intentar otra vez</button>
                      {reintento?.id === v.id && reintento.error && <p role="alert" className="error">{reintento.error}</p>}
                    </>
                  )}
                  {!terminado(v) && v.videoKey && <p className="muted">Este es el video anterior; se reemplazará cuando el nuevo esté listo.</p>}
                  {(v.estado === "completado" || v.videoKey) && (v.videoKey ? (                    <>
                      <video controls playsInline preload="metadata" src={`/api/files/${v.videoKey}`} aria-label={`Video ${i + 1}: ${tema}`} />
                      <a className="btn primary" download href={`/api/files/${v.videoKey}?download=${encodeURIComponent(nombreArchivo(v, i + 1))}`}>Descargar</a>
                    </>
                  ) : <p className="error">El video terminó, pero no se encontró su archivo.</p>)}
                  {v.videoKey && !!v.avisos?.length && (
                    <details className="v1-revisar" open={v.avisos.length <= 3}>
                      <summary>{v.avisos.length === 1 ? "Un detalle para revisar" : `${v.avisos.length} detalles para revisar`}</summary>
                      <p className="muted">El video se puede usar. Míralo antes de publicarlo:</p>
                      <ul>{v.avisos.map((t) => <li key={t}>{t}</li>)}</ul>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
