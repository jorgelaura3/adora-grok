import { useState, type FormEvent } from "react";
import type { Escena as DatosEscena } from "../../shared/schemas.ts";
import { Campo } from "../v1/campos.tsx";
import { explicar, useEstimacion } from "./estimar.ts";

export interface Cambio { voz?: string; queSeVe?: string }
const OBJETIVO: Record<DatosEscena["objetivo"], string> = { gancho: "Gancho", problema: "Problema", producto: "Producto", resultado: "Resultado", oferta: "Oferta" };
const conPalabras = (t: string) => /[\p{L}\p{N}]/u.test(t);

export function Escena({ e, ruta, imagenKey, clipKey, cantado, sinClips, editable, ocupado, error, alCambiar, alRehacer, alDesactualizado }: {
  e: DatosEscena; /** De la escena en la API. */ ruta: string; imagenKey?: string; clipKey?: string; /** La letra es de toda la canción: no se edita aquí. */ cantado?: boolean; /** Todavía no se aprueba su borrador animado. */ sinClips?: boolean; editable: boolean; ocupado: boolean; error?: string;
  /** Devuelve true si el cambio se aceptó. */
  alCambiar(cambio: Cambio): Promise<boolean>; alRehacer(que: "imagen" | "clip"): void;
  /** El servidor dice que el video ya no está como se ve aquí. */
  alDesactualizado(): void;
}) {
  const [borrador, setBorrador] = useState<{ voz: string; queSeVe: string }>();
  const id = `escena-${e.numero}`;
  const hablada = conPalabras(e.voz);
  const cambio: Cambio = borrador ? {
    ...(borrador.voz.trim() !== e.voz.trim() && { voz: borrador.voz.trim() }), ...(borrador.queSeVe.trim() !== e.queSeVe.trim() && { queSeVe: borrador.queSeVe.trim() }),
  } : {};
  const errorVoz = cambio.voz !== undefined && !conPalabras(cambio.voz) ? "Escribe lo que se dice." : undefined;
  const errorVe = cambio.queSeVe === "" ? "Describe lo que se ve." : undefined;

  const hayCambio = !!Object.keys(cambio).length && !errorVoz && !errorVe;
  const { estimacion, error: sinEstimar, calculando } = useEstimacion(ruta, "PATCH", editable && hayCambio ? cambio : null, alDesactualizado);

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
            {cantado && hablada && <p className="muted">La letra es parte de una sola canción y no se cambia por escena.</p>}
            {hablada && !cantado && <Campo id={`${id}-voz`} etiqueta="Qué se dice" filas={3} max={900} valor={borrador.voz} error={errorVoz} autoFocus alCambiar={(voz) => setBorrador({ ...borrador, voz })} />}
            <Campo id={`${id}-ve`} etiqueta="Qué se ve" filas={4} max={2000} valor={borrador.queSeVe} error={errorVe} autoFocus={!hablada || cantado} alCambiar={(queSeVe) => setBorrador({ ...borrador, queSeVe })} />
            <div role="status" className="muted">
              {estimacion ? explicar(estimacion, e.numero, { imagen: cambio.queSeVe !== undefined, voz: cambio.voz !== undefined }).map((t) => <p key={t}>{t}</p>)
                : <p>{calculando ? "Calculando qué hay que rehacer…" : sinEstimar ?? (!errorVoz && !errorVe && "Cambia un texto para poder guardar.")}</p>}
            </div>
            {error && <p role="alert" className="error">{error}</p>}
            <div className="row">
              <button className="primary" disabled={ocupado || !hayCambio || calculando}>{ocupado ? "Guardando…" : "Guardar y rehacer"}</button>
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
                {!sinClips && <button type="button" aria-label={`Otro clip para la escena ${e.numero}`} disabled={ocupado} onClick={() => alRehacer("clip")}>Otro clip</button>}
              </div>
            )}
          </>
        )}
      </div>
    </li>
  );
}
