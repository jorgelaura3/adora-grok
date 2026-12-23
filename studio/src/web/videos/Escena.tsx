import { useState, type FormEvent } from "react";
import type { Escena as DatosEscena } from "../../shared/schemas.ts";
import { Campo } from "../v1/campos.tsx";

export interface Cambio { voz?: string; queSeVe?: string }
const OBJETIVO: Record<DatosEscena["objetivo"], string> = { gancho: "Gancho", problema: "Problema", producto: "Producto", resultado: "Resultado", oferta: "Oferta" };
const conPalabras = (t: string) => /[\p{L}\p{N}]/u.test(t);

/** Qué se hace otra vez y cuánto usa de Grok Bot, aproximado: una ejecución por imagen, revisión de imagen, clip o voz. */
function costo(e: DatosEscena, { voz, queSeVe }: Cambio): string {
  const narrada = e.tipo === "narrador";
  if (voz === undefined && queSeVe === undefined) return "Cambia un texto para poder guardar.";
  if (voz === undefined) return "Se harán otra vez la imagen y el clip de esta escena: unas 3 ejecuciones de Grok Bot, o más si la imagen necesita correcciones.";
  if (queSeVe === undefined) return narrada
    ? "Se grabará otra vez solo esta frase, con la misma voz; el tono puede variar un poco. Si dura distinto, también se hará otro clip: 1 o 2 ejecuciones de Grok Bot."
    : "Se hará otro clip de esta escena con el texto nuevo: 1 ejecución de Grok Bot.";
  return narrada ? "Se harán otra vez la voz, la imagen y el clip de esta escena: unas 4 ejecuciones de Grok Bot, o más si la imagen necesita correcciones." : "Se harán otra vez la imagen y el clip de esta escena: unas 3 ejecuciones de Grok Bot, o más si la imagen necesita correcciones.";
}

export function Escena({ e, imagenKey, clipKey, editable, ocupado, error, alCambiar, alRehacer }: {
  e: DatosEscena; imagenKey?: string; clipKey?: string; editable: boolean; ocupado: boolean; error?: string;
  /** Devuelve true si el cambio se aceptó. */
  alCambiar(cambio: Cambio): Promise<boolean>; alRehacer(que: "imagen" | "clip"): void;
}) {
  const [borrador, setBorrador] = useState<{ voz: string; queSeVe: string }>();
  const id = `escena-${e.numero}`;
  const hablada = conPalabras(e.voz);
  const cambio: Cambio = borrador ? {
    ...(borrador.voz.trim() !== e.voz.trim() && { voz: borrador.voz.trim() }), ...(borrador.queSeVe.trim() !== e.queSeVe.trim() && { queSeVe: borrador.queSeVe.trim() }),
  } : {};
  const errorVoz = cambio.voz !== undefined && !conPalabras(cambio.voz) ? "Escribe lo que se dice." : undefined;
  const errorVe = cambio.queSeVe === "" ? "Describe lo que se ve." : undefined;

  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (await alCambiar(cambio)) setBorrador(undefined);
  }

  return (
    <li className="panel vid-escena" aria-labelledby={id}>
      <div className="vid-pieza">
        {clipKey ? <video controls playsInline preload="none" poster={imagenKey && `/api/files/${imagenKey}`} src={`/api/files/${clipKey}`} aria-label={`Clip de la escena ${e.numero}`} />
          : imagenKey ? <img src={`/api/files/${imagenKey}`} alt={`Imagen de la escena ${e.numero}`} loading="lazy" />
            : <span className="muted">Aún sin imagen</span>}
      </div>
      <div className="vid-texto">
        <h3 id={id}>Escena {e.numero} <small className="muted">{OBJETIVO[e.objetivo]}</small></h3>
        {borrador && editable ? (
          <form className="v1-edicion" noValidate onSubmit={(ev) => void guardar(ev)}>
            {hablada && <Campo id={`${id}-voz`} etiqueta="Qué se dice" filas={3} max={900} valor={borrador.voz} error={errorVoz} autoFocus alCambiar={(voz) => setBorrador({ ...borrador, voz })} />}
            <Campo id={`${id}-ve`} etiqueta="Qué se ve" filas={4} max={2000} valor={borrador.queSeVe} error={errorVe} autoFocus={!hablada} alCambiar={(queSeVe) => setBorrador({ ...borrador, queSeVe })} />
            <p role="status" className="muted">{costo(e, cambio)}</p>
            {error && <p role="alert" className="error">{error}</p>}
            <div className="row">
              <button className="primary" disabled={ocupado || !!errorVoz || !!errorVe || !Object.keys(cambio).length}>{ocupado ? "Guardando…" : "Guardar y rehacer"}</button>
              <button type="button" disabled={ocupado} onClick={() => setBorrador(undefined)}>Descartar</button>
            </div>
          </form>
        ) : (
          <>
            <dl className="vid-guion">
              <div><dt>Se dice{e.tipo === "dialogo" && e.hablante && ` (${e.hablante})`}</dt><dd>{hablada ? e.voz : "Sin palabras"}</dd></div>
              <div><dt>Se ve</dt><dd>{e.queSeVe}</dd></div>
            </dl>
            {editable && (
              <div className="row">
                <button type="button" aria-label={`Editar la escena ${e.numero}`} disabled={ocupado} onClick={() => setBorrador({ voz: e.voz, queSeVe: e.queSeVe })}>Editar</button>
                <button type="button" aria-label={`Otra imagen para la escena ${e.numero}`} disabled={ocupado} onClick={() => alRehacer("imagen")}>Otra imagen</button>
                <button type="button" aria-label={`Otro clip para la escena ${e.numero}`} disabled={ocupado} onClick={() => alRehacer("clip")}>Otro clip</button>
              </div>
            )}
          </>
        )}
      </div>
    </li>
  );
}
