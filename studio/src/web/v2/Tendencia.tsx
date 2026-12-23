import { useEffect, useState } from "react";
import { ETAPA_ARCHIVO, type VistaReferencia } from "../../server/clone/esquema.ts";
import type { VistaTendencia } from "../../server/v2/trend/referencia.ts";
import { api } from "../api.ts";
import { VerAnalisis } from "../clone/Analisis.tsx";
import "../clone/clone.css";
import { useAccion, useSeguir } from "../v1/seguir.ts";
import { Video } from "./Archivos.tsx";
import { useCarga } from "./comun.ts";
import type { Ficha, VideoSubido } from "./ficha.ts";

const enMarcha = (v?: VistaReferencia | null) => v?.estado === "pendiente" || v?.estado === "corriendo";
const rutaDe = (proyecto: string) => `/proyectos/${proyecto}/tendencia`;

/** El video que se va a seguir: se sube, se analiza y se puede corregir lo que se entendió. */
export function Tendencia({ etiqueta, video, error, proyecto, cambiar, alSubir }: {
  etiqueta: string; video: VideoSubido | null; error?: string; proyecto?: string; cambiar(parte: Partial<Ficha>): void; alSubir(n: number): void;
}) {
  // Un proyecto guardado trae la clave de su análisis; el resto se pregunta.
  const guardado = !!video && !video.referencia && !!video.analizado && !!proyecto;
  const previo = useCarga<VistaTendencia>(guardado ? rutaDe(proyecto!) : null, video?.key);
  const id = video?.referencia ?? null;
  const seguir = useSeguir(id ?? "", (signal) => (id ? api<VistaReferencia | null>(`/referencias/${id}`, { signal }) : Promise.resolve(null)), enMarcha);
  const accion = useAccion();
  const analizar = (v: VideoSubido) => accion.hacer("analizar", async () => {
    const r = await api<VistaReferencia>("/referencias", { method: "POST", body: { key: v.archivo ?? v.key } });
    cambiar({ video: { ...v, referencia: r.id, analizado: r.estado === "listo" } });
    seguir.poner(() => r);
  });
  const porPedir = !!video && !video.referencia && !guardado;
  useEffect(() => { if (porPedir) void analizar(video!); }, [porPedir, video?.key]);

  const t = previo.datos;
  const vista = id ? seguir.datos : t?.referencia && { ...t.referencia, resultado: t.referencia.resultado && t.key ? { ...t.referencia.resultado, key: t.key, analisis: t.analisis! } : null };
  const listo = vista?.estado === "listo" && !!vista.resultado;
  useEffect(() => { if (id && vista && !!video!.analizado !== listo) cambiar({ video: { ...video!, analizado: listo } }); }, [id, vista?.estado]);

  const analizando = !accion.error && (porPedir || accion.activa || enMarcha(vista));
  const detenido = vista && !listo && !enMarcha(vista) ? vista.error ?? "El análisis se detuvo." : undefined;
  const fallo = analizando ? undefined : accion.error ?? detenido ?? previo.error ?? (guardado ? t?.falta : undefined);
  return (
    <>
      <Video id="video" etiqueta={etiqueta} video={video && { ...video, archivo: video.archivo ?? vista?.video }} error={analizando ? undefined : error} alSubir={alSubir}
        ayuda="De 4 segundos a 3 minutos. Se toman su estructura, su ritmo y sus planos; no su marca, su música ni sus frases." cambiar={(v) => { accion.olvidar(); cambiar({ video: v, duracion: null }); }} />
      {analizando && (
        <div className="panel clon-espera">
          <p role="status">{seguir.aviso ?? `${vista?.etapa || "En espera"}. Puede tardar un par de minutos; mientras, sigue con lo demás.`}</p>
          <progress aria-label="Análisis del video" />
        </div>
      )}
      {fallo && video && (
        <div role="alert" className="panel v1-fallo">
          <p><strong>No se pudo analizar el video.</strong> {fallo}</p>
          {previo.error ? <button type="button" onClick={previo.reintentar}>Intentar otra vez</button>
            : vista?.etapa !== ETAPA_ARCHIVO && <button type="button" onClick={() => void analizar({ ...video, archivo: video.archivo ?? vista?.video })}>Intentar otra vez</button>}
        </div>
      )}
      {listo && video && !analizando && (
        <Corregir key={vista.resultado!.key} vista={vista} alGuardar={(v) => {
          cambiar({ video: { ...video, key: v.resultado!.key, archivo: v.video, referencia: v.id, analizado: true } });
          seguir.poner(() => v);
        }} />
      )}
    </>
  );
}

function Corregir({ vista, alGuardar }: { vista: VistaReferencia; alGuardar(v: VistaReferencia): void }) {
  const [abierto, setAbierto] = useState(false);
  const { analisis } = vista.resultado!, n = analisis.escenas.length;
  return (
    <div className="panel v2-tendencia">
      <p role="status"><strong>Video analizado.</strong> {analisis.formato}, en {n} {n === 1 ? "escena" : "escenas"}.</p>
      <button type="button" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>{abierto ? "Cerrar el análisis" : "Ver y corregir el análisis"}</button>
      {abierto && <div className="v1 clon"><VerAnalisis id={vista.id} resultado={vista.resultado!} alGuardar={(v) => { setAbierto(false); alGuardar(v); }} /></div>}
    </div>
  );
}

/** El video original de un proyecto ya aprobado. */
export function VideoSeguido({ proyecto }: { proyecto: string }) {
  const { datos } = useCarga<VistaTendencia>(rutaDe(proyecto));
  return datos?.referencia && <video className="v2-mini" controls playsInline preload="metadata" src={`/api/files/${datos.referencia.video}`} aria-label="Video que sigues" />;
}
