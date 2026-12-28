import { useEffect, useId, useState } from "react";
import type { Costo, Uso } from "../../server/costs/tipos.ts";
import { api } from "../api.ts";
import { useSesion } from "../sesion.ts";
import { contarPiezas, dolares, enumerar, pedidosDe, veces } from "./costo.ts";
import "./engines.css";

const Fila = ({ nombre, principal, detalle }: { nombre: string; principal: string; detalle?: string }) => (
  <div><dt>{nombre}</dt><dd><strong>{principal}</strong>{detalle && <small>{detalle}</small>}</dd></div>
);

export interface PropsCostoEstimado {
  /** El `costo` que devuelve `POST /api/costos/videos`, `GET /api/proyectos/:id/produccion/estimacion` o una estimación con `?estimar=1`. */
  costo?: Costo;
  calculando?: boolean;
  /** Por qué no se pudo calcular. */
  error?: string;
  /** Qué se está estimando, p. ej. "por 3 videos". */
  de?: string;
}

/** Cuánto se va a gastar: dinero en los motores que cobran y número de ejecuciones en Grok Bot. */
export function CostoEstimado({ costo, calculando, error, de }: PropsCostoEstimado) {
  const id = useId();
  const { invitado } = useSesion();
  const varia = costo?.motores.some((m) => m.pedidos.minimo < m.pedidos.maximo);
  return (
    <section className="panel motor-costo" aria-labelledby={id}>
      <h3 id={id}>Costo estimado{de && <small className="muted"> {de}</small>}</h3>
      <div role="status">
        {error ? <p className="error">{error}</p> : !costo ? <p className="muted">{calculando ? "Calculando…" : "Aún no se puede calcular."}</p>
          : !costo.motores.length ? <p>No hay que pedir nada nuevo.</p> : (
            <>
              <dl>
                {costo.motores.map((m) => (m.usd ? <Fila key={m.motor} nombre={m.nombre} principal={dolares(m.usd)} detalle={pedidosDe(m)} />
                  : <Fila key={m.motor} nombre={m.nombre} principal={pedidosDe(m)} />))}
              </dl>
              {varia && <p className="muted">Lo mínimo es si todo sale a la primera; lo máximo, si hay que corregir.</p>}
              {costo.motores.some((m) => m.usd) && <p className="muted">El precio es aproximado y lo cobra {invitado ? "el estudio" : "ese servicio"}. Si una entrega falla y se repite, puede sumar.</p>}
            </>
          )}
      </div>
    </section>
  );
}

export interface PropsUsoMotores {
  /** Id del video o del proyecto. */
  grupo: string;
  /** El motor guardado, tal como viene en el video o el proyecto. Falta en los que se crearon antes de guardarlo. */
  motor?: { id: string; nombre: string; deducido?: true };
  /** Cuando cambia, se vuelve a preguntar. */
  refrescar?: string | number;
}

/** Lo que de verdad se ha pedido. No muestra nada si no hay registro. */
export function UsoMotores({ grupo, motor, refrescar }: PropsUsoMotores) {
  const id = useId();
  const { invitado } = useSesion();
  const [uso, setUso] = useState<Uso>();
  useEffect(() => {
    const corte = new AbortController();
    // Si falla se queda el dato anterior: es solo informativo.
    api<Uso>(`/usos/${encodeURIComponent(grupo)}`, { signal: corte.signal }).then(setUso, () => {});
    return () => corte.abort();
  }, [grupo, refrescar]);
  if (!uso || (!motor && !uso.motores.length)) return null;
  // El que reparte no trabaja él: se nombra a quienes lo hicieron.
  const hechoCon = motor?.id === "modelos" ? enumerar(uso.motores.map((m) => m.nombre)) : motor?.nombre;
  return (
    <section className="panel motor-costo" aria-labelledby={id}>
      <h3 id={id}>{invitado ? "Gasto" : "Motor y gasto"}</h3>
      {hechoCon && <p>Hecho con {hechoCon}.</p>}
      {uso.motores.length ? (
        <>
          <dl>
            {uso.motores.map((m) => {
              const n = Object.values(m.pedidos).reduce((a, b) => a + b, 0), rango = { minimo: n, maximo: n };
              return <Fila key={m.motor} nombre={m.nombre} principal={m.usd || invitado ? dolares({ minimo: m.usd ?? 0, maximo: m.usd ?? 0 }) : veces(rango, "ejecución", "ejecuciones")} detalle={contarPiezas(m.pedidos)} />;
            })}
          </dl>
          <p className="muted">Cuenta todo lo pedido, también lo que falló.{uso.motores.some((m) => m.usd) && " El precio es aproximado."}{!invitado && (!motor || motor.deducido) && " Falta lo anterior a que existiera esta cuenta."}</p>
        </>
      ) : <p className="muted">{motor?.deducido ? "No hay gastos registrados." : "Todavía no se ha pedido nada."}</p>}
    </section>
  );
}
