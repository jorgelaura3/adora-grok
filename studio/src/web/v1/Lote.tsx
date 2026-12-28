// Avance de un pedido recién creado. La biblioteca completa es otra pantalla.
import { useState } from "react";
import { Link, useParams } from "react-router";
import { api, ApiError } from "../api.ts";
import { ConfirmarReintento } from "../videos/Reintento.tsx";
import { useAccion, useSeguir } from "./seguir.ts";
import { anguloDe, Avance, Avisos, enlaceDescarga, terminado, useTemas, type Video } from "./video.tsx";

export function Lote() {
  const { lote = "" } = useParams();
  const tema = useTemas();
  const { datos: videos, aviso, noExiste, poner } = useSeguir(lote, async (signal) => {
    const r = await api<{ videos: Video[] }>(`/videos?lote=${encodeURIComponent(lote)}`, { signal });
    if (!r.videos.length) throw new ApiError("No existe ese pedido", 404);
    return r.videos;
  }, (vs) => !vs.every(terminado));
  const accion = useAccion();
  const reintentar = (id: string) => accion.hacer(id, async () => {
    const nuevo = await api<Video>(`/videos/${id}/reintentar`, { method: "POST" });
    poner((vs) => vs.map((v) => (v.id === id ? nuevo : v)));
    setPorReintentar(undefined);
  });
  const [porReintentar, setPorReintentar] = useState<Video>();

  const listos = videos?.filter((v) => v.estado === "completado").length ?? 0;
  const activos = videos?.filter((v) => !terminado(v)).length ?? 0;
  const porAprobar = videos?.filter((v) => v.estado === "por_aprobar").length ?? 0;
  const fallidos = videos?.filter((v) => v.estado === "fallido").length ?? 0;
  return (
    <div className="v1">
      <div className="v1-cabeza">
        <h1>{activos ? "Tus videos están en camino" : "Tus videos"}</h1>
        <div className="row"><Link className="btn" to="/videos">Mis videos</Link><Link className="btn" to="/v1">Crear otro pedido</Link></div>
      </div>
      {noExiste && <p>No encontramos este pedido. Revisa la dirección o crea uno nuevo.</p>}
      {!videos && !noExiste && !aviso && <p role="status">Buscando tu pedido…</p>}
      {aviso && <p role="alert" className="error">{aviso}</p>}
      {videos && (
        <>
          <p role="status" className="muted">
            {listos} de {videos.length} {videos.length === 1 ? "listo" : "listos"}{porAprobar > 0 && `, ${porAprobar} por aprobar`}{fallidos > 0 && `, ${fallidos} con error`}.
            {activos > 0 && " Puedes cerrar esta página: la producción continúa y esta dirección los seguirá mostrando."}
          </p>
          <ul className="grid v1-lote">
            {videos.map((v, i) => {
              const nombre = tema(v.pedido.item.tematica);
              const angulo = anguloDe(v);
              const idTitulo = `video-${v.id}`;
              return (
                <li key={v.id} className="panel" aria-labelledby={idTitulo}>
                  <h2 id={idTitulo}>{i + 1}. {nombre}</h2>
                  {angulo && <p className="muted">{angulo}</p>}
                  {!terminado(v) && <Avance v={v} titulo={idTitulo} />}
                  {v.estado === "fallido" && <p className="error"><strong>No se pudo crear.</strong> {v.error || "No tenemos más detalles."}</p>}
                  {v.estado === "por_aprobar" && (
                    <>
                      <p>Su borrador animado está listo. Los clips se crean cuando lo apruebes.</p>
                      <Link className="btn primary" to={`/videos/${v.id}`} aria-label={`Ver y aprobar el borrador, video ${i + 1}`}>Ver y aprobar el borrador</Link>
                    </>
                  )}
                  {v.estado === "cancelado" && <p>Cancelado</p>}
                  {v.estado === "completado" && v.error && <p role="status">{v.error}</p>}
                  {(v.estado === "fallido" || v.estado === "cancelado" || (v.estado === "completado" && v.error)) && (
                    <>
                      <button type="button" aria-label={`Intentar otra vez el video ${i + 1}`} disabled={accion.activa} onClick={() => { accion.olvidar(); setPorReintentar(v); }}>Intentar otra vez</button>
                    </>
                  )}
                  {!terminado(v) && v.videoKey && <p className="muted">Este es el video anterior; se reemplazará cuando el nuevo esté listo.</p>}
                  {(v.estado === "completado" || v.videoKey) && (v.videoKey ? (
                    <>
                      <video controls playsInline preload="metadata" src={`/api/files/${v.videoKey}`} aria-label={`Video ${i + 1}: ${nombre}`} />
                      <a className="btn primary" download href={enlaceDescarga(v, i + 1)}>Descargar</a>
                    </>
                  ) : <p className="error">El video terminó, pero no se encontró su archivo.</p>)}
                  {v.videoKey && <Avisos avisos={v.avisos ?? []} />}
                  {v.estado !== "por_aprobar" && <Link to={`/videos/${v.id}`} aria-label={`${v.videoKey ? "Ver guion y hacer cambios" : "Ver detalle"}, video ${i + 1}`}>{v.videoKey ? "Ver guion y hacer cambios" : "Ver detalle"}</Link>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {porReintentar && (
        <ConfirmarReintento id={porReintentar.id} cancelado={porReintentar.estado === "cancelado"} ocupado={accion.activa} error={accion.error}
          alCerrar={() => setPorReintentar(undefined)} alConfirmar={() => void reintentar(porReintentar.id)} />
      )}
    </div>
  );
}
