import { useEffect, useState, type SyntheticEvent } from "react";
import { Link } from "react-router";
import type { Ejemplo } from "../../server/ejemplos/lista.ts";
import { api } from "../api.ts";
import type { Pagina } from "../main.tsx";
import { useSesion } from "../sesion.ts";
import "./ejemplos.css";

const GRUPOS: { clase: Ejemplo["clase"]; nombre: string; texto: string; aInvitado?: string }[] = [
  { clase: "completo", nombre: "Videos completos", texto: "Con guion, voz, subtítulos y montaje. Debajo de cada uno, qué modelo hizo cada parte.", aInvitado: "Con guion, voz, subtítulos y montaje." },
  { clase: "clip", nombre: "Clips por modelo", texto: "Cuatro segundos cada uno, a partir de la misma imagen." },
  { clase: "imagen", nombre: "Imágenes por modelo", texto: "El mismo pedido, con las mismas fotos del producto." },
  { clase: "voz", nombre: "Voces", texto: "Escúchalas para comparar el tono y el acento." },
];
const archivo = (key: string) => `/api/files/${key}`;
const tiempo = (s: number) => (s < 90 ? `${s} s` : `${Math.round(s / 60)} min`);
const dolares = (n: number) => `${n.toLocaleString("es", { minimumFractionDigits: 2, maximumFractionDigits: n < 0.01 ? 4 : 2 })} USD`;
const datos = (e: Ejemplo) => [e.espera && `Tardó ${tiempo(e.espera)}`, e.costo && `Costó ${dolares(e.costo)}`].filter(Boolean).join(" · ");

/** Dos sonando a la vez no dejan comparar. */
function soloEste(e: SyntheticEvent<HTMLMediaElement>) {
  for (const m of document.querySelectorAll<HTMLMediaElement>(".ejemplos video, .ejemplos audio")) if (m !== e.currentTarget) m.pause();
}
/** A un invitado no le llega con qué se hizo. */
const nombreDe = (e: Ejemplo) => (e.con ? `${e.titulo}, con ${e.con}` : e.titulo);
function Medio({ e }: { e: Ejemplo }) {
  const nombre = nombreDe(e);
  if (e.clase === "imagen") return <a href={archivo(e.key)} target="_blank" rel="noreferrer"><img src={archivo(e.key)} alt={`Imagen de ${nombre}`} loading="lazy" /></a>;
  if (e.clase === "voz") return <audio src={archivo(e.key)} controls preload="none" aria-label={nombre} onPlay={soloEste} />;
  return <video src={archivo(e.key)} poster={e.portada && archivo(e.portada)} controls playsInline preload="none" aria-label={nombre} onPlay={soloEste} />;
}

function Ejemplos() {
  const { invitado } = useSesion();
  const [lista, setLista] = useState<Ejemplo[]>();
  const [error, setError] = useState("");
  useEffect(() => { api<Ejemplo[]>("/ejemplos").then(setLista, (e: Error) => setError(e.message)); }, []);
  return (
    <div className="ejemplos">
      <h1>Ejemplos</h1>
      <p className="muted">{invitado ? "Videos que ya hicimos, para que te hagas una idea antes de gastar." : "Lo que ya hicimos con cada motor y cada modelo, para que compares antes de gastar."} Los tiempos y costos son los de ese día.</p>
      {error && <p className="error" role="alert">No se pudieron cargar los ejemplos. {error}</p>}
      {!lista && !error && <p role="status" className="muted">Cargando ejemplos…</p>}
      {lista?.length === 0 && <p>Aún no hay ejemplos guardados aquí. <Link to="/v1">Crea un video</Link> y lo verás en «Mis videos».</p>}
      {GRUPOS.map((g) => {
        const suyos = lista?.filter((e) => e.clase === g.clase) ?? [];
        return suyos.length > 0 && (
          <section key={g.clase} aria-labelledby={`ejemplos-${g.clase}`}>
            <h2 id={`ejemplos-${g.clase}`}>{g.nombre}</h2>
            <p className="muted">{invitado ? g.aInvitado : g.texto}</p>
            <ul data-clase={g.clase}>
              {suyos.map((e) => (
                <li key={e.id} className="panel">
                  <Medio e={e} />
                  <h3>{e.titulo}</h3>
                  {e.con && <p className="ejemplos-con">{e.con}</p>}
                  {e.detalle && <p>{e.detalle}</p>}
                  {e.modelos && (
                    <dl aria-label={`Modelos de ${nombreDe(e)}`}>
                      {Object.entries(e.modelos).map(([parte, modelo]) => <div key={parte}><dt>{parte}</dt><dd>{modelo}</dd></div>)}
                    </dl>
                  )}
                  {datos(e) && <p className="muted">{datos(e)}</p>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
export default { path: "/ejemplos", label: "Ejemplos", order: 30, grupo: "Biblioteca", icono: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z", Component: Ejemplos } satisfies Pagina;
