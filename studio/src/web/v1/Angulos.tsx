import { useState } from "react";
import type { Catalogo } from "../../shared/catalog.ts";
import { desactualizado, elegidas, negocioDe, type AnguloEditable } from "./borrador.ts";
import { Campo, MensajeError, type PropsPaso } from "./campos.tsx";

export interface EstadoIdeas { cargando: boolean; error: string | null; avisos: string[]; sinConexion: boolean; pedir(tematica?: string): void }

export function PasoAngulos({ b, cambiar, errores, cat, ideas }: PropsPaso & { cat: Catalogo; ideas: EstadoIdeas }) {
  const temas = elegidas(b, cat);
  const [tema, setTema] = useState(temas[0]?.id);
  // Al recargar, un ángulo a medio escribir vuelve a abrirse.
  const [abiertos, setAbiertos] = useState(() => new Set(b.angulos.filter((a) => !a.gancho.trim()).map((a) => a.id)));
  const [enfocar, setEnfocar] = useState<string>();
  const abrir = (id: string, si: boolean) => setAbiertos((s) => { const n = new Set(s); if (si) n.add(id); else n.delete(id); return n; });
  const editar = (id: string, parte: Partial<AnguloEditable>) =>
    cambiar((a) => ({ angulos: a.angulos.map((x) => (x.id === id ? { ...x, ...parte } : x)) }));
  const agregar = () => {
    const id = crypto.randomUUID();
    cambiar((a) => ({ angulos: [...a.angulos, { id, elegido: true, nombre: "", gancho: "", motivacion: "", situacion: "" }] }));
    abrir(id, true);
    setEnfocar(id);
  };
  const cuantos = b.angulos.filter((a) => a.elegido).length;
  const viejos = b.angulos.filter((a) => desactualizado(a, b)).length;

  return (
    <>
      <p className="muted">
        Un ángulo es la razón por la que alguien se detiene a mirar. Cada ángulo que marques será un video{temas.length > 1 && ` en cada una de tus ${temas.length} temáticas`}.
      </p>
      {ideas.error && (
        <div role="alert" className="panel v1-fallo">
          <p><strong>No se pudieron preparar los ángulos.</strong> {ideas.error}</p>
          <button type="button" onClick={() => ideas.pedir(tema)}>Intentar otra vez</button>
        </div>
      )}
      {viejos > 0 && !ideas.cargando && (
        <div role="status" className="panel v1-cambio">
          <p><strong>Cambiaste los datos de tu negocio.</strong> {viejos === 1 ? "Un ángulo se pensó" : `${viejos} ángulos se pensaron`} para los datos anteriores.</p>
          <div className="row">
            <button type="button" onClick={() => ideas.pedir(tema)}>Pedir ideas nuevas</button>
            <button type="button" onClick={() => cambiar((x) => ({ angulos: x.angulos.map((a) => (desactualizado(a, x) ? { ...a, para: negocioDe(x) } : a)) }))}>Todavía sirven</button>
          </div>
        </div>
      )}
      {ideas.avisos.map((t) => <p key={t} className="muted">{t}</p>)}
      <p role="status" className="muted">
        {ideas.cargando && ideas.sinConexion ? "No hay conexión con el servidor. Tu pedido de ideas sigue en espera y aparecerá aquí cuando vuelva." : ideas.cargando ? "Pensando ángulos para tu negocio. Suele tardar menos de un minuto; puedes ir escribiendo el tuyo."
          : b.angulos.length ? `${cuantos} de ${b.angulos.length} marcados.` : ""}
      </p>
      <ul className="v1-lista" aria-busy={ideas.cargando}>
        {b.angulos.map((a, i) => {
          const nombre = a.nombre || a.gancho || `Ángulo ${i + 1}`;
          const abierto = abiertos.has(a.id) || !!errores[`gancho-${a.id}`];
          return (
            <li key={a.id} className="panel v1-angulo" data-elegido={a.elegido || undefined}>
              <label className="v1-check">
                <input type="checkbox" checked={a.elegido} onChange={(e) => editar(a.id, { elegido: e.target.checked })} />
                <span>{nombre}{desactualizado(a, b) && <small className="v1-viejo"> De tus datos anteriores</small>}</span>
              </label>
              {abierto ? (
                <div className="v1-edicion">
                  <Campo id={`gancho-${a.id}`} etiqueta="Frase inicial" valor={a.gancho} max={300} error={errores[`gancho-${a.id}`]}
                    alCambiar={(gancho) => editar(a.id, { gancho })} autoFocus={enfocar === a.id} />
                  <Campo id={`nombre-${a.id}`} etiqueta="Nombre" opcional valor={a.nombre} max={100} alCambiar={(nombre) => editar(a.id, { nombre })} />
                  <Campo id={`motivacion-${a.id}`} etiqueta="Qué mueve a la persona" opcional filas={2} valor={a.motivacion} max={300} alCambiar={(motivacion) => editar(a.id, { motivacion })} />
                  <Campo id={`situacion-${a.id}`} etiqueta="Dónde ocurre" opcional filas={2} valor={a.situacion} max={300} alCambiar={(situacion) => editar(a.id, { situacion })} />
                  <div className="row">
                    <button type="button" onClick={() => abrir(a.id, false)} disabled={!a.gancho.trim()}>Listo</button>
                    <button type="button" onClick={() => cambiar((x) => ({ angulos: x.angulos.filter((y) => y.id !== a.id) }))}>Quitar ángulo</button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="v1-gancho">«{a.gancho}»</p>
                  {a.motivacion && <p className="muted">{a.motivacion}</p>}
                  {a.situacion && <p className="muted">{a.situacion}</p>}
                  <button type="button" aria-label={`Editar ${nombre}`} onClick={() => { setEnfocar(a.id); abrir(a.id, true); }}>Editar</button>
                </>
              )}
            </li>
          );
        })}
        {ideas.cargando && Array.from({ length: Math.max(1, 5 - b.angulos.length) }, (_, i) => <li key={`e${i}`} className="panel v1-espera" aria-hidden="true" />)}
      </ul>
      <MensajeError id="angulos" texto={errores.angulos} />
      <div className="row v1-acciones">
        {temas.length > 1 && (
          <label className="v1-enlinea">Ideas pensadas para
            <select value={tema} onChange={(e) => setTema(e.target.value)}>{temas.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}</select>
          </label>
        )}
        <button type="button" disabled={ideas.cargando} onClick={() => ideas.pedir(tema)}>
          {!b.angulos.length ? "Pedir ideas" : cuantos ? "Cambiar los no marcados" : "Pedir otros"}
        </button>
        <button type="button" onClick={agregar}>Escribir el mío</button>
      </div>
    </>
  );
}
