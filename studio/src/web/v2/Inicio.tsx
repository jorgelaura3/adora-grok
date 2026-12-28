import { useState } from "react";
import { Link } from "react-router";
import type { ServicioProyectos } from "../../server/v2/projects/tipos.ts";
import type { Formato } from "../../shared/catalog.ts";
import { api } from "./campos.ts";
import { useSeguir } from "../v1/seguir.ts";
import { ESTADO, mayuscula, useBorradores, useCatalogo } from "./comun.ts";
import { minFotos } from "./ficha.ts";
import { CLAVE_NUEVO } from "./Nuevo.tsx";

const TANDA = 4;
const PASO: Record<string, string> = { datos: "Datos", estrategia: "Estrategia", angulos: "Ángulos", guiones: "Guiones", avatar: "Personas", produccion: "Producción" };

function Proyectos({ nombre }: { nombre(formato: string): string }) {
  const [cuantos, setCuantos] = useState(TANDA);
  const { datos, aviso } = useSeguir(`${cuantos}`, (signal) => api<ReturnType<ServicioProyectos["recientes"]>>(`/proyectos?limite=${cuantos}`, { signal }), (r) => r.proyectos.some((p) => p.estado === "generando"));
  if (aviso) return <p role="alert" className="error">{aviso}</p>;
  if (!datos) return <p role="status">Buscando tus proyectos…</p>;
  if (!datos.proyectos.length) return null;
  return (
    <section aria-labelledby="proyectos">
      <h2 id="proyectos">Tus proyectos</h2>
      <ul className="grid v2-proyectos">
        {datos.proyectos.map((p) => (
          <li key={p.id} className="panel vid-tarjeta">
            <h3><Link to={`/v2/${p.id}`} aria-describedby={`estado-${p.id}`}>{p.nombre}</Link></h3>
            <p className="muted">{nombre(p.formato)}</p>
            <p id={`estado-${p.id}`} className="vid-estado" data-estado={p.estado === "fallido" ? "fallido" : p.actual ? undefined : "completado"}>
              {p.actual && p.estado ? `${PASO[p.actual] ?? p.actual}: ${ESTADO[p.estado]}` : "Terminado"}
            </p>
            <p className="muted vid-fecha"><time dateTime={p.actualizado}>{new Date(p.actualizado).toLocaleString("es", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</time>{p.pedidoPor && ` · ${p.pedidoPor}`}</p>
          </li>
        ))}
      </ul>
      {datos.siguiente !== null && cuantos < 100 && <button type="button" className="vid-mas" onClick={() => setCuantos(Math.min(100, cuantos + 12))}>Ver más proyectos</button>}
    </section>
  );
}

const quien = (f: Formato) => ["Sin personas", "1 persona", "2 personas"][f.personas];
/** Lo que hay que tener a mano; lo opcional no se anuncia. */
const pide = (f: Formato) => (f.archivo?.tipo === "video" ? `Necesitas: ${f.archivo.etiqueta.toLowerCase()}` : minFotos(f) ? `Necesitas: ${f.archivo!.etiqueta.toLowerCase()}` : "");

export function Inicio() {
  const { cat, formatos, error, reintentar } = useCatalogo();
  const pendiente = useBorradores(CLAVE_NUEVO).de<string>("formato");
  const aMedias = formatos?.find((f) => f.id === pendiente);
  return (
    <div className="v1 v2">
      <h1>Video paso a paso</h1>
      <p className="muted">Avanzas por partes: estrategia, ángulos, guion, personas y producción. En cada una apruebas o pides cambios antes de seguir.</p>
      <Proyectos nombre={(id) => cat?.formatos.find((f) => f.id === id)?.nombre ?? id} />
      <h2>Empieza un video: elige el formato</h2>
      <p className="muted">La duración de cada formato es una sugerencia: después puedes elegir otra, de 10 segundos a 3 minutos.</p>
      {aMedias && <p className="panel">Dejaste un video a medio llenar. <Link to={`/v2/nuevo?formato=${aMedias.id}`}>Seguir con «{aMedias.nombre}»</Link></p>}
      {error && <div role="alert"><p className="error">No se pudieron cargar los formatos. {error}</p><button type="button" onClick={reintentar}>Intentar otra vez</button></div>}
      {!formatos && !error && <p role="status">Cargando formatos…</p>}
      {formatos && ([["Con personas", true], ["Sin personas", false]] as const).map(([titulo, conGente]) => {
        const suyos = formatos.filter((f) => f.personas > 0 === conGente);
        return suyos.length > 0 && (
          <section key={titulo} aria-label={titulo}>
            <h3 className="v2-grupo">{titulo}</h3>
            <ul className="grid v2-formatos">
              {suyos.map((f) => (
                <li key={f.id} className="panel vid-tarjeta">
                  <h4><Link to={`/v2/nuevo?formato=${f.id}`} aria-describedby={`f-${f.id}`}>{f.nombre}</Link></h4>
                  <p id={`f-${f.id}`}>{f.resumen}</p>
                  <p className="muted v1-datos"><span>Sugerido: {f.duracion[0]} a {f.duracion[1]} s</span>{conGente && <span>{quien(f)}</span>}{pide(f) && <span>{pide(f)}</span>}</p>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
