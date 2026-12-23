import { useEffect, useId, useState } from "react";
import type { TipoMotor } from "../../shared/engine.ts";
import { api } from "../api.ts";
import { enumerar } from "./costo.ts";
import "./engines.css";

/** Como llega de `GET /api/engines`. */
export interface MotorDisponible {
  id: string; nombre: string; kinds: TipoMotor[]; disponible: boolean; falta: string | null; porDefecto: boolean;
  /** Solo en los que no hacen todo: quién pone el resto, o por qué no puede. */
  completa?: { nombre: string | null; falta: string | null };
}

const HACE: [TipoMotor, string][] = [["text", "los textos y la revisión de imágenes"], ["voice", "la voz"], ["music", "la música"], ["image", "las imágenes"], ["video", "los clips"]];
const punto = (t: string) => (/[.!?]$/.test(t) ? t : `${t}.`);

function describir(m: MotorDisponible): string {
  const suyo = HACE.filter(([k]) => m.kinds.includes(k)).map(([, n]) => n), resto = HACE.filter(([k]) => !m.kinds.includes(k)).map(([, n]) => n);
  if (!resto.length) return "Hace el video completo.";
  return `Hace ${enumerar(suyo)}.${m.completa?.nombre ? ` ${m.completa.nombre} se encarga de ${enumerar(resto)}.` : ""}`;
}
/** Vacío si se puede elegir. */
const impedimento = (m: MotorDisponible) => (m.falta ? `No disponible: ${m.falta}` : m.completa?.falta ?? "");

export interface PropsSelectorMotor {
  /** Id elegido; null = el de por defecto. */
  valor: string | null;
  /** Recibe el id. Guárdalo y mándalo como `motor` al crear el video o el proyecto. */
  alCambiar(id: string): void;
  titulo?: string;
}

/** Lista de motores para elegir uno. Pide sola la lista al servidor; los que no están listos salen apagados y con el motivo. */
export function SelectorMotor({ valor, alCambiar, titulo = "Con qué se hace" }: PropsSelectorMotor) {
  const id = useId();
  const [motores, setMotores] = useState<MotorDisponible[]>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let vigente = true;
    api<MotorDisponible[]>("/engines").then((m) => vigente && setMotores(m), () => vigente && setError(true));
    return () => { vigente = false; };
  }, []);
  // El simulado es para pruebas: solo se ve si es el que se está usando.
  const vistos = motores?.filter((m) => m.id !== "mock" || m.porDefecto || m.id === valor).sort((a, b) => Number(b.porDefecto) - Number(a.porDefecto));
  const elegido = valor ?? vistos?.find((m) => m.porDefecto)?.id;
  return (
    <fieldset className="motor-grupo">
      <legend>{titulo}</legend>
      {error && <p className="error" role="alert">No se pudo cargar la lista de motores.{valor ? "" : " Se usará el de siempre."}</p>}
      {!motores && !error && <p role="status" className="muted">Cargando motores…</p>}
      {vistos?.map((m) => {
        const motivo = impedimento(m);
        return (
          <label key={m.id} className="panel motor-opcion" data-apagado={motivo ? true : undefined}>
            <input type="radio" name={id} value={m.id} checked={elegido === m.id} disabled={!!motivo} onChange={() => alCambiar(m.id)}
              aria-labelledby={`${id}-${m.id}`} aria-describedby={`${id}-${m.id}-que`} />
            <span>
              <strong id={`${id}-${m.id}`}>{m.nombre}</strong>{m.porDefecto && <small> Recomendado</small>}
              <span id={`${id}-${m.id}-que`}><small>{describir(m)}</small>{motivo && <small className="motor-motivo">{punto(motivo)}</small>}</span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
