import { useEffect, useId, useState } from "react";
import type { TipoMotor } from "../../shared/engine.ts";
import { api } from "../api.ts";
import { useSesion } from "../sesion.ts";
import { enumerar } from "./costo.ts";
import "./engines.css";

/** Como llega de `GET /api/engines`. */
export interface MotorDisponible {
  id: string; nombre: string; kinds: TipoMotor[]; disponible: boolean; falta: string | null; porDefecto: boolean;
  /** Solo en los que no hacen todo: quién pone el resto, o por qué no puede. */
  completa?: { nombre: string | null; falta: string | null };
  /** Solo en el que reparte según la página «Modelos»: con qué proveedores. */
  reparte?: string[];
}

const HACE: [TipoMotor, string][] = [["text", "los textos y la revisión de imágenes"], ["voice", "la voz"], ["music", "la música"], ["image", "las imágenes"], ["video", "los clips"]];
const punto = (t: string) => (/[.!?]$/.test(t) ? t : `${t}.`);

/** Lo que cambia para quien paga y espera. */
const NOTA: Record<string, string> = {
  modelos: "Se paga por uso. Los modelos se cambian en la página «Modelos».",
  grokbot: "Sin pago por uso: gasta la cuota de tu Grok Bot. Tarda más.",
};
/** «Modelos elegidos» no dice quién trabaja: si es uno solo, se muestra su nombre. */
const nombreDe = (m: MotorDisponible) => (m.reparte?.length === 1 ? m.reparte[0]! : m.nombre);
const PRINCIPALES = ["modelos", "grokbot"];

function describir(m: MotorDisponible): string {
  const nota = NOTA[m.id] ? ` ${NOTA[m.id]}` : "";
  if (m.reparte && m.reparte.length > 1) return `Reparte el trabajo entre ${enumerar(m.reparte)}.${nota}`;
  const suyo = HACE.filter(([k]) => m.kinds.includes(k)).map(([, n]) => n), resto = HACE.filter(([k]) => !m.kinds.includes(k)).map(([, n]) => n);
  if (!resto.length) return `Hace el video completo.${nota}`;
  return `Hace ${enumerar(suyo)}.${m.completa?.nombre ? ` ${m.completa.nombre} se encarga de ${enumerar(resto)}.` : ""}`;
}
/** Vacío si se puede elegir. */
const impedimento = (m: MotorDisponible) => (m.falta ? `No disponible: ${m.falta.replace(`${m.nombre}: `, "")}` : m.completa?.falta ?? "");

export interface PropsSelectorMotor {
  /** Id elegido; null = el de por defecto. */
  valor: string | null;
  /** Recibe el id. Guárdalo y mándalo como `motor` al crear el video o el proyecto. */
  alCambiar(id: string): void;
  titulo?: string;
}

/** Un invitado usa siempre el de por defecto y no ve cuál es. */
export const SelectorMotor = (props: PropsSelectorMotor) => (useSesion().invitado ? null : <Lista {...props} />);

/** Lista de motores para elegir uno. Pide sola la lista al servidor; los que no están listos salen apagados y con el motivo. */
function Lista({ valor, alCambiar, titulo = "Con qué se hace" }: PropsSelectorMotor) {
  const id = useId();
  const [motores, setMotores] = useState<MotorDisponible[]>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let vigente = true;
    api<MotorDisponible[]>("/engines").then((m) => vigente && setMotores(m), () => vigente && setError(true));
    return () => { vigente = false; };
  }, []);
  const elegido = valor ?? motores?.find((m) => m.porDefecto)?.id;
  // El simulado es para pruebas: solo se ve si es el que se está usando.
  const vistos = motores?.filter((m) => m.id !== "mock" || m.porDefecto || m.id === valor)
    .sort((a, b) => Number(b.porDefecto) - Number(a.porDefecto) || Number(b.id === "modelos") - Number(a.id === "modelos"))
    // Dos con el mismo nombre serían la misma opción dos veces: queda la elegida o la primera.
    .filter((m, _, todos) => m === (todos.find((x) => x.id === elegido && nombreDe(x) === nombreDe(m)) ?? todos.find((x) => nombreDe(x) === nombreDe(m))));
  const esPrincipal = (m: MotorDisponible) => m.porDefecto || PRINCIPALES.includes(m.id);
  const otros = vistos?.filter((m) => !esPrincipal(m)) ?? [];
  const opcion = (m: MotorDisponible) => {
    const motivo = impedimento(m);
    return (
      <label key={m.id} className="panel motor-opcion" data-apagado={motivo ? true : undefined}>
        <input type="radio" name={id} value={m.id} checked={elegido === m.id} disabled={!!motivo} onChange={() => alCambiar(m.id)}
          aria-labelledby={`${id}-${m.id}`} aria-describedby={`${id}-${m.id}-que`} />
        <span>
          <strong id={`${id}-${m.id}`}>{nombreDe(m)}</strong>{m.porDefecto && <small> Recomendado</small>}
          <span id={`${id}-${m.id}-que`}><small>{describir(m)}</small>{motivo && <small className="motor-motivo">{punto(motivo)}</small>}</span>
        </span>
      </label>
    );
  };
  return (
    <fieldset className="motor-grupo">
      <legend>{titulo}</legend>
      {error && <p className="error" role="alert">No se pudo cargar la lista de motores.{valor ? "" : " Se usará el de siempre."}</p>}
      {!motores && !error && <p role="status" className="muted">Cargando motores…</p>}
      {vistos?.filter(esPrincipal).map(opcion)}
      {otros.length > 0 && (
        <details open={otros.some((m) => m.id === elegido) || undefined}>
          <summary>Otros motores</summary>
          <div className="motor-otros">{otros.map(opcion)}</div>
        </details>
      )}
    </fieldset>
  );
}
