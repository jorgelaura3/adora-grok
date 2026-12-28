import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Opcion } from "../../shared/catalog.ts";
import { api } from "../api.ts";
import "./voz.css";

export interface QuienHabla {
  /** Con qué se hará el video; null = el de por defecto. */
  motor?: string | null;
  pais: string;
  /** Persona que habla y su opción elegida. */
  persona?: string; opcion?: number;
}
type Voz = Pick<Opcion, "id" | "nombre">;

/** Detiene la que suena en cualquier parte de la pantalla: solo se oye una. */
let callar = () => {};

/** `boton` va junto a cada tono y `estado`, una sola vez, debajo de todos. */
export function useMuestras({ motor, pais, persona, opcion }: QuienHabla): { boton(v: Voz): ReactNode; estado: ReactNode; /** false si con ese motor no se puede. */ hay: boolean } {
  const id = useId();
  const audio = useRef<HTMLAudioElement>(null);
  const [motivo, setMotivo] = useState<string | null>(null);
  const [activa, setActiva] = useState<{ voz: Voz; suena: boolean }>();
  const [fallo, setFallo] = useState<string>();
  const datos = Object.entries({ motor, pais, persona, opcion }).flatMap(([k, v]) => (v ? [[k, String(v)]] : []));
  const consulta = new URLSearchParams(datos).toString();

  useEffect(() => {
    const corte = new AbortController();
    // Si no contesta, se deja intentar: el servidor vuelve a comprobarlo antes de gastar.
    api<{ motivo: string | null }>(`/voces/muestras?${new URLSearchParams(motor ? { motor } : {})}`, { signal: corte.signal }).then((r) => setMotivo(r.motivo), () => {});
    return () => corte.abort();
  }, [motor]);

  const parar = useRef(() => {
    const a = audio.current;
    // Sin dirección también se deja de esperar la que se está preparando.
    if (a) { a.pause(); a.removeAttribute("src"); a.load(); }
    setActiva(undefined);
  }).current;
  // Otra persona, país o motor es otra voz.
  useEffect(() => () => { if (callar === parar) { callar = () => {}; parar(); } }, [consulta, parar]);

  function tocar(voz: Voz) {
    callar();
    callar = parar;
    setFallo(undefined);
    setActiva({ voz, suena: false });
    const a = audio.current!, src = `/api/voces/${voz.id}/muestra?${consulta}`;
    a.src = src;
    // `play` se rechaza si no cargó o si se detuvo antes; lo segundo no es un fallo.
    a.play().catch(() => {
      if (a.getAttribute("src") !== src) return;
      parar();
      setFallo(`No se pudo escuchar la voz ${voz.nombre}. Puedes elegirla y seguir, o intentarlo otra vez.`);
    });
  }

  return {
    hay: !motivo,
    boton: (v) => {
      const esta = activa?.voz.id === v.id;
      return (
        <button type="button" className="voz-muestra" disabled={!!motivo} aria-label={`${esta ? "Detener" : "Escuchar"} la voz ${v.nombre}`}
          aria-describedby={motivo ? `${id}-motivo` : undefined} data-activa={esta || undefined} onClick={() => (esta ? parar() : tocar(v))}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d={esta ? "M4 4h8v8H4z" : "M5 3l8 5-8 5z"} /></svg>{esta ? "Detener" : "Escuchar"}
        </button>
      );
    },
    estado: (
      <div className="voz-estado">
        <audio ref={audio} preload="none" onPlaying={() => setActiva((a) => a && { ...a, suena: true })} onEnded={parar} />
        {motivo && <p id={`${id}-motivo`}>{motivo}</p>}
        <p role="status">{activa && (activa.suena ? `Suena la voz ${activa.voz.nombre}.` : `Preparando la voz ${activa.voz.nombre}. La primera vez tarda unos 10 segundos.`)}</p>
        {fallo && <p role="alert" className="error">{fallo}</p>}
      </div>
    ),
  };
}
