import { useState, type FormEvent } from "react";
import type { Estrategia, Idea, Supuesto } from "../../server/v2/projects/tipos.ts";
import { Campo } from "../v1/campos.tsx";
import type { PropsPaso } from "./comun.ts";
import { Pie, Repetir } from "./Pie.tsx";

type C = PropsPaso<"estrategia">;
const LISTAS = [
  ["dolores", "Lo que le molesta", "Molestia"], ["deseos", "Lo que quiere", "Deseo"], ["objeciones", "Por qué dudaría", "Duda"],
] as const;
const MAX_IDEAS = 16;

export function PasoEstrategia(c: C) {
  const e = c.paso.datos;
  if (!e) return null;
  const dudas = e.supuestos.filter((s) => s.estado === "sin_confirmar").length;
  return (
    <>
      <p className="muted">Son las razones que usarán los ángulos y los guiones. Corrige lo que no encaje con tus clientes.</p>
      {e.supuestos.length > 0 && (
        <section className="panel v2-supuestos" aria-labelledby="supuestos">
          <h3 id="supuestos">Lo que la IA supuso</h3>
          <p className="muted" role="status">{dudas ? `Tu ficha no lo decía. ${dudas === 1 ? "Queda 1 por responder" : `Quedan ${dudas} por responder`}: lo que no confirmes no se dirá en los videos.` : "Ya respondiste todo."}</p>
          <ul>{e.supuestos.map((s) => <FilaSupuesto key={s.id} s={s} c={c} />)}</ul>
        </section>
      )}
      <div className="v2-ideas">
        {LISTAS.map(([clave, titulo, singular]) => <Lista key={clave} c={c} e={e} clave={clave} titulo={titulo} singular={singular} />)}
        <Mecanismo c={c} e={e} />
      </div>
      <Repetir c={c} texto="Pedir otra estrategia" />
      <Pie c={c} />
    </>
  );
}

const RESPUESTA = { confirmado: "Es cierto", corregido: "Corregir", descartado: "No es así" } as const;
const RESPONDIDO: Record<Supuesto["estado"], string> = { sin_confirmar: "Sin confirmar", confirmado: "Es cierto", corregido: "Corregido", descartado: "No es así" };
function FilaSupuesto({ s, c }: { s: Supuesto; c: C }) {
  const clave = `estrategia.supuesto-${s.id}`, borrador = c.bor.de<string>(clave), en = `supuesto-${s.id}`;
  const responder = (estado: Supuesto["estado"], correccion?: string) =>
    c.hacer(en, () => c.llamar("/pasos/estrategia", { version: c.paso.version, cambio: { supuesto: { id: s.id, estado, ...(correccion && { correccion }) } } }, "PUT"));
  async function corregir(ev: FormEvent) {
    ev.preventDefault();
    if (borrador?.trim() && await responder("corregido", borrador.trim())) c.bor.poner(clave, undefined);
  }
  const error = c.error(en);
  return (
    <li>
      <p>{s.estado === "corregido" || s.estado === "descartado" ? <s>{s.texto}</s> : s.texto}{s.correccion && <> <strong>{s.correccion}</strong></>}</p>
      {borrador !== undefined && c.editable ? (
        <form className="v1-edicion" noValidate onSubmit={(ev) => void corregir(ev)}>
          <Campo id={`c-${s.id}`} etiqueta="Qué es lo correcto" valor={borrador} max={500} autoFocus alCambiar={(v) => c.bor.poner(clave, v)} />
          <div className="row"><button className="primary" disabled={c.ocupado || !borrador.trim()}>Guardar</button><button type="button" onClick={() => c.bor.poner(clave, undefined)}>Descartar</button></div>
        </form>
      ) : c.editable ? (
        <div className="row" role="group" aria-label={s.texto}>
          {(Object.keys(RESPUESTA) as (keyof typeof RESPUESTA)[]).map((estado) => (
            <button key={estado} type="button" data-editar={estado === "corregido" ? clave : undefined} aria-pressed={s.estado === estado} disabled={c.ocupado}
              onClick={() => { if (estado === "corregido") c.bor.poner(clave, s.correccion ?? s.texto); else void responder(s.estado === estado ? "sin_confirmar" : estado); }}>{RESPUESTA[estado]}</button>
          ))}
        </div>
      ) : <p className="muted">{RESPONDIDO[s.estado]}</p>}
      {error && <p role="alert" className="error">{error}</p>}
    </li>
  );
}

/** Una idea que se apoya en algo sin confirmar no llega a los guiones. */
function Nota({ idea, e }: { idea: Idea; e: Estrategia }) {
  const flojos = idea.supuestos.filter((id) => e.supuestos.find((s) => s.id === id)?.estado !== "confirmado").length;
  return flojos ? <small className="muted"> No se usa: depende de algo sin confirmar.</small> : null;
}

interface Borrador { id?: string; texto: string }
function Lista({ c, e, clave, titulo, singular }: { c: C; e: Estrategia; clave: (typeof LISTAS)[number][0]; titulo: string; singular: string }) {
  const id = `estrategia.${clave}`, borrador = c.bor.de<Borrador[]>(id), error = c.error(clave);
  const [enfocar, setEnfocar] = useState(0);
  const poner = (f: (a: Borrador[]) => Borrador[]) => c.bor.poner<Borrador[]>(id, (a) => f(a ?? []));
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    const lista = borrador!.filter((i) => i.texto.trim());
    if (await c.hacer(clave, () => c.llamar("/pasos/estrategia", { version: c.paso.version, cambio: { [clave]: lista } }, "PUT"))) c.bor.poner(id, undefined);
  }
  return (
    <section className="panel v2-idea" aria-labelledby={clave}>
      <h3 id={clave}>{titulo}</h3>
      {borrador && c.editable ? (
        <form className="v1-edicion" noValidate onSubmit={(ev) => void guardar(ev)}>
          {borrador.map((b, i) => (
            <div key={b.id ?? `n${i}`} className="v2-linea">
              <Campo id={`${clave}-${i}`} etiqueta={`${singular} ${i + 1}`} filas={2} max={500} valor={b.texto} autoFocus={i === enfocar} alCambiar={(texto) => poner((a) => a.map((x, j) => (j === i ? { ...x, texto } : x)))} />
              <button type="button" aria-label={`Quitar ${singular.toLowerCase()} ${i + 1}`} onClick={() => poner((a) => a.filter((_, j) => j !== i))}>Quitar</button>
            </div>
          ))}
          {error && <p role="alert" className="error">{error}</p>}
          <div className="row">
            <button className="primary" disabled={c.ocupado}>Guardar</button>
            <button type="button" disabled={borrador.length >= MAX_IDEAS} onClick={() => { setEnfocar(borrador.length); poner((a) => [...a, { texto: "" }]); }}>Agregar</button>
            <button type="button" onClick={() => c.bor.poner(id, undefined)}>Descartar</button>
          </div>
        </form>
      ) : (
        <>
          {e[clave].length ? <ul>{e[clave].map((i) => <li key={i.id}>{i.texto}<Nota idea={i} e={e} /></li>)}</ul> : <p className="muted">Sin ideas todavía.</p>}
          {c.editable && <button type="button" data-editar={id} aria-label={`Editar: ${titulo}`} onClick={() => { setEnfocar(0); c.bor.poner(id, e[clave].length ? e[clave].map(({ id, texto }) => ({ id, texto })) : [{ texto: "" }]); }}>Editar</button>}
        </>
      )}
    </section>
  );
}

function Mecanismo({ c, e }: { c: C; e: Estrategia }) {
  const id = "estrategia.mecanismo", borrador = c.bor.de<{ problema: string; solucion: string }>(id), error = c.error("mecanismo");
  const { problema, solucion } = e.mecanismo;
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (await c.hacer("mecanismo", () => c.llamar("/pasos/estrategia", { version: c.paso.version, cambio: { mecanismo: borrador } }, "PUT"))) c.bor.poner(id, undefined);
  }
  return (
    <section className="panel v2-idea" aria-labelledby="mecanismo">
      <h3 id="mecanismo">Por qué funciona</h3>
      {borrador && c.editable ? (
        <form className="v1-edicion" noValidate onSubmit={(ev) => void guardar(ev)}>
          <Campo id="m-problema" etiqueta="Por qué le sigue pasando" filas={3} max={500} opcional autoFocus valor={borrador.problema} alCambiar={(problema) => c.bor.poner(id, { ...borrador, problema })} />
          <Campo id="m-solucion" etiqueta="Por qué tu producto lo resuelve" filas={3} max={500} opcional valor={borrador.solucion} alCambiar={(solucion) => c.bor.poner(id, { ...borrador, solucion })} />
          {error && <p role="alert" className="error">{error}</p>}
          <div className="row"><button className="primary" disabled={c.ocupado}>Guardar</button><button type="button" onClick={() => c.bor.poner(id, undefined)}>Descartar</button></div>
        </form>
      ) : (
        <>
          <dl className="vid-guion">
            <div><dt>Por qué le sigue pasando</dt><dd>{problema.texto || "Sin definir"}<Nota idea={problema} e={e} /></dd></div>
            <div><dt>Por qué tu producto lo resuelve</dt><dd>{solucion.texto || "Sin definir"}<Nota idea={solucion} e={e} /></dd></div>
          </dl>
          {c.editable && <button type="button" data-editar={id} aria-label="Editar: Por qué funciona" onClick={() => c.bor.poner(id, { problema: problema.texto, solucion: solucion.texto })}>Editar</button>}
        </>
      )}
    </section>
  );
}
