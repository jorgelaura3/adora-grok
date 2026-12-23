import { useState } from "react";
import type { VistaProyecto } from "../../server/v2/projects/tipos.ts";
import { Confirmar } from "../videos/partes.tsx";
import type { PropsPaso } from "./comun.ts";

const LUEGO: Record<string, string> = {
  estrategia: "crear la estrategia", angulos: "buscar ángulos", guiones: "escribir los guiones", avatar: "elegir personas", produccion: "preparar los videos",
};
/** Así empieza el servidor lo que se puede aprobar si la persona lo acepta. */
const POR_ACEPTAR = "Revisa esto antes de aprobar: ";

/** Aprobar un paso o volver a abrirlo. `antes` guarda lo que haga falta al aprobar; `falta` dice por qué todavía no se puede. */
export function Pie({ c, antes, falta, texto }: { c: PropsPaso<any>; antes?: () => Promise<VistaProyecto>; falta?: string; /** Reemplaza el texto del botón. */ texto?: string }) {
  const { p, paso, bor, ocupado } = c;
  const siguiente = p.pasos[p.pasos.findIndex((x) => x.id === paso.id) + 1];
  const error = c.error("aprobar"), aceptable = error?.startsWith(POR_ACEPTAR);
  const falla = c.error("volver");
  if (paso.estado === "aprobado") return (
    <div className="v1-pie">
      {falla && <span role="alert" className="error">{falla}</span>}
      <button type="button" disabled={ocupado} onClick={() => void c.hacer("volver", () => c.llamar(`/pasos/${paso.id}/volver`))}>Hacer cambios</button>
      {siguiente ? <button type="button" className="primary" onClick={() => c.ir(siguiente.id)}>Ir a {siguiente.nombre}</button> : <span className="v2-hecho">Videos aprobados</span>}
    </div>
  );
  if (!c.editable) return null;
  const sinGuardar = bor.hay(`${paso.id}.`) ? "Guarda, envía o descarta lo que estás escribiendo para poder aprobar." : falta;
  return (
    <>
      {error && (
        <div role="alert" className="panel v1-fallo">
          <p>{aceptable ? <><strong>Revisa esto antes de aprobar.</strong> {error.slice(POR_ACEPTAR.length)}</> : <><strong>No se pudo aprobar.</strong> {error}</>}</p>
          {aceptable && <button type="button" disabled={ocupado || !!sinGuardar} onClick={() => c.aprobar({ aceptar: true, antes })}>Aprobar de todos modos</button>}
        </div>
      )}
      <div className="v1-pie">
        {sinGuardar && <span id="pie-falta" className="muted">{sinGuardar}</span>}
        <button type="button" className="primary" disabled={ocupado || !!sinGuardar} aria-describedby={sinGuardar ? "pie-falta" : undefined} onClick={() => c.aprobar({ antes })}>
          {texto ?? (siguiente ? `Aprobar y ${siguiente.datos === null && siguiente.estado === "pendiente" ? LUEGO[siguiente.id] ?? "seguir" : "seguir"}` : "Aprobar los videos")}
        </button>
      </div>
    </>
  );
}

/** Pide otra versión de un paso que ya tiene resultado. Con `aviso` pregunta antes. */
export function Repetir({ c, texto, antes, aviso }: { c: PropsPaso<any>; texto: string; antes?: () => Promise<VistaProyecto>; aviso?: string }) {
  const [pregunta, setPregunta] = useState(false);
  const { paso, bor, ocupado, editable } = c;
  if (!editable || paso.datos === null || paso.estado === "desactualizado") return null;
  const pedir = () => c.hacer("repetir", async () => {
    const v = (await antes?.()) ?? c.p;
    await c.llamar(`/pasos/${paso.id}/ejecutar`, { desde: v.pasos.find((x) => x.id === paso.id)!.version });
    setPregunta(false);
  });
  const error = c.error("repetir");
  return (
    <>
      <div className="row"><button type="button" disabled={ocupado || bor.hay(`${paso.id}.`)} onClick={() => (aviso ? setPregunta(true) : void pedir())}>{texto}</button></div>
      {error && !pregunta && <p role="alert" className="error">{error}</p>}
      {pregunta && <Confirmar titulo={`¿${texto}?`} boton={texto} ocupado={ocupado} error={error} alCerrar={() => setPregunta(false)} alConfirmar={() => void pedir()}><p>{aviso}</p></Confirmar>}
    </>
  );
}
