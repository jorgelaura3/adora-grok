import { useEffect } from "react";
import type { VistaVideoProyecto } from "../../server/v2/production/tipos.ts";
import type { EstiloEdicion, VistaEdicion } from "../../server/v2/styles/servicio.ts";
import { api } from "../api.ts";
import { useAccion, useSeguir } from "../v1/seguir.ts";
import { useCarga } from "./comun.ts";

interface Ediciones { ediciones: VistaEdicion[] }
const enMarcha = (e: VistaEdicion) => e.estado === "pendiente" || e.estado === "corriendo";

/** Cambia el estilo de un video terminado, o vuelve a una edición anterior. */
export function Estilos({ proyecto, v, aprobado, ocupado, alCambiar }: { proyecto: string; v: VistaVideoProyecto; aprobado: boolean; ocupado: boolean; alCambiar(): void }) {
  const ruta = `/proyectos/${proyecto}/produccion/${v.guionId}`, id = `estilo-${v.guionId}`;
  const estilos = useCarga<{ estilos: EstiloEdicion[] }>("/estilos");
  const { datos, aviso, poner, recargar } = useSeguir(ruta, (signal) => api<Ediciones>(`${ruta}/ediciones`, { signal }), (d) => d.ediciones.some(enMarcha));
  const accion = useAccion();
  const aLaVista = v.versiones.map((x) => x.key).join();
  useEffect(recargar, [aLaVista]);
  const ediciones = datos?.ediciones ?? [], actuales = ediciones.filter((e) => e.actual), haciendo = ediciones.filter(enMarcha);
  // La edición nueva reemplaza al video cuando termina: hay que volver a leerlo.
  const vigente = actuales.map((e) => e.key).join();
  useEffect(() => { if (vigente && vigente !== aLaVista) alCambiar(); }, [vigente]);

  const pedir = (en: string, resto: string, body?: unknown) => accion.hacer(en, async () => {
    const d = await api<Ediciones>(`${ruta}${resto}`, { method: "POST", body });
    poner(() => d);
  });
  const lista = estilos.datos?.estilos ?? [], nombre = (e: string) => lista.find((x) => x.id === e)?.nombre ?? e;
  const error = estilos.error ?? aviso ?? accion.error;
  const quieto = ocupado || accion.activa;
  const fallida = !haciendo.length ? ediciones.findLast((e) => !e.actual && !e.key && e.estado === "fallido") : undefined;
  const anteriores = ediciones.filter((e) => e.key && !e.actual).reverse();
  return (
    <section className="panel v2-estilos" aria-labelledby={id}>
      <h4 id={id}>Estilo de edición</h4>
      <p className="muted">Cambia los subtítulos, el movimiento y la tarjeta final. No gasta ejecuciones ni dinero: usa los mismos clips y voces.{aprobado && " Tendrás que aprobar otra vez."}</p>
      <div className="v2-lista-estilos" role="group" aria-labelledby={id}>
        {lista.map((x) => {
          const actual = actuales.length > 0 && actuales.every((e) => e.estilo === x.id);
          return <button key={x.id} type="button" aria-pressed={actual} disabled={quieto || haciendo.length > 0 || !datos} onClick={() => { if (!actual) void pedir("reeditar", "/reeditar", { estilo: x.id }); }}><strong>{x.nombre}</strong><small className="muted">{x.descripcion}</small></button>;
        })}
      </div>
      {haciendo.map((e) => (
        <div key={e.id} className="v2-marcha">
          <p role="status">Montando el estilo {nombre(e.estilo)}. El video actual sigue disponible.</p>
          <progress max={1} value={e.progreso} aria-label={`Montaje: ${nombre(e.estilo)}`} />
          <button type="button" disabled={accion.activa} onClick={() => void pedir("cancelar", `/ediciones/${e.id}/cancelar`)}>Cancelar el cambio</button>
        </div>
      ))}
      {fallida && (
        <div role="alert" className="v2-fallo">
          <p className="error">No se pudo montar el estilo {nombre(fallida.estilo)}. {fallida.error}</p>
          <button type="button" disabled={quieto} onClick={() => void pedir("reeditar", "/reeditar", { estilo: fallida.estilo, version: fallida.version })}>Intentar otra vez</button>
        </div>
      )}
      {error && <p role="alert" className="error">{error}</p>}
      {anteriores.length > 0 && (
        <details className="v1-revisar">
          <summary>{anteriores.length === 1 ? "1 edición anterior" : `${anteriores.length} ediciones anteriores`}</summary>
          <ul className="v2-anteriores">
            {anteriores.map((e) => {
              const cual = `${nombre(e.estilo)}${v.versiones.length > 1 ? `, ${e.version}` : ""}, ${new Date(e.creado).toLocaleString("es", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`;
              return (
                <li key={e.id}>
                  <span>{cual}</span>
                  <a href={`/api/files/${e.key}`} target="_blank" rel="noreferrer" aria-label={`Ver ${cual}`}>Ver</a>
                  <button type="button" disabled={quieto || haciendo.length > 0} aria-label={`Volver a ${cual}`} onClick={() => void pedir("usar", `/ediciones/${e.id}/usar`)}>Volver a esta</button>
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </section>
  );
}
