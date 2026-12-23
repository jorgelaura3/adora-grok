import { useEffect, useState } from "react";
import type { EstimacionProyecto, VistaProduccion, VistaVideoProyecto } from "../../server/v2/production/tipos.ts";
import { api, ApiError } from "../api.ts";
import { useSeguir } from "../v1/seguir.ts";
import { Avisos } from "../v1/video.tsx";
import { Confirmar, Copiable } from "../videos/partes.tsx";
import { pasoDe, useCarga, type PropsPaso } from "./comun.ts";
import { Estilos } from "./Estilos.tsx";
import { Pie } from "./Pie.tsx";

type C = PropsPaso<"produccion">;
const cuantos = (n: number) => `${n} ${n === 1 ? "video" : "videos"}`;

export function PasoProduccion(c: C) {
  const { p, paso } = c, base = `/proyectos/${p.id}/produccion`;
  const alDia = p.pasos.slice(0, p.pasos.findIndex((x) => x.id === "produccion")).every((x) => x.estado === "aprobado");
  const { datos, aviso, recargar, poner } = useSeguir(p.id, (signal) => api<VistaProduccion>(base, { signal }), (v) => v.videos.some((x) => x.estado === "produciendo"));
  // El proyecto y sus videos se consultan aparte: cuando uno cambia, el otro se pone al día.
  useEffect(recargar, [paso.estado, paso.version]);
  const produciendo = !!datos?.videos.some((v) => v.estado === "produciendo"), enMarcha = paso.estado === "generando" || produciendo;
  useEffect(() => { if (datos && !produciendo) c.recargar(); }, [produciendo]);
  const [otraVez, setOtraVez] = useState(false);

  const producir = (desde?: number) => c.hacer("producir", async () => { await c.llamar("/pasos/produccion/ejecutar", desde === undefined ? {} : { desde }); recargar(); setOtraVez(false); });
  /** Acciones que responden con el estado de los videos. */
  const pedir = (en: string, ruta: string, body?: unknown) => c.hacer(en, async () => {
    const v = await api<VistaProduccion>(`${base}${ruta}`, { method: "POST", body }).catch((e) => { if (e instanceof ApiError && e.status === 409) recargar(); throw e; });
    poner(() => v);
    c.recargar();
  });
  const guiones = pasoDe(p, "guiones")?.datos?.guiones ?? [];
  const videos = datos?.videos ?? [];
  const porHacer = paso.estado === "pendiente" || paso.estado === "desactualizado";
  const detenidos = videos.some((v) => v.estado === "fallido" || v.estado === "cancelado");
  const listos = videos.filter((v) => v.versiones.length).length;
  const errorProducir = !otraVez && c.error("producir") && <p role="alert" className="error">{c.error("producir")}</p>;
  return (
    <>
      {aviso && <p role="alert" className="error">{aviso}</p>}
      {alDia && porHacer && (
        <section className="panel v2-cuanto" aria-labelledby="cuanto">
          <h3 id="cuanto">{videos.length ? "Actualizar los videos" : `Todo listo para producir ${cuantos(guiones.length)}`}</h3>
          <Cuanto p={p} />
          {videos.length > 0 && <p className="muted">Lo que no cambió se aprovecha, así que pueden ser menos.</p>}
          {errorProducir}
          <button type="button" className="primary" disabled={c.ocupado} onClick={() => void producir()}>{videos.length ? "Actualizar los videos" : `Producir ${cuantos(guiones.length)}`}</button>
        </section>
      )}
      {!datos && !aviso && <p role="status">Buscando tus videos…</p>}
      {videos.length > 0 && !porHacer && (
        <div className="row" role="group" aria-label="Producción">
          <p role="status">{enMarcha ? "Tus videos están en camino. Puedes cerrar esta página: la producción continúa." : `${listos} de ${videos.length} ${videos.length === 1 ? "listo" : "listos"}.`}</p>
          {enMarcha && <button type="button" disabled={c.ocupado} onClick={() => void pedir("cancelar", "/cancelar")}>Cancelar</button>}
        </div>
      )}
      {c.error("cancelar") && <p role="alert" className="error">{c.error("cancelar")}</p>}
      {videos.map((v, i) => <Video key={v.guionId} v={v} n={videos.length > 1 ? i + 1 : 0} c={c} alDia={alDia && paso.estado !== "desactualizado"} enMarcha={enMarcha} pedir={pedir} producir={() => producir()} alCambiar={() => { recargar(); c.recargar(); }} />)}
      {detenidos && !porHacer && errorProducir}
      {alDia && listos > 0 && !enMarcha && !porHacer && (
        <div className="row"><button type="button" disabled={c.ocupado} onClick={() => setOtraVez(true)}>Producir todo de nuevo</button></div>
      )}
      {otraVez && (
        <Confirmar titulo="¿Producir todo de nuevo?" boton="Producir de nuevo" ocupado={c.ocupado} error={c.error("producir")} alCerrar={() => setOtraVez(false)} alConfirmar={() => void producir(paso.version)}>
          <p>Se crean otra vez todas las imágenes, clips y voces. Para cambiar una sola escena, usa los botones de esa escena.</p>
          <Cuanto p={p} />
        </Confirmar>
      )}
      {alDia && listos > 0 && !enMarcha && <Pie c={c} texto={videos.length === 1 ? "Aprobar el video" : "Aprobar los videos"} />}
    </>
  );
}

/** Pedidos al motor que hará falta, por video. */
function Cuanto({ p }: Pick<C, "p">) {
  const { datos: e, error, reintentar } = useCarga<EstimacionProyecto>(`/proyectos/${p.id}/produccion/estimacion`, p.pasos.map((x) => x.version).join("."));
  if (error) return <div role="alert"><p className="error">No se pudo calcular cuánto usará. {error}</p><button type="button" onClick={reintentar}>Calcular otra vez</button></div>;
  if (!e) return <p role="status">Calculando cuántas ejecuciones usará…</p>;
  const rango = (min: number, max: number) => (min === max ? `${max}` : `entre ${min} y ${max}`);
  const completa = e.videos.every((v) => v.estimacion);
  return (
    <div className="v2-estimado">
      <p className="v1-total">{completa ? <>Usará <strong>{rango(e.minimo, e.maximo)} {e.maximo === 1 ? "ejecución" : "ejecuciones"}</strong> del motor de IA.</> : "Este formato no permite calcular cuántas ejecuciones usará."}</p>
      <ul className="v2-lista">
        {e.videos.map(({ guionId, titulo, estimacion: x }) => {
          const partes = x ? ([[x.imagenes, "imagen", "imágenes"], [x.clips, "clip", "clips"], [x.voces, "voz", "voces"], [x.revisiones, "revisión", "revisiones"]] as const).filter(([n]) => n).map(([n, uno, varios]) => `${n} ${n === 1 ? uno : varios}`) : [];
          return <li key={guionId}>{titulo}{partes.length > 0 && <span className="muted">: {partes.join(", ")}</span>}</li>;
        })}
      </ul>
      {completa && e.maximo > e.minimo && <p className="muted">El máximo es si hay que corregir imágenes o voces. Los reintentos por fallos se suman aparte.</p>}
    </div>
  );
}

const ETAPA = { imagenes: "Imágenes", clips: "Clips", voz: "Voz y música", montaje: "Montaje" } as const;
const nombreArchivo = (...x: string[]) => x.map((t) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")).filter(Boolean).join("-");

function Video({ v, n, c, alDia, enMarcha, pedir, producir, alCambiar }: {
  v: VistaVideoProyecto; n: number; c: C; alDia: boolean; enMarcha: boolean; pedir(en: string, ruta: string, body?: unknown): Promise<boolean>; producir(): Promise<boolean>; alCambiar(): void;
}) {
  const [pregunta, setPregunta] = useState<{ numero: number; que: "imagen" | "clip"; nombre: string }>();
  const { p, ocupado } = c, id = `video-${v.guionId}`, conVideo = v.versiones.length > 0;
  const guion = pasoDe(p, "guiones")?.datos?.guiones.find((g) => g.id === v.guionId)?.guion;
  const puede = alDia && conVideo && !enMarcha && v.rehacible;
  const en = `rehacer-${v.guionId}`, mal = v.estado === "fallido";
  const conArchivo = !!c.cat.formatos.find((f) => f.id === p.formato)?.archivo;
  return (
    <section className="v2-video" aria-labelledby={id}>
      <h3 id={id}>{n > 0 && `${n}. `}{v.titulo}</h3>
      <div className="vid-detalle">
        <div className="vid-principal">
          {v.estado === "produciendo" && (
            <div className="panel vid-marcha">
              <p className="v1-estado"><span>{conVideo ? "Haciendo el cambio" : "En producción"}</span><span>{Math.round(v.progreso * 100)} %</span></p>
              <progress max={1} value={v.progreso} aria-labelledby={id} />
              <ul className="v2-etapas">{(Object.keys(ETAPA) as (keyof typeof ETAPA)[]).filter((k) => v.etapas[k].total).map((k) => <li key={k}><span>{ETAPA[k]}</span><span>{v.etapas[k].hechas} de {v.etapas[k].total}</span></li>)}</ul>
              {conVideo && <p className="muted">Mientras tanto puedes ver y descargar el video anterior.</p>}
            </div>
          )}
          {(mal || v.estado === "cancelado") && (
            <div className="panel vid-marcha" data-mal={mal || undefined} role={mal ? "alert" : undefined}>
              <p className={mal ? "error" : undefined}><strong>{mal ? (conVideo ? "El último cambio no salió." : "No se pudo producir.") : "Cancelaste la producción."}</strong> {mal ? v.error : "Lo terminado se conserva."}</p>
              {conVideo && <p className="muted">El video anterior sigue disponible.</p>}
              {alDia && !enMarcha && <button type="button" className="primary" disabled={ocupado} onClick={() => void producir()}>{mal ? "Intentar otra vez" : "Continuar"}</button>}
              {mal && <button type="button" onClick={() => c.ir("guiones")}>Revisar el guion</button>}
              {mal && conArchivo && <button type="button" onClick={() => c.ir("datos")}>Revisar datos y archivos</button>}
            </div>
          )}
          {v.versiones.map((x) => (
            <div key={x.nombre} className="v2-version">
              {v.versiones.length > 1 && <h4>{x.nombre}</h4>}
              <video key={x.key} className="vid-final" controls playsInline preload="metadata" src={`/api/files/${x.key}`} aria-label={`${v.titulo}, ${x.nombre}`} />
              <a className="btn primary" download href={`/api/files/${x.key}?download=${encodeURIComponent(`${nombreArchivo(v.titulo || p.nombre, v.versiones.length > 1 ? x.nombre : "")}.mp4`)}`}
                aria-label={v.versiones.length > 1 || n ? `Descargar video: ${v.titulo}, ${x.nombre}` : undefined}>Descargar video</a>
            </div>
          ))}
          {conVideo && <Avisos avisos={[...new Set(v.versiones.flatMap((x) => x.avisos))]} />}
        </div>
        <div className="vid-resto">
          {conVideo && <Estilos proyecto={p.id} v={v} aprobado={c.paso.estado === "aprobado"} ocupado={enMarcha} alCambiar={alCambiar} />}
          {conVideo && guion && (
            <section className="panel vid-anuncio" aria-label="Texto para tu anuncio">
              <h4>Texto para tu anuncio</h4>
              {guion.copy.titulo.trim() && <Copiable nombre="Título" texto={guion.copy.titulo} />}
              {guion.copy.textoPrincipal.trim() && <Copiable nombre="Texto principal" texto={guion.copy.textoPrincipal} />}
              {guion.copy.mensajePrecargado.trim() && <Copiable nombre="Mensaje con el que te escriben" texto={guion.copy.mensajePrecargado} />}
            </section>
          )}
          <h4>Escenas</h4>
          {puede && <p className="muted">Puedes crear otra vez una escena que no te guste. Para cambiar lo que dice, edita el guion.</p>}
          <ul className="v2-piezas">
            {v.escenas.map((e) => {
              const nombre = e.nombre ?? `Escena ${e.numero}`;
              return (
                <li key={e.numero} className="panel">
                  <div className="vid-pieza">
                    {e.clipKey ? <video controls playsInline preload={e.imagenKey ? "none" : "metadata"} poster={e.imagenKey && `/api/files/${e.imagenKey}`} src={`/api/files/${e.clipKey}${e.imagenKey ? "" : "#t=0.1"}`} aria-label={`Clip: ${nombre}`} />
                      : e.imagenKey ? <img src={`/api/files/${e.imagenKey}`} alt={nombre} loading="lazy" /> : <span className="muted">{e.estado === "fallido" ? "No salió" : e.estado === "cancelado" ? "Detenida" : "En espera"}</span>}
                  </div>
                  <strong>{nombre}</strong>
                  {e.error && e.estado === "fallido" && <p className="error">{e.error}</p>}
                  {/* Sin imagen propia, la escena sale de la grabación de la persona y no se genera. */}
                  {puede && e.imagenKey && (
                    <div className="row">
                      {(["imagen", "clip"] as const).map((que) => <button key={que} type="button" aria-label={`${que === "imagen" ? "Otra imagen" : "Otro clip"}: ${nombre}`} disabled={ocupado} onClick={() => setPregunta({ numero: e.numero, que, nombre })}>{que === "imagen" ? "Otra imagen" : "Otro clip"}</button>)}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      {pregunta && (
        <Confirmar titulo={pregunta.que === "imagen" ? `¿Crear otra imagen? ${pregunta.nombre}` : `¿Crear otro clip? ${pregunta.nombre}`} boton={pregunta.que === "imagen" ? "Crear imagen y clip" : "Crear clip"}
          ocupado={ocupado} error={c.error(en)} alCerrar={() => setPregunta(undefined)}
          alConfirmar={() => void pedir(en, `/${v.guionId}/escenas/${pregunta.numero}/rehacer`, { que: pregunta.que }).then((bien) => { if (bien) setPregunta(undefined); })}>
          <p>{pregunta.que === "imagen" ? "También se anima de nuevo, porque el clip sale de la imagen. Son al menos 2 ejecuciones, más la revisión de la imagen." : "Se anima otra vez la misma imagen: 1 ejecución, o más si el clip no sale bien a la primera."}</p>
          <p>El video actual sigue disponible hasta que el nuevo esté listo. El nuevo sale con el estilo de edición de tus datos; cambiarlo después no gasta ejecuciones.</p>
        </Confirmar>
      )}
    </section>
  );
}
