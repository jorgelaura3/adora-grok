import { useEffect, useState } from "react";
import type { TablaModelos } from "../../server/engines/modelos/module.ts";
import { api } from "../api.ts";
import type { Pagina } from "../main.tsx";
import "./modelos.css";

type Modelo = TablaModelos["modelos"][number];
type Uso = TablaModelos["usos"][number];
const GRUPOS: { nombre: string; usos: readonly Uso["id"][] }[] = [
  { nombre: "Texto", usos: ["text"] }, { nombre: "Imagen", usos: ["image"] }, { nombre: "Clips", usos: ["video", "video-voz"] },
  { nombre: "Voz", usos: ["voice"] }, { nombre: "Música", usos: ["music"] },
];
const actual = (m: Modelo) => m.proveedores.find((p) => p.id === m.proveedor)!;

function Modelos() {
  const [tabla, setTabla] = useState<TablaModelos>();
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState("");
  useEffect(() => {
    api<TablaModelos>("/modelos").then(setTabla, (e: Error) => setError(e.message));
  }, []);
  async function guardar(ruta: "uso" | "proveedor", body: object, hecho: string) {
    setGuardando(true); setError(""); setAviso("");
    try { setTabla(await api<TablaModelos>(`/modelos/${ruta}`, { method: "PUT", body })); setAviso(hecho); }
    catch (e) { setError((e as Error).message); }
    finally { setGuardando(false); }
  }
  const enUso = (m: Modelo) => tabla!.usos.filter((u) => u.modelo === m.id);
  /** Grok Bot tiene un solo proveedor y sirve para todo: solo se elige arriba. */
  const conProveedor = tabla?.modelos.filter((m) => m.usos.length < tabla.usos.length) ?? [];
  const faltan = new Map(tabla?.modelos.filter((m) => enUso(m).length).map(actual).filter((p) => p.falta).map((p) => [p.id, p]));

  return (
    <>
      <h1>Modelos</h1>
      <p className="muted">Elige qué modelo hace cada parte y con qué proveedor se paga. Vale para los pedidos nuevos; los que están en marcha terminan donde empezaron.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!tabla && !error && <p role="status" className="muted">Cargando modelos…</p>}
      {tabla && (
        <>
          <p role="status" className="modelos-aviso">{guardando ? "Guardando…" : aviso}</p>
          {[...faltan.values()].map((p) => <p key={p.id} className="panel modelos-falta">{p.nombre} no está listo: {p.falta}.</p>)}

          <section aria-labelledby="usos">
            <h2 id="usos" className="modelos-titulo">Qué modelo se usa</h2>
            <div className="grid modelos-usos">
              {tabla.usos.map((u) => (
                <label key={u.id} className="panel">
                  {u.nombre}
                  <select value={u.modelo} disabled={guardando}
                    onChange={(e) => {
                      const m = tabla.modelos.find((x) => x.id === e.target.value)!;
                      void guardar("uso", { uso: u.id, modelo: m.id }, `${u.nombre}: ahora con ${m.nombre}.`);
                    }}>
                    {tabla.modelos.filter((m) => m.usos.includes(u.id)).map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
                  </select>
                  <small className="muted">{(({ nombre, precio }) => `${nombre} · ${precio ?? "Precio desconocido"}`)(actual(tabla.modelos.find((m) => m.id === u.modelo)!))}</small>
                </label>
              ))}
            </div>
          </section>

          <section aria-labelledby="proveedores">
            <h2 id="proveedores" className="modelos-titulo">Proveedor de cada modelo</h2>
            <table className="modelos-tabla">
              <thead><tr><th scope="col">Modelo</th><th scope="col">Proveedor</th><th scope="col">Precio</th></tr></thead>
              {GRUPOS.map((g) => (
                <tbody key={g.nombre}>
                  <tr className="modelos-grupo"><th scope="rowgroup" colSpan={3}>{g.nombre}</th></tr>
                  {conProveedor.filter((m) => m.usos.some((u) => g.usos.includes(u))).map((m) => (
                    <tr key={m.id}>
                      <th scope="row">{m.nombre}{enUso(m).length > 0 && <small> En uso</small>}</th>
                      <td>
                        {m.proveedores.length === 1 ? actual(m).nombre : (
                          <select aria-label={`Proveedor de ${m.nombre}`} value={m.proveedor} disabled={guardando}
                            onChange={(e) => {
                              const p = m.proveedores.find((x) => x.id === e.target.value)!;
                              void guardar("proveedor", { modelo: m.id, proveedor: p.id }, `${m.nombre}: ahora con ${p.nombre}.`);
                            }}>
                            {m.proveedores.map((p) => <option key={p.id} value={p.id}>{p.nombre}{p.falta ? " (falta la clave)" : ""}</option>)}
                          </select>
                        )}
                      </td>
                      <td>{actual(m).precio ?? "Desconocido"}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </section>
        </>
      )}
    </>
  );
}
export default { path: "/modelos", label: "Modelos", order: 90, grupo: "Ajustes", icono: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4", soloAdmin: true, Component: Modelos } satisfies Pagina;
