import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { ETAPA_ARCHIVO, type VistaReferencia } from "../../server/clone/esquema.ts";
import { api, ApiError } from "../api.ts";
import type { Pagina } from "../main.tsx";
import { mensaje, pausa } from "../v1/ideas.ts";
import { VerAnalisis } from "./Analisis.tsx";
import "./clone.css";
import { MAX_MB, motivoRechazo, subir } from "./subir.ts";

function Clonar() {
  const [params, setParams] = useSearchParams();
  const id = params.get("anuncio");
  const [subida, setSubida] = useState<{ nombre: string; parte: number }>();
  const [error, setError] = useState<string>();
  const [vista, setVista] = useState<VistaReferencia>();
  const [sinConexion, setSinConexion] = useState(false);
  const [encima, setEncima] = useState(false);
  const corte = useRef<AbortController>(undefined);
  useEffect(() => () => corte.current?.abort(), []);

  async function elegir(archivo: File | undefined) {
    if (!archivo) return;
    const motivo = motivoRechazo(archivo);
    setError(motivo ?? undefined);
    if (motivo) return;
    const { signal } = (corte.current = new AbortController());
    setSubida({ nombre: archivo.name, parte: 0 });
    try {
      const { key } = await subir(archivo, (parte) => setSubida({ nombre: archivo.name, parte }), signal);
      await analizar(key, signal);
    } catch (e) { if (!signal.aborted) setError(mensaje(e)); }
    setSubida(undefined);
  }
  async function analizar(key: string, signal?: AbortSignal) {
    const v = await api<VistaReferencia>("/referencias", { method: "POST", body: { key }, signal });
    setVista(v);
    // En la dirección, para que recargar no obligue a subirlo otra vez.
    setParams({ anuncio: v.id });
  }

  const actual = vista?.id === id ? vista : undefined;
  const pendiente = !!id && (!actual || actual.estado === "pendiente" || actual.estado === "corriendo");
  useEffect(() => {
    if (!pendiente) return;
    const c = new AbortController();
    void (async () => {
      for (let fallos = 0; !c.signal.aborted; await pausa(1000 * Math.min(fallos + 1, 5), c.signal)) {
        try {
          const v = await api<VistaReferencia>(`/referencias/${encodeURIComponent(id!)}`, { signal: c.signal });
          if (c.signal.aborted) return;
          fallos = 0;
          setSinConexion(false);
          setVista(v);
        } catch (e) {
          if (c.signal.aborted) return;
          if (e instanceof ApiError && e.status === 404) { setError("No encontramos ese análisis. Sube el anuncio otra vez."); return setParams({}, { replace: true }); }
          if (++fallos >= 3) setSinConexion(true);
        }
      }
    })();
    return () => c.abort();
  }, [id, pendiente]);

  const listo = actual?.estado === "listo" ? actual.resultado : null;
  const ocupado = !!subida || pendiente;
  const fallo = ocupado ? undefined : error ?? (actual?.estado === "fallido" || actual?.estado === "cancelado" ? actual.error ?? "El análisis se detuvo." : undefined);
  const otro = () => { setError(undefined); setParams({}); };
  return (
    <div className="v1 clon">
      <div className="v1-cabeza">
        <h1>Clonar un anuncio</h1>
        {listo && <button type="button" onClick={otro}>Subir otro</button>}
      </div>
      {!listo && <p className="muted">Sube un anuncio que te guste. Estudiamos cómo está armado y hacemos uno nuevo, con tu producto y tus palabras.</p>}
      {fallo && (
        <div role="alert" className="panel v1-fallo">
          <p><strong>No se pudo usar este video.</strong> {fallo}</p>
          {!error && actual!.etapa !== ETAPA_ARCHIVO && <button type="button" onClick={() => void analizar(actual!.video).catch((e) => setError(mensaje(e)))}>Intentar otra vez</button>}
        </div>
      )}
      {!ocupado && !listo && (
        <label className="panel clon-soltar" data-encima={encima || undefined}
          onDragOver={(e) => { e.preventDefault(); setEncima(true); }} onDragLeave={() => setEncima(false)}
          onDrop={(e) => { e.preventDefault(); setEncima(false); void elegir(e.dataTransfer.files[0]); }}>
          <span className="btn primary">Elegir video</span>
          <span>o arrástralo aquí</span>
          <small className="muted">MP4, MOV o WebM, hasta {MAX_MB} MB. De 4 segundos a 3 minutos.</small>
          <input type="file" aria-label="Elegir video" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" className="v1-oculto"
            onChange={(e) => { const f = e.target.files![0]; e.target.value = ""; void elegir(f); }} />
        </label>
      )}
      {ocupado && (
        <div className="panel clon-espera">
          <p role="status">
            {subida ? (subida.parte < 1 ? `Subiendo ${subida.nombre}` : "Guardando el video…")
              : sinConexion ? "No hay conexión con el servidor. El análisis sigue en espera y aparecerá aquí cuando vuelva."
              : `${actual?.etapa || "En espera"}. Puede tardar un par de minutos.`}
          </p>
          {subida ? <progress aria-label="Subida del video" max={1} value={subida.parte} /> : <progress aria-label="Análisis del anuncio" />}
          {subida && subida.parte < 1 && <><span className="muted">{Math.round(subida.parte * 100)} %</span><button type="button" onClick={() => corte.current?.abort()}>Cancelar</button></>}
        </div>
      )}
      {listo && <VerAnalisis key={actual!.id} id={actual!.id} resultado={listo} />}
    </div>
  );
}
export default { path: "/clonar", label: "Clonar anuncio", order: 12, grupo: "Crear", icono: "M9 9h11v11H9zM15 9V4H4v11h5", Component: Clonar } satisfies Pagina;
