import type { ReactNode } from "react";
import type { Tematica } from "../../shared/catalog.ts";
import { OBJETIVOS } from "../../shared/schemas.ts";
import type { Borrador, Errores } from "./borrador.ts";

export interface PropsPaso {
  b: Borrador;
  cambiar(parte: Partial<Borrador> | ((b: Borrador) => Partial<Borrador>)): void;
  errores: Errores;
}

export const MensajeError = ({ id, texto }: { id: string; texto?: string }) =>
  texto ? <span id={`${id}-error`} className="error v1-aviso">{texto}</span> : null;

interface PropsCampo {
  id: string; etiqueta: string; valor: string; alCambiar(v: string): void;
  ayuda?: ReactNode; error?: string; max?: number; opcional?: boolean; filas?: number; placeholder?: string; autoFocus?: boolean;
}
/** Texto con etiqueta, ayuda, contador al acercarse al límite y error enlazado al control. */
export function Campo({ id, etiqueta, valor, alCambiar, ayuda, error, max, opcional, filas, ...resto }: PropsCampo) {
  const describe = [ayuda && `${id}-ayuda`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  const comun = {
    id, value: valor, maxLength: max, "aria-invalid": error ? true : undefined, "aria-describedby": describe,
    "aria-required": opcional ? undefined : true, ...resto,
  };
  return (
    <div className="v1-campo">
      <label htmlFor={id}><span>{etiqueta}{opcional && <small className="muted"> (opcional)</small>}</span></label>
      {ayuda && <span id={`${id}-ayuda`} className="muted v1-ayuda">{ayuda}</span>}
      {filas
        ? <textarea rows={filas} {...comun} onChange={(e) => alCambiar(e.target.value)} />
        : <input type="text" {...comun} onChange={(e) => alCambiar(e.target.value)} />}
      {max && valor.length > max * 0.8 && <span className="muted v1-cuenta">{valor.length} de {max}</span>}
      <MensajeError id={id} texto={error} />
    </div>
  );
}

/** El hilo de la historia, momento a momento. */
export function Hilo({ tematica }: { tematica: Tematica }) {
  return (
    <span className="v1-hilo" role="img" aria-label={`Hilo: ${tematica.estructura.map((e) => e.objetivo).join(", ")}`}>
      {tematica.estructura.map((e, i) => <i key={i} data-momento={e.objetivo} />)}
    </span>
  );
}
export const LeyendaHilo = () => (
  <p className="v1-leyenda muted" aria-hidden="true">
    {OBJETIVOS.map((m) => <span key={m}><i data-momento={m} />{m[0]!.toUpperCase() + m.slice(1)}</span>)}
  </p>
);
