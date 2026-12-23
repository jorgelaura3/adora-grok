import type { FormEvent } from "react";
import type { AnguloProyecto } from "../../server/v2/projects/tipos.ts";
import type { Angulo } from "../../shared/schemas.ts";
import { Campo } from "../v1/campos.tsx";
import { pasoDe, type PropsPaso } from "./comun.ts";
import { Pie, Repetir } from "./Pie.tsx";

type C = PropsPaso<"angulos">;
const MAX = 3, NUEVO = "angulos.nuevo";
const VACIO: Angulo = { nombre: "", gancho: "", motivacion: "", situacion: "" };

export function PasoAngulos(c: C) {
  const { paso, bor } = c, datos = paso.datos;
  if (!datos) return null;
  const { propuestos } = datos;
  // Lo marcado se guarda al aprobar o al pedir más; mientras tanto vive en el borrador.
  const marcados = (bor.de<string[]>("elegidos") ?? datos.elegidos).filter((id) => propuestos.some((a) => a.id === id));
  const elegidos = c.editable ? marcados : datos.elegidos;
  const guardar = async () => {
    const v = await c.llamar("/pasos/angulos", { version: paso.version, cambio: { elegidos } }, "PUT");
    bor.poner("elegidos", undefined);
    return v;
  };
  /** Con id cambia ese ángulo; sin él agrega uno y lo marca si hay lugar. */
  const guardarAngulo = async (clave: string, a: Angulo, id?: string) => {
    const bien = await c.hacer(clave, async () => {
      const v = await c.llamar("/pasos/angulos", { version: paso.version, cambio: { angulo: { ...a, nombre: a.nombre.trim() || a.gancho.trim().slice(0, 60), ...(id && { id }) } } }, "PUT");
      const nuevo = pasoDe(v, "angulos")!.datos!.propuestos.find((x) => !propuestos.some((y) => y.id === x.id));
      if (nuevo && elegidos.length < MAX) bor.poner("elegidos", [...elegidos, nuevo.id]);
    });
    if (bien) bor.poner(clave, undefined);
  };
  const lleno = elegidos.length >= MAX;
  return (
    <>
      <p className="muted">Un ángulo es la razón por la que alguien se detiene a mirar. Cada uno que marques será un video; puedes elegir hasta {MAX}.</p>
      <p role="status" className="muted">{elegidos.length ? `${elegidos.length} de ${MAX} elegidos.` : "Todavía no eliges ninguno."}{c.editable && lleno && " Para cambiar, desmarca uno."}</p>
      <ul className="v1-lista">
        {propuestos.map((a) => {
          const clave = `angulos.${a.id}`, borrador = bor.de<Angulo>(clave), marcado = elegidos.includes(a.id);
          return (
            <li key={a.id} className="panel v1-angulo" data-elegido={marcado || undefined}>
              <label className="v1-check">
                <input type="checkbox" checked={marcado} disabled={!c.editable || (lleno && !marcado)}
                  onChange={() => bor.poner("elegidos", marcado ? elegidos.filter((x) => x !== a.id) : [...elegidos, a.id])} />
                <span>{a.nombre}</span>
              </label>
              {borrador && c.editable ? <Editor c={c} clave={clave} a={borrador} alGuardar={(x) => guardarAngulo(clave, x, a.id)} />
                : <Ver a={a} clave={clave} alEditar={c.editable ? () => bor.poner(clave, { nombre: a.nombre, gancho: a.gancho, motivacion: a.motivacion, situacion: a.situacion }) : undefined} />}
            </li>
          );
        })}
        {c.editable && bor.de(NUEVO) !== undefined && (
          <li className="panel v1-angulo"><h3>Tu ángulo</h3><Editor c={c} clave={NUEVO} a={bor.de<Angulo>(NUEVO)!} alGuardar={(x) => guardarAngulo(NUEVO, x)} /></li>
        )}
      </ul>
      {c.editable && bor.de(NUEVO) === undefined && <div className="row"><button type="button" data-editar={NUEVO} onClick={() => bor.poner(NUEVO, VACIO)}>Escribir el mío</button></div>}
      <Repetir c={c} texto={elegidos.length ? "Cambiar los no elegidos" : "Pedir otros"} antes={guardar} />
      <Pie c={c} antes={guardar} falta={elegidos.length ? undefined : "Elige al menos un ángulo."} />
    </>
  );
}

function Ver({ a, clave, alEditar }: { a: AnguloProyecto; clave: string; alEditar?: () => void }) {
  return (
    <>
      <p className="v1-gancho">«{a.gancho}»</p>
      {a.motivacion && <p className="muted">{a.motivacion}</p>}
      {a.situacion && <p className="muted">{a.situacion}</p>}
      {alEditar && <button type="button" data-editar={clave} aria-label={`Editar ${a.nombre}`} onClick={alEditar}>Editar</button>}
    </>
  );
}

function Editor({ c, clave, a, alGuardar }: { c: C; clave: string; a: Angulo; alGuardar(a: Angulo): Promise<void> }) {
  const poner = (parte: Partial<Angulo>) => c.bor.poner<Angulo>(clave, (x) => ({ ...a, ...x, ...parte }));
  const enviar = (e: FormEvent) => { e.preventDefault(); if (a.gancho.trim()) void alGuardar(a); };
  const error = c.error(clave), id = clave.replace(".", "-");
  return (
    <form className="v1-edicion" noValidate onSubmit={enviar}>
      <Campo id={`${id}-gancho`} etiqueta="Frase inicial" valor={a.gancho} max={300} autoFocus alCambiar={(gancho) => poner({ gancho })} />
      <Campo id={`${id}-nombre`} etiqueta="Nombre" opcional valor={a.nombre} max={100} alCambiar={(nombre) => poner({ nombre })} />
      <Campo id={`${id}-motivacion`} etiqueta="Qué mueve a la persona" opcional filas={2} valor={a.motivacion} max={300} alCambiar={(motivacion) => poner({ motivacion })} />
      <Campo id={`${id}-situacion`} etiqueta="Dónde ocurre" opcional filas={2} valor={a.situacion} max={300} alCambiar={(situacion) => poner({ situacion })} />
      {error && <p role="alert" className="error">{error}</p>}
      <div className="row"><button className="primary" disabled={c.ocupado || !a.gancho.trim()}>Guardar</button><button type="button" onClick={() => c.bor.poner(clave, undefined)}>Descartar</button></div>
    </form>
  );
}
