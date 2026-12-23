import type { FormEvent } from "react";
import type { GuionProyecto } from "../../server/v2/projects/tipos.ts";
import type { Escena, Guion } from "../../shared/schemas.ts";
import { Campo } from "../v1/campos.tsx";
import { datosDe, mayuscula, pasoDe, type PropsPaso } from "./comun.ts";
import { Pie, Repetir } from "./Pie.tsx";

type C = PropsPaso<"guiones">;
interface Edicion { base: number; guion: Guion }

export function PasoGuiones(c: C) {
  const { paso, p } = c;
  const angulos = pasoDe(p, "angulos")?.datos;
  const nombre = (id: string) => angulos?.propuestos.find((a) => a.id === id)?.nombre ?? "Guion";
  const guiones = paso.datos?.guiones ?? [];
  // Los que se están escribiendo por primera vez, o no salieron.
  const faltan = (angulos?.elegidos ?? []).filter((id) => paso.partes[id] && !guiones.some((g) => g.id === id));
  return (
    <>
      {guiones.length > 0 && <p className="muted">Lee cada guion en voz alta. Puedes pedir un ajuste con tus palabras o cambiar el texto tú.</p>}
      {guiones.map((g, i) => <Uno key={g.id} c={c} g={g} n={guiones.length > 1 ? i + 1 : 0} angulo={nombre(g.id)} />)}
      {faltan.map((id) => <Parte key={id} titulo={nombre(id)} parte={paso.partes[id]!} />)}
      <Repetir c={c} texto={guiones.length > 1 ? "Escribir todos otra vez" : "Escribirlo otra vez"} aviso="Se escribe desde cero con los mismos ángulos. Se pierden los ajustes y cambios que hiciste en el texto actual." />
      {guiones.length > 0 && <Pie c={c} />}
    </>
  );
}

const Parte = ({ titulo, parte }: { titulo: string; parte: C["paso"]["partes"][string] }) => (
  <section className="panel v2-parte" aria-label={titulo}>
    <h3>{titulo}</h3>
    {parte.error ? <p className="error">No se pudo escribir. {parte.error}</p> : <progress max={1} value={parte.progreso} aria-label={`Escribiendo ${titulo}`} />}
  </section>
);

const segundos = (g: Guion) => { const fin = g.cierre.fin ?? g.escenas.at(-1)?.fin; return fin ? `, unos ${Math.round(fin)} s` : ""; };

function Uno({ c, g, n, angulo }: { c: C; g: GuionProyecto; n: number; angulo: string }) {
  const { paso, bor, p } = c, { guion } = g;
  const claveEd = `guiones.${g.id}.texto`, claveNota = `guiones.${g.id}.nota`;
  const edicion = bor.de<Edicion>(claveEd), nota = bor.de<string>(claveNota);
  const parte = paso.partes[g.id], id = `guion-${g.id}`, cual = n ? ` ${n}` : "";
  const dosVoces = c.cat.formatos.find((f) => f.id === datosDe(p).formato)?.personas === 2;
  async function ajustar(e: FormEvent) {
    e.preventDefault();
    if (nota?.trim() && await c.hacer(claveNota, () => c.llamar(`/guiones/${g.id}/ajustar`, { nota: nota.trim(), version: g.version }))) bor.poner(claveNota, undefined);
  }
  return (
    <section className="panel v2-guion" aria-labelledby={id} aria-busy={!!parte && !parte.error}>
      <h3 id={id} tabIndex={-1} data-parte={`guiones.${g.id}`}>{n > 0 && `${n}. `}{guion.titulo}</h3>
      <p className="muted">Ángulo: {angulo}. {guion.escenas.length} escenas{segundos(guion)}.</p>
      {parte && !parte.error && <><p role="status">Aplicando tu cambio…</p><progress max={1} value={parte.progreso} aria-label={`Cambio en ${guion.titulo}`} /></>}
      {parte?.error && <p className="error">El último cambio no salió. {parte.error}</p>}
      {edicion && c.editable ? <Editor c={c} g={g} ed={edicion} clave={claveEd} dosVoces={dosVoces} /> : (
        <>
          <Avisos avisos={g.avisos} />
          <ol className="v2-escenas">
            {guion.escenas.map((e) => (
              <li key={e.numero}>
                <strong>{e.numero}. {mayuscula(e.objetivo)}</strong>
                <dl className="vid-guion">
                  <div><dt>Se dice{e.voz && e.tipo === "dialogo" && ` (${e.hablante})`}</dt><dd>{e.voz || "Sin palabras"}</dd></div>
                  <div><dt>Se ve</dt><dd>{e.queSeVe}</dd></div>
                </dl>
              </li>
            ))}
            <li>
              <strong>Tarjeta final</strong>
              <dl className="vid-guion">
                {guion.cierre.voz && <div><dt>Se dice</dt><dd>{guion.cierre.voz}</dd></div>}
                <div><dt>Se lee</dt><dd>{[...new Set([guion.cierre.titular, guion.cierre.oferta, guion.cierre.detalle, guion.cierre.llamado])].filter(Boolean).map((t) => <span key={t}>{t}</span>)}</dd></div>
              </dl>
            </li>
          </ol>
          <details className="v1-revisar"><summary>Texto para la publicación</summary><p><strong>{guion.copy.titulo}</strong></p><p className="v2-lineas">{guion.copy.textoPrincipal}</p></details>
          {c.editable && (nota !== undefined && paso.estado !== "desactualizado" ? (
            <form className="v1-edicion" noValidate onSubmit={(e) => void ajustar(e)}>
              <Campo id={`${id}-nota`} etiqueta="Qué quieres cambiar" filas={3} max={1500} valor={nota} autoFocus ayuda="Por ejemplo: «Haz más corta la escena 2» o «No menciones a la familia»." alCambiar={(v) => bor.poner(claveNota, v)} />
              {c.error(claveNota) && <p role="alert" className="error">{c.error(claveNota)}</p>}
              <div className="row"><button className="primary" disabled={c.ocupado || !nota.trim()}>Pedir el ajuste</button><button type="button" onClick={() => bor.poner(claveNota, undefined)}>Descartar</button></div>
            </form>
          ) : (
            <div className="row">
              {/* Con un paso anterior cambiado, el servidor no acepta ajustes hasta escribirlo otra vez o aprobarlo. */}
              {paso.estado !== "desactualizado" ? <button type="button" data-editar={claveNota} aria-label={`Pedir un ajuste al guion${cual}`} onClick={() => bor.poner(claveNota, "")}>Pedir un ajuste</button>
                : nota !== undefined && <button type="button" onClick={() => bor.poner(claveNota, undefined)}>Descartar la nota sin enviar</button>}
              <button type="button" data-editar={claveEd} aria-label={`Editar el texto del guion${cual}`} onClick={() => bor.poner<Edicion>(claveEd, { base: g.version, guion })}>Editar el texto</button>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

const Avisos = ({ avisos }: { avisos: string[] }) => (avisos.length ? (
  <details className="v1-revisar" open={avisos.length <= 3}>
    <summary>{avisos.length === 1 ? "Un detalle para revisar" : `${avisos.length} detalles para revisar`}</summary>
    <ul>{avisos.map((t) => <li key={t}>{t}</li>)}</ul>
  </details>
) : null);

function Editor({ c, g, ed, clave, dosVoces }: { c: C; g: GuionProyecto; ed: Edicion; clave: string; dosVoces: boolean }) {
  const { guion } = ed, id = `ed-${g.id}`, error = c.error(clave);
  const poner = (f: (g: Guion) => Guion) => c.bor.poner<Edicion>(clave, (a) => ({ base: (a ?? ed).base, guion: f((a ?? ed).guion) }));
  const escena = (n: number, parte: Partial<Escena>) => poner((x) => ({ ...x, escenas: x.escenas.map((e) => (e.numero === n ? { ...e, ...parte } : e)) }));
  const cierre = (parte: Partial<Guion["cierre"]>) => poner((x) => ({ ...x, cierre: { ...x.cierre, ...parte } }));
  const copy = (parte: Partial<Guion["copy"]>) => poner((x) => ({ ...x, copy: { ...x.copy, ...parte } }));
  const vacio = !guion.titulo.trim() || !guion.cierre.titular.trim() || !guion.cierre.llamado.trim() || guion.escenas.some((e) => !e.queSeVe.trim() || (dosVoces && !!e.voz.trim() && !e.hablante.trim()));
  const pide = (t: string, texto: string) => (t.trim() ? undefined : texto);
  async function guardar(e: FormEvent) {
    e.preventDefault();
    if (!vacio && await c.hacer(clave, () => c.llamar("/pasos/guiones", { version: c.paso.version, cambio: { id: g.id, guion } }, "PUT"))) c.bor.poner(clave, undefined);
  }
  return (
    <form className="v1-edicion" noValidate onSubmit={(e) => void guardar(e)}>
      {ed.base !== g.version && <p role="status" className="error">Este guion cambió desde que empezaste a editarlo. Si guardas, queda tu texto; si descartas, el más reciente.</p>}
      <Campo id={`${id}-titulo`} etiqueta="Título" valor={guion.titulo} max={200} error={pide(guion.titulo, "Escribe un título.")} autoFocus alCambiar={(titulo) => poner((x) => ({ ...x, titulo }))} />
      {guion.escenas.map((e) => (
        <fieldset key={e.numero} className="v1-grupo v2-escena">
          <legend>Escena {e.numero}</legend>
          {dosVoces && <Campo id={`${id}-${e.numero}-quien`} etiqueta="Quién habla" valor={e.hablante} max={60} opcional={!e.voz.trim()} error={e.voz.trim() ? pide(e.hablante, "Escribe quién habla.") : undefined} alCambiar={(hablante) => escena(e.numero, { hablante })} />}
          <Campo id={`${id}-${e.numero}-voz`} etiqueta="Qué se dice" filas={2} max={900} opcional valor={e.voz} alCambiar={(voz) => escena(e.numero, { voz })} />
          <Campo id={`${id}-${e.numero}-ve`} etiqueta="Qué se ve" filas={3} max={2000} valor={e.queSeVe} error={pide(e.queSeVe, "Describe lo que se ve.")} alCambiar={(queSeVe) => escena(e.numero, { queSeVe })} />
        </fieldset>
      ))}
      <fieldset className="v1-grupo v2-escena">
        <legend>Tarjeta final</legend>
        <Campo id={`${id}-cv`} etiqueta="Qué se dice al final" filas={2} max={500} opcional valor={guion.cierre.voz} alCambiar={(voz) => cierre({ voz })} />
        <Campo id={`${id}-ct`} etiqueta="Titular" max={120} valor={guion.cierre.titular} error={pide(guion.cierre.titular, "Escribe el titular.")} alCambiar={(titular) => cierre({ titular })} />
        <Campo id={`${id}-co`} etiqueta="Oferta" max={300} opcional valor={guion.cierre.oferta} alCambiar={(oferta) => cierre({ oferta })} />
        <Campo id={`${id}-cd`} etiqueta="Detalle" max={200} opcional valor={guion.cierre.detalle} alCambiar={(detalle) => cierre({ detalle })} />
        <Campo id={`${id}-cl`} etiqueta="Botón" max={80} valor={guion.cierre.llamado} error={pide(guion.cierre.llamado, "Escribe qué dice el botón.")} alCambiar={(llamado) => cierre({ llamado })} />
      </fieldset>
      <fieldset className="v1-grupo v2-escena">
        <legend>Texto para la publicación</legend>
        <Campo id={`${id}-pt`} etiqueta="Título de la publicación" max={200} opcional valor={guion.copy.titulo} alCambiar={(titulo) => copy({ titulo })} />
        <Campo id={`${id}-pp`} etiqueta="Texto principal" filas={5} max={2500} opcional valor={guion.copy.textoPrincipal} alCambiar={(textoPrincipal) => copy({ textoPrincipal })} />
      </fieldset>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="row"><button className="primary" disabled={c.ocupado || vacio}>Guardar cambios</button><button type="button" onClick={() => c.bor.poner(clave, undefined)}>Descartar</button></div>
    </form>
  );
}
