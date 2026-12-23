import { useEffect, useState } from "react";
import type { Angulo } from "../../shared/schemas.ts";
import { api, ApiError } from "../api.ts";
import type { EstadoIdeas } from "./Angulos.tsx";
import { armarBrief, elegidas, MAX, type Borrador } from "./borrador.ts";
import type { Catalogo } from "../../shared/catalog.ts";
import type { PropsPaso } from "./campos.tsx";

interface Consulta { estado: string; resultado: { angulos: Angulo[] } | null; error: string | null }

export const pausa = (ms: number, signal: AbortSignal) =>
  new Promise<void>((ok) => { const t = setTimeout(ok, ms); signal.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true }); });

/** Pide ángulos y espera la respuesta aunque la persona cambie de paso o recargue. */
export function useIdeas(b: Borrador, cambiar: PropsPaso["cambiar"], cat: Catalogo): EstadoIdeas {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pedir(tematica = elegidas(b, cat)[0]?.id) {
    if (enviando || b.consulta) return;
    setEnviando(true);
    setError(null);
    try {
      const cantidad = Math.max(1, 5 - b.angulos.filter((a) => a.elegido).length);
      const { id } = await api<{ id: string }>("/angulos", { method: "POST", body: { brief: armarBrief(b), tematica, evitar: b.vistos, cantidad } });
      cambiar({ consulta: id });
    } catch (e) { setError(mensaje(e)); }
    setEnviando(false);
  }

  const { consulta } = b;
  useEffect(() => {
    if (!consulta) return;
    const corte = new AbortController();
    const { signal } = corte;
    const terminar = (texto: string) => { setError(texto); cambiar({ consulta: null }); };
    void (async () => {
      for (let fallos = 0; !signal.aborted; await pausa(1000, signal)) {
        try {
          const r = await api<Consulta>(`/consultas/${consulta}`, { signal });
          if (signal.aborted) return;
          fallos = 0;
          if (r.estado === "listo" && r.resultado) {
            const nuevos = r.resultado.angulos.map((a) => ({ ...a, id: crypto.randomUUID(), elegido: false }));
            return cambiar((x) => ({
              consulta: null, angulos: [...x.angulos.filter((a) => a.elegido), ...nuevos],
              vistos: [...x.vistos, ...nuevos.map((a) => a.gancho)].slice(-MAX.vistos),
            }));
          }
          if (r.estado === "fallido" || r.estado === "cancelado") return terminar(r.error ?? "El pedido se detuvo.");
        } catch (e) {
          if (signal.aborted) return;
          if ((e instanceof ApiError && e.status === 404) || ++fallos >= 5) return terminar(mensaje(e));
        }
      }
    })();
    return () => corte.abort();
  }, [consulta]);

  return { cargando: enviando || !!consulta, error, pedir };
}

/** `fetch` falla con un mensaje del navegador, a veces en inglés. */
export const mensaje = (e: unknown) =>
  e instanceof ApiError ? [e.message, ...e.detalles.map((d) => `${d.campo}: ${d.mensaje}`)].join(". ") : "No hay conexión con el servidor. Revisa tu red.";
