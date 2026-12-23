import { useEffect, useState } from "react";
import type { Angulo } from "../../shared/schemas.ts";
import { api, ApiError } from "../api.ts";
import type { EstadoIdeas } from "./Angulos.tsx";
import { armarBrief, desactualizado, elegidas, MAX, negocioDe, type Borrador } from "./borrador.ts";
import type { Catalogo } from "../../shared/catalog.ts";
import type { PropsPaso } from "./campos.tsx";

interface Consulta { estado: string; resultado: { angulos: Angulo[]; avisos?: string[] } | null; error: string | null }

export const pausa = (ms: number, signal: AbortSignal) =>
  new Promise<void>((ok) => { const t = setTimeout(ok, ms); signal.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true }); });

/** Pide ángulos y espera la respuesta aunque la persona cambie de paso o recargue. */
export function useIdeas(b: Borrador, cambiar: PropsPaso["cambiar"], cat: Catalogo): EstadoIdeas {
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [sinConexion, setSinConexion] = useState(false);

  async function pedir(tematica = elegidas(b, cat)[0]?.id) {
    if (enviando || b.consulta) return;
    setEnviando(true);
    setError(null);
    setAvisos([]);
    try {
      const alDia = b.angulos.filter((a) => !desactualizado(a, b));
      const cantidad = Math.max(1, 5 - alDia.filter((a) => a.elegido).length);
      // Si el negocio cambió, lo mostrado antes era de otro y no hay que evitarlo.
      const evitar = alDia.length < b.angulos.length ? alDia.map((a) => a.gancho).filter(Boolean) : b.vistos;
      const { id } = await api<{ id: string }>("/angulos", { method: "POST", body: { brief: armarBrief(b), tematica, evitar, cantidad } });
      cambiar({ consulta: id, consultaPara: negocioDe(b), vistos: evitar });
    } catch (e) { setError(mensaje(e)); }
    setEnviando(false);
  }

  const { consulta } = b;
  useEffect(() => {
    setSinConexion(false);
    if (!consulta) return;
    const corte = new AbortController();
    const { signal } = corte;
    const terminar = (texto: string) => { setError(texto); cambiar({ consulta: null }); };
    void (async () => {
      for (let fallos = 0; !signal.aborted; await pausa(Math.min(1000 * 2 ** fallos, 5000), signal)) {
        try {
          const r = await api<Consulta>(`/consultas/${consulta}`, { signal });
          if (signal.aborted) return;
          fallos = 0;
          setSinConexion(false);
          if (r.estado === "listo" && r.resultado) {
            const nuevos = r.resultado.angulos.map((a) => ({ ...a, id: crypto.randomUUID(), elegido: false }));
            setAvisos(r.resultado.avisos ?? []);
            return cambiar((x) => ({
              consulta: null, angulos: [...x.angulos.filter((a) => a.elegido && !desactualizado(a, x)), ...nuevos.map((a) => ({ ...a, para: x.consultaPara || negocioDe(x) }))],
              vistos: [...x.vistos, ...nuevos.map((a) => a.gancho)].slice(-MAX.vistos),
            }));
          }
          if (r.estado === "fallido" || r.estado === "cancelado") return terminar(r.error ?? "El pedido se detuvo.");
        } catch (e) {
          if (signal.aborted) return;
          // Solo un 404 dice que la consulta se perdió; con el servidor caído, sigue en marcha o se retoma al volver.
          if (e instanceof ApiError && e.status === 404) return terminar(mensaje(e));
          if (++fallos >= 3) setSinConexion(true);
        }
      }
    })();
    return () => corte.abort();
  }, [consulta]);

  return { cargando: enviando || !!consulta, error, avisos, sinConexion, pedir };
}

/** `fetch` falla con un mensaje del navegador, a veces en inglés. */
export const mensaje = (e: unknown) =>
  e instanceof ApiError ? [e.message, ...e.detalles.map((d) => `${d.campo}: ${d.mensaje}`)].join(". ") : "No hay conexión con el servidor. Revisa tu red.";
