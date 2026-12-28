import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { FiltroVideos } from "../../server/v1/servicio.ts";
import { api } from "../api.ts";
import { useSeguir } from "../v1/seguir.ts";
import { anguloDe, Avance, ESTADO, terminado, useTemas, type Video } from "../v1/video.tsx";

const TANDA = 12;
const FILTROS: [FiltroVideos | "", nombre: string, vacio: string][] = [
  ["", "Todos", ""], ["en_curso", "En curso", "No hay videos en curso."], ["por_aprobar", "Por aprobar", "Ningún video espera tu aprobación."], ["completado", "Listos", "Todavía no hay videos listos."],
  ["fallido", "Con error", "Ningún video tiene errores."], ["cancelado", "Cancelados", "No hay videos cancelados."],
];
interface Pagina { videos: Video[]; siguiente: number | null }

export const fecha = (v: Video) => new Date(v.creado).toLocaleString("es", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function Biblioteca() {
  const [params, setParams] = useSearchParams();
  const [filtro, , vacio] = FILTROS.find(([id]) => id === (params.get("estado") ?? "")) ?? FILTROS[0]!;
  const [cuantos, setCuantos] = useState(TANDA);
  const tema = useTemas();
  // Siempre se pide desde el principio: así entran los nuevos y se mueven los que cambian de estado.
  const { datos, aviso, recargar } = useSeguir(filtro, async (signal) => {
    const videos: Video[] = [];
    let siguiente: number | null = null;
    do {
      const q = new URLSearchParams({ limite: String(Math.min(100, cuantos - videos.length)), ...(filtro && { estado: filtro }), ...(siguiente && { antes: String(siguiente) }) });
      const r: Pagina = await api<Pagina>(`/videos?${q}`, { signal });
      videos.push(...r.videos);
      siguiente = r.siguiente;
    } while (siguiente && videos.length < cuantos);
    return { videos, siguiente, cuantos };
    // Con un filtro, lo que falta por entrar no está en la lista: hay que seguir preguntando.
  }, ({ videos }) => !!filtro || videos.some((v) => !terminado(v)));

  const activos = datos?.videos.filter((v) => !terminado(v)).length ?? 0;
  const cargandoMas = !!datos && datos.cuantos < cuantos;
  return (
    <div className="v1">
      <div className="v1-cabeza">
        <h1>Mis videos</h1>
        <div className="row"><Link className="btn" to="/v2">Proyectos paso a paso</Link><Link className="btn primary" to="/v1">Crear video</Link></div>
      </div>
      <div className="row v1-filtros vid-filtros" role="group" aria-label="Filtrar por estado">
        {FILTROS.map(([id, nombre]) => (
          <button key={id} type="button" aria-pressed={id === filtro} onClick={() => { setCuantos(TANDA); setParams(id ? { estado: id } : {}, { replace: true }); }}>{nombre}</button>
        ))}
      </div>
      {aviso && <p role="alert" className="error">{aviso}</p>}
      <p role="status" className="muted vid-cuenta">
        {!datos ? !aviso && "Buscando tus videos…"
          : datos.videos.length > 0 && `${datos.siguiente ? `Los ${datos.videos.length} videos más recientes` : datos.videos.length === 1 ? "1 video" : `${datos.videos.length} videos`}${activos && filtro !== "en_curso" ? `, ${activos} en curso` : ""}`}
      </p>
      {datos && !datos.videos.length && (filtro ? <p>{vacio}</p> : (
        <section className="panel vid-vacio">
          <h2>Aún no has creado videos</h2>
          <p className="muted">Cuenta qué vendes y elige una temática. Aquí verás cómo avanza cada video y podrás descargarlo o cambiarlo.</p>
          <Link className="btn primary" to="/v1">Crear mi primer video</Link>
        </section>
      ))}
      <ul className="vid-lista">
        {datos?.videos.map((v) => {
          const id = `video-${v.id}`;
          const imagen = v.escenas.find((e) => e.imagenKey)?.imagenKey;
          const angulo = anguloDe(v);
          return (
            <li key={v.id} className="panel vid-tarjeta">
              <div className="vid-mini">
                {imagen ? <img src={`/api/files/${imagen}`} alt="" loading="lazy" />
                  : v.videoKey ? <video src={`/api/files/${v.videoKey}#t=0.1`} preload="metadata" muted playsInline aria-hidden="true" tabIndex={-1} />
                    : <span aria-hidden="true">{v.pedido.brief.marca.slice(0, 1).toUpperCase()}</span>}
              </div>
              <h2><Link id={id} to={`/videos/${v.id}`}>{v.pedido.brief.marca}: {tema(v.pedido.item.tematica)}</Link></h2>
              {angulo && <p className="vid-angulo">{angulo}</p>}
              {terminado(v)
                ? <p className="vid-estado" data-estado={v.estado}>{ESTADO[v.estado]}{v.estado === "completado" && v.error && ", con un cambio sin hacer"}</p>
                : <Avance v={v} titulo={id} />}
              <p className="muted vid-fecha"><time dateTime={v.creado}>{fecha(v)}</time>{v.pedidoPor && ` · ${v.pedidoPor}`}</p>
            </li>
          );
        })}
      </ul>
      {datos?.siguiente && (
        <button type="button" className="vid-mas" aria-busy={cargandoMas} onClick={() => { if (!cargandoMas) { setCuantos(cuantos + TANDA); recargar(); } }}>
          {cargandoMas ? "Cargando…" : "Ver más videos"}
        </button>
      )}
    </div>
  );
}
