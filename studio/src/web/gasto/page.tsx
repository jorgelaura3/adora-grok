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

/** Lo que responde esa ruta en el periodo elegido; `datos` falta mientras carga. */
function usePeriodo<T>(ruta: string) {
  const [periodo, setPeriodo] = useState<Periodo>("mes");
  const [r, setR] = useState<{ periodo: Periodo; datos?: T; error?: string }>();
  useEffect(() => {
    const corte = new AbortController();
    api<T>(`${ruta}?${new URLSearchParams(rango(periodo))}`, { signal: corte.signal }).then(
      (datos) => setR({ periodo, datos }),
      (e: Error) => { if (!corte.signal.aborted) setR({ periodo, error: e.message }); },
    );
    return () => corte.abort();
  }, [ruta, periodo]);
  const { datos, error } = r?.periodo === periodo ? r : {};
  const botones = (
    <div className="row" role="group" aria-label="Periodo">
      {PERIODOS.map(([id, nombre]) => <button key={id} type="button" aria-pressed={id === periodo} onClick={() => setPeriodo(id)}>{nombre}</button>)}
    </div>
  );
  return { periodo, datos, error, botones };
}

function Detalle({ p, nota, etiqueta }: { p: GastoPersona; nota(c: Cuenta): string; etiqueta: string }) {
  return (
    <ul aria-label={etiqueta}>
      {p.detalle.map((d) => (
        <li key={`${d.tipo}-${d.id}`}>
          <div><Titulo d={d} /><small>{[tipoDe(d), dia(d.ultimo), d.de && `lo pidió ${d.de}`, d.borrado && "borrado"].filter(Boolean).join(" · ")}</small></div>
          <div><span className="gasto-usd">{usd(d.usd)}</span><small>{nota(d)}</small></div>
        </li>
      ))}
    </ul>
  );
}
const cuantos = (n: number) => (n === 1 ? "1 video" : `${n} videos`);

function Gasto() {
  const { periodo, datos, error, botones } = usePeriodo<{ personas: GastoPersona[] }>("/gasto"), personas = datos?.personas;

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
        {botones}
        <button type="button" disabled={!personas?.some((p) => p.detalle.length)} onClick={descargar}>Descargar CSV</button>
      </div>
      {error && <p className="error" role="alert">No se pudo cargar el gasto. {error}</p>}
      <p role="status" className="muted">{!personas && !error ? "Cargando el gasto…" : personas && !personas.length ? "Nadie ha pedido nada en este periodo." : ""}</p>
      <div className="gasto-lista">
        {personas?.map((p) => (
          <details key={p.id} className="panel">
            <summary>
              <span><strong>{p.nombre}</strong><span>{cuantos(p.videos)}</span><span className="gasto-usd">{usd(p.usd)}</span></span>
            </summary>
            {origen(p) && <p className="muted">Total: {origen(p)}.</p>}
            {p.detalle.length ? (
              <Detalle p={p} nota={origen} etiqueta={`Detalle de ${p.nombre}`} />
            ) : <p className="muted">Todavía no hay gasto.</p>}
          </details>
        ))}
      </div>
    </>
  );
}

/** Al invitado nadie le ha cobrado todavía: solo le importa si el número puede moverse. */
const aproximado = ({ estimado, sinPrecio }: Cuenta) => (estimado ? "aproximado" : sinPrecio ? "sin precio" : "");

function MiUso() {
  const { datos: yo, error, botones } = usePeriodo<GastoPersona>("/mi-uso");
  return (
    <>
      <h1>Mi uso</h1>
      <p className="muted">Lo que has acumulado al crear en el estudio. Cuenta también las correcciones y los videos que borraste. El importe final te lo confirma quien administra el estudio.</p>
      <div className="gasto-cabeza">{botones}</div>
      {error && <p className="error" role="alert">No se pudo cargar tu uso. {error}</p>}
      <div role="status" aria-label="Acumulado">
        {yo ? <section className="panel gasto-total"><p className="gasto-usd">{usd(yo.usd)}</p><p className="muted">Acumulado en {cuantos(yo.videos)}{yo.estimado > 0 && ". Una parte es aproximada"}.</p></section>
          : !error && <p className="muted">Cargando tu uso…</p>}
      </div>
      {yo && (yo.detalle.length ? <section className="panel gasto-lista"><h2>En qué se fue</h2><Detalle p={yo} nota={aproximado} etiqueta="Detalle de mi uso" /></section>
        : <p className="muted">No has creado nada en este periodo.</p>)}
    </>
  );
}
const ICONO = "M4 20V10M10 20V4M16 20v-7M21 20H3";
export default [
  { path: "/gasto", label: "Gasto por invitado", order: 95, grupo: "Ajustes", icono: ICONO, soloAdmin: true, Component: Gasto },
  { path: "/mi-uso", label: "Mi uso", order: 95, grupo: "Ajustes", icono: ICONO, soloInvitado: true, Component: MiUso },
] satisfies Pagina[];
