import { useEffect, useRef, useState } from "react";
import type { Estimacion } from "../../server/v1/tipos.ts";
import { api, ApiError } from "../api.ts";
import { mensaje } from "../v1/ideas.ts";

/** Pregunta al servidor qué pondría en marcha un cambio. Con `cambio` null no pregunta. */
export function useEstimacion(ruta: string, method: string, cambio: object | null, alDesactualizado: () => void) {
  const clave = cambio && JSON.stringify([ruta, cambio]);
  const [r, setR] = useState<{ clave: string; e?: Estimacion; error?: string }>();
  const avisar = useRef(alDesactualizado);
  avisar.current = alDesactualizado;
  useEffect(() => {
    setR(undefined);
    if (!clave) return;
    const corte = new AbortController();
    // Espera a que se deje de escribir.
    const t = setTimeout(() => {
      api<Estimacion>(`${ruta}?estimar=1`, { method, body: JSON.parse(clave)[1], signal: corte.signal }).then((e) => setR({ clave, e }), (e) => {
        if (corte.signal.aborted) return;
        setR({ clave, error: mensaje(e) });
        if (e instanceof ApiError && e.status === 409) avisar.current();
      });
    }, 300);
    return () => { clearTimeout(t); corte.abort(); };
  }, [clave]);
  const vigente = r?.clave === clave ? r : undefined;
  return { estimacion: vigente?.e, error: vigente?.error, calculando: !!clave && !vigente };
}

const y = (partes: (string | number)[]) => (partes.length < 2 ? partes.join("") : `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}`);

/** `pedido` es lo que la persona pide rehacer en la escena `numero`; lo demás viene de cambios anteriores sin terminar. */
export function explicar({ minimo, maximo, puedeCorregir, escenas }: Estimacion, numero: number, pedido: { imagen: boolean; voz: boolean }): string[] {
  if (!maximo) return ["Todo lo que hace falta ya está hecho: solo se vuelve a unir el video, sin usar Grok Bot."];
  const suya = escenas.find((e) => e.numero === numero);
  const quiza = minimo < maximo;
  const piezas = suya ? [...(suya.voz ? ["la voz"] : []), ...(suya.imagen ? ["la imagen"] : []), ...(suya.clip ? ["el clip"] : [])] : [];
  const otras = escenas.filter((e) => e.numero !== numero).map((e) => e.numero);
  const heredado = !!suya && ((suya.imagen && !pedido.imagen) || (suya.voz && !pedido.voz));
  const cuantas = quiza ? `${minimo || "Ninguna"} ${minimo ? "a" : "o hasta"} ${maximo}` : `Unas ${maximo}`;
  return [
    piezas.length ? `Se vuelve a hacer ${y(piezas)} de esta escena.${suya!.clip ? "" : " El clip se aprovecha si dura lo mismo."}${suya!.voz ? " Es la misma voz, pero el tono puede variar un poco." : ""}` : "",
    otras.length || heredado ? `También se aplican cambios anteriores que no se terminaron${otras.length ? `: ${otras.length === 1 ? "escena" : "escenas"} ${y([...(heredado ? [numero] : []), ...otras])}` : " en esta escena"}.` : "",
    `${maximo === 1 ? (quiza ? "Hasta 1 ejecución" : "1 ejecución") : `${cuantas} ejecuciones`} de Grok Bot${puedeCorregir ? ", o más si la imagen necesita correcciones" : ""}.`,
  ].filter(Boolean);
}
