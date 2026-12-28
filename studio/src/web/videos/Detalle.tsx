import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, ApiError } from "../api.ts";
import { nombreCalidad } from "../engines/Calidad.tsx";
import { UsoMotores } from "../engines/Costo.tsx";
import { useAccion, useSeguir } from "../v1/seguir.ts";
import { anguloDe, Avance, Avisos, enlaceDescarga, nombrarTema, terminado, useCatalogo, type Video } from "../v1/video.tsx";
import { fecha } from "./Biblioteca.tsx";
import { Aprobacion, BocetoAnimado } from "./Boceto.tsx";
import { Cierre } from "./Cierre.tsx";
import { Escena } from "./Escena.tsx";
import { explicar, useEstimacion } from "./estimar.ts";
import { Confirmar, Copiable } from "./partes.tsx";
import { ConfirmarReintento } from "./Reintento.tsx";

type Pregunta = { que: "borrar" | "reintentar" } | { que: "imagen" | "clip"; numero: number };

export function Detalle() {
  const { id = "" } = useParams();
  const navegar = useNavigate();
  const cat = useCatalogo(), tema = nombrarTema(cat);
  const { datos: v, aviso, noExiste, poner, recargar } = useSeguir(id, (signal) => api<Video>(`/videos/${id}`, { signal }), (x) => !terminado(x));
  const accion = useAccion();
  const [pregunta, setPregunta] = useState<Pregunta>();
  const estado = useRef<HTMLElement>(null);
  /** Tras pedir un cambio, el foco va a donde se ve cómo avanza: el botón usado ya no está. */
  const [enfocar, setEnfocar] = useState(0);
  useEffect(() => { if (enfocar) estado.current?.focus(); }, [enfocar]);

  const rehacer = pregunta && "numero" in pregunta ? pregunta : undefined;
  const { estimacion, error: sinEstimar, calculando } = useEstimacion(`/videos/${id}/escenas/${rehacer?.numero}/rehacer`, "POST", rehacer ? { que: rehacer.que } : null, recargar);

  if (noExiste && accion.en !== "borrar") return (
    <div className="v1"><h1>No encontramos este video</h1><p>Puede que se haya borrado. <Link to="/videos">Ver mis videos</Link></p></div>
  );
  if (!v) return <div className="v1">{aviso ? <p role="alert" className="error">{aviso}</p> : <p role="status">Buscando el video…</p>}</div>;

  /** Pide el cambio y muestra de inmediato el nuevo estado. */
  const enviar = (en: string, ruta: string, body?: unknown, method = "POST") => {
    let bien = false;
    return accion.hacer(en, async () => {
      const nuevo = await api<Video>(`/videos/${id}${ruta}`, { method, body }).catch((e) => {
        // El video cambió desde otra ventana: se muestra cómo está ahora.
        if (e instanceof ApiError && e.status === 409) recargar();
        throw e;
      });
      poner(() => nuevo);
      setPregunta(undefined);
      setEnfocar((n) => n + 1);
      bien = true;
    }).then(() => bien);
  };
  const borrar = () => accion.hacer("borrar", async () => {
    await api(`/videos/${id}`, { method: "DELETE" });
    navegar("/videos", { replace: true });
  });
  const errorDe = (en: string) => (accion.en === en ? accion.error : undefined);

  const { brief, item } = v.pedido;
  const enCurso = !terminado(v);
  const angulo = anguloDe(v);
  const porAprobar = v.estado === "por_aprobar", editable = (!!v.videoKey || !!v.boceto) && !enCurso;
  const { guion } = v;
  return (
    <div className="v1">
      <p><Link to="/videos">Mis videos</Link></p>
      <h1 id="titulo">{brief.marca}: {tema(item.tematica)}</h1>
      <p className="muted vid-sub">{[angulo, v.pedido.calidad && `en ${nombreCalidad(v.pedido.calidad)}`, fecha(v), v.pedidoPor && `pedido por ${v.pedidoPor}`].filter(Boolean).join(", ")}</p>
      {aviso && <p role="alert" className="error">{aviso}</p>}

      <div className="vid-detalle">
        <div className="vid-principal">
          {(enCurso || v.error || (v.estado !== "completado" && !porAprobar)) && (
            <section ref={estado} tabIndex={-1} className="panel vid-marcha" aria-label="Estado del video" data-mal={!!v.error || undefined}>
              {enCurso && <Avance v={v} titulo="titulo" />}
              {enCurso && <p className="muted">{v.boceto ? "Mientras tanto puedes ver el borrador anterior." : v.videoKey ? "Mientras tanto puedes ver y descargar el video anterior." : "Puedes cerrar esta página: el video se sigue creando."}</p>}
              {v.estado === "fallido" && <p className="error"><strong>No se pudo crear.</strong> {v.error || "No tenemos más detalles."}</p>}
              {v.estado === "cancelado" && <p>Cancelaste este video. Puedes continuarlo desde donde quedó.</p>}
              {v.estado === "completado" && v.error && <><p>{v.error}</p><p className="muted">Si cambiaste el guion, aquí ves el texto nuevo, pero el video todavía tiene el anterior.</p></>}
              <div className="row">
                {enCurso
                  ? <button type="button" disabled={accion.activa} onClick={() => void enviar("estado", "/cancelar")}>{v.videoKey ? "Cancelar el cambio" : v.boceto ? "Cancelar el video" : "Cancelar"}</button>
                  : <button type="button" className="primary" disabled={accion.activa} onClick={() => { accion.olvidar(); setPregunta({ que: "reintentar" }); }}>{v.estado === "cancelado" ? "Continuar" : "Intentar otra vez"}</button>}
              </div>
              {accion.error && (accion.en === "estado" || (enCurso && accion.en?.startsWith("escena-"))) && <p role="alert" className="error">{accion.error}</p>}
            </section>
          )}
          {v.boceto && <BocetoAnimado v={v} />}
          {v.videoKey && (
            <>
              <video key={v.videoKey} className="vid-final" controls playsInline preload="metadata" src={`/api/files/${v.videoKey}`} aria-label={`Video de ${brief.marca}`} />
              <a className="btn primary" download href={enlaceDescarga(v, angulo, v.creado.slice(0, 10))}>Descargar video</a>
              <Avisos avisos={v.avisos} />
            </>
          )}
        </div>

        <div className="vid-resto">
          {porAprobar && (
            <Aprobacion v={v} ref={estado} ocupado={accion.activa} error={errorDe("aprobar") ?? errorDe("estado")}
              alAprobar={(calidad) => void enviar("aprobar", "/aprobar", { calidad })} alCancelar={() => void enviar("estado", "/cancelar")} />
          )}
          {guion ? (
            <>
              <section className="panel vid-anuncio" aria-labelledby="anuncio">
                <h2 id="anuncio">Texto para tu anuncio</h2>
                {guion.copy.titulo.trim() && <Copiable nombre="Título" texto={guion.copy.titulo} />}
                {v.textoAnuncio && <Copiable nombre="Texto principal" texto={v.textoAnuncio} />}
                {guion.copy.mensajePrecargado.trim() && <Copiable nombre="Mensaje con el que te escriben" texto={guion.copy.mensajePrecargado} />}
              </section>
              <section aria-labelledby="guion">
                <h2 id="guion">Guion</h2>
                <p className="muted">{editable && v.boceto ? "Cámbialo ahora: todavía no se ha pagado ningún clip. Después de cada cambio se vuelve a montar el borrador."
                    : editable ? "Al cambiar una escena solo se rehace lo que depende de ella. El video actual sigue disponible hasta que el nuevo esté listo."
                  : v.videoKey ? "Podrás hacer más cambios cuando termine el que está en marcha." : v.boceto ? "Podrás hacer más cambios cuando el borrador esté montado otra vez." : "Podrás cambiar las escenas cuando el video esté listo."}</p>
                <ol className="vid-escenas">
                  {guion.escenas.map((e) => {
                    const piezas = v.escenas.find((x) => x.numero === e.numero);
                    return (
                      <Escena key={e.numero} e={e} ruta={`/videos/${id}/escenas/${e.numero}`} alDesactualizado={recargar} imagenKey={piezas?.imagenKey} clipKey={piezas?.clipKey} cantado={v.cantado} sinClips={!!v.boceto} editable={editable} ocupado={accion.activa} error={errorDe(`escena-${e.numero}`)}
                        alCambiar={(cambio) => enviar(`escena-${e.numero}`, `/escenas/${e.numero}`, cambio, "PATCH")}
                        alRehacer={(que) => { accion.olvidar(); setPregunta({ que, numero: e.numero }); }} />
                    );
                  })}
                  <Cierre cierre={guion.cierre} brief={brief} sugerido={cat?.destinos.find((d) => d.id === brief.destino)?.descripcion ?? guion.cierre.llamado} ruta={`/videos/${id}/cierre`} cantado={v.cantado}
                    editable={editable} ocupado={accion.activa} error={errorDe("cierre")} alCambiar={(cambio) => enviar("cierre", "/cierre", cambio, "PATCH")} alDesactualizado={recargar} />
                </ol>
              </section>
            </>
          ) : <p className="muted">{enCurso ? "El guion aparecerá aquí en cuanto esté escrito." : "Este video todavía no tiene guion."}</p>}
          {!porAprobar && <UsoMotores grupo={id} motor={v.motor} refrescar={`${v.estado} ${v.progreso} ${v.videoKey}`} />}
          <button type="button" className="vid-borrar" disabled={accion.activa} onClick={() => { accion.olvidar(); setPregunta({ que: "borrar" }); }}>Borrar este video</button>
        </div>
      </div>

      {pregunta && (pregunta.que === "borrar" ? (
        <Confirmar titulo="¿Borrar este video?" boton="Borrar video" ocupado={accion.activa} error={errorDe("borrar")} alCerrar={() => setPregunta(undefined)} alConfirmar={() => void borrar()}>
          <p>Se borran el video, sus imágenes, clips y voces. No se puede recuperar.{enCurso && " También se detiene lo que está en marcha."}</p>
        </Confirmar>
      ) : pregunta.que === "reintentar" ? (
        <ConfirmarReintento id={id} cancelado={v.estado === "cancelado"} ocupado={accion.activa} error={errorDe("reintentar")}
          alCerrar={() => setPregunta(undefined)} alConfirmar={() => void enviar("reintentar", "/reintentar")} />
      ) : rehacer && (
        <Confirmar titulo={rehacer.que === "imagen" ? `¿Crear otra imagen para la escena ${rehacer.numero}?` : `¿Crear otro clip para la escena ${rehacer.numero}?`}
          boton={v.boceto ? "Crear imagen" : rehacer.que === "imagen" ? "Crear imagen y clip" : "Crear clip"} ocupado={accion.activa} espera={calculando} error={errorDe("rehacer") ?? sinEstimar} alCerrar={() => setPregunta(undefined)}
          alConfirmar={() => void enviar("rehacer", `/escenas/${rehacer.numero}/rehacer`, { que: rehacer.que })}>
          <p>{v.boceto ? "Con ella se vuelve a montar el borrador animado." : rehacer.que === "imagen" ? "También se anima de nuevo, porque el clip sale de la imagen." : "Se anima otra vez la misma imagen."}</p>
          <div role="status">
            {estimacion ? explicar(estimacion, rehacer.numero, { imagen: rehacer.que === "imagen", voz: false }).map((t) => <p key={t}>{t}</p>) : calculando && <p>Calculando qué hay que rehacer…</p>}
          </div>
          <p>{v.boceto ? "El borrador actual sigue disponible hasta que el nuevo esté listo." : "El video actual sigue disponible hasta que el nuevo esté listo."}</p>
        </Confirmar>
      ))}
    </div>
  );
}
