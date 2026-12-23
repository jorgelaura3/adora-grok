import { useEffect, useRef, useState } from "react";
import { ApiError } from "../api.ts";
import { mensaje, pausa } from "./ideas.ts";

/** Consulta cada dos segundos mientras `sigue` lo pida. Al cambiar `clave` empieza de nuevo. */
export function useSeguir<T>(clave: string, consultar: (signal: AbortSignal) => Promise<T>, sigue: (datos: T) => boolean) {
  const [datos, setDatos] = useState<T>();
  const [aviso, setAviso] = useState<string | null>(null);
  const [noExiste, setNoExiste] = useState(false);
  /** Aumenta para volver a consultar cuando ya no quedaba nada en marcha. */
  const [vuelta, setVuelta] = useState(0);
  const actual = useRef({ consultar, sigue });
  actual.current = { consultar, sigue };

  useEffect(() => { setDatos(undefined); setNoExiste(false); setAviso(null); }, [clave]);
  useEffect(() => {
    const corte = new AbortController();
    const { signal } = corte;
    void (async () => {
      for (; !signal.aborted; await pausa(2000, signal)) {
        try {
          const d = await actual.current.consultar(signal);
          if (signal.aborted) return;
          setAviso(null);
          setDatos(d);
          if (!actual.current.sigue(d)) return;
        } catch (e) {
          if (signal.aborted) return;
          if (e instanceof ApiError && e.status === 404) return setNoExiste(true);
          setAviso(`${mensaje(e)} Seguimos intentando.`);
        }
      }
    })();
    return () => corte.abort();
  }, [clave, vuelta]);

  return {
    datos, aviso, noExiste, recargar: () => setVuelta((n) => n + 1),
    /** Muestra ya lo que respondió una acción y retoma las consultas. */
    poner(cambio: (d: T) => T) { setDatos((d) => d && cambio(d)); setVuelta((n) => n + 1); },
  };
}

/** Una acción a la vez: un doble clic no la envía dos veces. `en` dice cuál es y `error` por qué falló. */
export function useAccion() {
  const ocupado = useRef(false);
  const [estado, setEstado] = useState<{ en?: string; activa: boolean; error?: string }>({ activa: false });
  async function hacer(en: string, tarea: () => Promise<void>) {
    if (ocupado.current) return;
    ocupado.current = true;
    setEstado({ en, activa: true });
    try {
      await tarea();
      setEstado({ activa: false });
    } catch (e) { setEstado({ en, activa: false, error: mensaje(e) }); }
    ocupado.current = false;
  }
  return { ...estado, hacer, olvidar: () => { if (!ocupado.current) setEstado({ activa: false }); } };
}
