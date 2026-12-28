// Pedir y contar costos con palabras sencillas. Lo usan las dos versiones del estudio.
import { useEffect, useState } from "react";
import type { Costo, CostoMotor, Rango } from "../../server/costs/tipos.ts";
import type { TipoMotor } from "../../shared/engine.ts";
import { api } from "../api.ts";

/** Pregunta un costo al servidor cuando `cuerpo` deja de cambiar. Con null no pregunta. */
export function useCosto<T extends { costo: Costo }>(ruta: string, cuerpo: object | null) {
  const clave = cuerpo && JSON.stringify(cuerpo);
  const [r, setR] = useState<{ clave: string; datos?: T; error?: string }>();
  useEffect(() => {
    if (!clave) return;
    const corte = new AbortController();
    const t = setTimeout(() => {
      api<T>(ruta, { method: "POST", body: JSON.parse(clave), signal: corte.signal }).then(
        (datos) => setR({ clave, datos }),
        (e) => { if (!corte.signal.aborted) setR({ clave, error: e instanceof Error ? e.message : String(e) }); },
      );
    }, 300);
    return () => { clearTimeout(t); corte.abort(); };
  }, [ruta, clave]);
  const vigente = r?.clave === clave ? r : undefined;
  return { datos: vigente?.datos, error: vigente?.error, calculando: !!clave && !vigente };
}

/** El máximo se redondea hacia arriba: nunca promete menos de lo que puede costar. */
export function dolares({ minimo, maximo }: Rango): string {
  const a = Math.floor(minimo * 100 + 1e-6) / 100, b = Math.ceil(maximo * 100 - 1e-6) / 100;
  if (b - a < 0.015) return `US$ ${b.toFixed(2)}`;
  return a ? `de US$ ${a.toFixed(2)} a ${b.toFixed(2)}` : `hasta US$ ${b.toFixed(2)}`;
}
export function veces({ minimo, maximo }: Rango, uno: string, varios: string): string {
  const n = minimo === maximo ? `${maximo}` : minimo ? `${minimo} a ${maximo}` : `hasta ${maximo}`;
  return `${n} ${maximo === 1 ? uno : varios}`;
}
export const pedidosDe = ({ pedidos, usd }: Pick<CostoMotor, "pedidos" | "usd">) =>
  (usd ? veces(pedidos, "pedido", "pedidos") : veces(pedidos, "ejecución", "ejecuciones"));

/** Una frase por motor, para un diálogo o un aviso. */
export const describirCosto = ({ motores }: Costo): string[] =>
  motores.map((m) => `${m.nombre}: ${m.usd ? `${dolares(m.usd)} aproximados, ` : ""}${pedidosDe(m)}.`);

export const PIEZA: Record<TipoMotor, [string, string]> = {
  text: ["texto o revisión", "textos y revisiones"], voice: ["voz", "voces"], music: ["canción", "canciones"], image: ["imagen", "imágenes"], video: ["clip", "clips"],
};
export const contarPiezas = (pedidos: Partial<Record<TipoMotor, number>>) =>
  (Object.keys(PIEZA) as TipoMotor[]).flatMap((k) => (pedidos[k] ? [`${pedidos[k]} ${PIEZA[k][pedidos[k] === 1 ? 0 : 1]}`] : [])).join(", ");

export const enumerar = (partes: (string | number)[]) => (partes.length < 2 ? partes.join("") : `${partes.slice(0, -1).join(", ")} y ${partes.at(-1)}`);
