import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { Gasto as Cuenta, GastoDetalle, GastoPersona } from "../../server/gasto/tipos.ts";
import { api } from "../api.ts";
import type { Pagina } from "../main.tsx";
import { csv, rango, tipoDe, usd, type Periodo } from "./cuentas.ts";
import "./gasto.css";

const PERIODOS: [Periodo, string][] = [["mes", "Este mes"], ["anterior", "Mes pasado"], ["todo", "Todo"]];
const dia = (iso: string) => new Date(iso).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" });

/** De dónde sale el número: lo que ya se sabe que cobraron y lo que solo es el precio publicado. */
function origen({ usd: total, cobrado, estimado, sinPrecio }: Cuenta) {
  const partes = !total ? [] : !estimado ? ["cobrado"] : !cobrado ? ["estimado"] : [`${usd(cobrado)} cobrado`, `${usd(estimado)} estimado`];
  if (sinPrecio) partes.push(`${sinPrecio} ${sinPrecio === 1 ? "pedido" : "pedidos"} sin precio`);
  return partes.join(", ");
}
function Titulo({ d }: { d: GastoDetalle }) {
  const titulo = d.titulo || "Sin nombre", a = d.tipo === "video" ? `/videos/${d.id}` : d.tipo === "proyecto" ? `/v2/${d.id}` : "";
  return a && !d.borrado ? <Link to={a}>{titulo}</Link> : <>{titulo}</>;
}

function Gasto() {
  const [periodo, setPeriodo] = useState<Periodo>("mes");
  const [r, setR] = useState<{ periodo: Periodo; personas?: GastoPersona[]; error?: string }>();
  useEffect(() => {
    const corte = new AbortController();
    api<{ personas: GastoPersona[] }>(`/gasto?${new URLSearchParams(rango(periodo))}`, { signal: corte.signal }).then(
      ({ personas }) => setR({ periodo, personas }),
      (e: Error) => { if (!corte.signal.aborted) setR({ periodo, error: e.message }); },
    );
    return () => corte.abort();
  }, [periodo]);
  const { personas, error } = r?.periodo === periodo ? r : {};

  function descargar() {
    const url = URL.createObjectURL(new Blob([csv(personas!)], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `gasto-${periodo === "todo" ? "todo" : dia(rango(periodo).desde!).replace(/^\S+ /, "").replace(/[^\p{L}\d]+/gu, "-")}.csv` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <>
      <h1>Gasto por invitado</h1>
      <p className="muted">Cuánto costó lo que pidió cada persona. «Cobrado» es lo que informó el servicio; «estimado», su precio publicado. Borrar un video no borra su gasto.</p>
      <div className="gasto-cabeza">
        <div className="row" role="group" aria-label="Periodo">
          {PERIODOS.map(([id, nombre]) => <button key={id} type="button" aria-pressed={id === periodo} onClick={() => setPeriodo(id)}>{nombre}</button>)}
        </div>
        <button type="button" disabled={!personas?.some((p) => p.detalle.length)} onClick={descargar}>Descargar CSV</button>
      </div>
      {error && <p className="error" role="alert">No se pudo cargar el gasto. {error}</p>}
      <p role="status" className="muted">{!personas && !error ? "Cargando el gasto…" : personas && !personas.length ? "Nadie ha pedido nada en este periodo." : ""}</p>
      <div className="gasto-lista">
        {personas?.map((p) => (
          <details key={p.id} className="panel">
            <summary>
              <span><strong>{p.nombre}</strong><span>{p.videos === 1 ? "1 video" : `${p.videos} videos`}</span><span className="gasto-usd">{usd(p.usd)}</span></span>
            </summary>
            {origen(p) && <p className="muted">Total: {origen(p)}.</p>}
            {p.detalle.length ? (
              <ul aria-label={`Detalle de ${p.nombre}`}>
                {p.detalle.map((d) => (
                  <li key={`${d.tipo}-${d.id}`}>
                    <div><Titulo d={d} /><small>{[tipoDe(d), dia(d.ultimo), d.de && `lo pidió ${d.de}`, d.borrado && "borrado"].filter(Boolean).join(" · ")}</small></div>
                    <div><span className="gasto-usd">{usd(d.usd)}</span><small>{origen(d)}</small></div>
                  </li>
                ))}
              </ul>
            ) : <p className="muted">Todavía no hay gasto.</p>}
          </details>
        ))}
      </div>
    </>
  );
}
export default { path: "/gasto", label: "Gasto por invitado", order: 95, grupo: "Ajustes", icono: "M4 20V10M10 20V4M16 20v-7M21 20H3", soloAdmin: true, Component: Gasto } satisfies Pagina;
