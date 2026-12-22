import type { DatabaseSync } from "node:sqlite";
import { setTimeout as esperar } from "node:timers/promises";

const HORA = 3_600_000;

export interface Limites {
  /** Espera hasta que haya cupo para `clave` en la última hora y lo ocupa. Sobrevive a reinicios. */
  tomar(clave: string, maxPorHora: number, signal?: AbortSignal): Promise<void>;
}

export function crearLimites(db: DatabaseSync, cierre: AbortSignal): Limites {
  const borrar = db.prepare("DELETE FROM limites_uso WHERE at <= ?");
  const contar = db.prepare("SELECT COUNT(*) AS n FROM limites_uso WHERE clave = ?");
  const insertar = db.prepare("INSERT INTO limites_uso (clave, at) VALUES (?, ?)");
  const queLibera = db.prepare("SELECT at FROM limites_uso WHERE clave = ? ORDER BY at LIMIT 1 OFFSET ?");
  return {
    async tomar(clave, maxPorHora, signal) {
      if (!(maxPorHora >= 1)) throw new Error("El máximo por hora debe ser al menos 1");
      const corte = signal ? AbortSignal.any([signal, cierre]) : cierre;
      for (;;) {
        corte.throwIfAborted();
        const ahora = Date.now();
        borrar.run(ahora - HORA);
        const usados = contar.get(clave)!.n as number;
        if (usados < maxPorHora) { insertar.run(clave, ahora); return; }
        // Si el máximo bajó puede haber usos de sobra: hay que esperar a que caduquen también.
        const at = queLibera.get(clave, usados - Math.floor(maxPorHora))!.at as number;
        await esperar(Math.max(1, at + HORA - ahora), undefined, { signal: corte });
      }
    },
  };
}
