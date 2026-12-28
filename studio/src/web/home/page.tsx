import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { Ejemplo } from "../../server/ejemplos/lista.ts";
import { api } from "../api.ts";
import type { Pagina } from "../main.tsx";
import { Icono } from "../marca.tsx";
import { useTemas, type Video } from "../v1/video.tsx";
import "./home.css";

const RAYO = "M13 3 5 13.5h6L10 21l9-11h-6.5z", PASOS = "M4 6h4M4 12h4M4 18h4M12 6h8M12 12h8M12 18h5", COPIAR = "M9 9h11v11H9zM15 9V4H4v11h5";
const FORMAS = [
  { to: "/v1", icono: RAYO, nombre: "Video rápido", texto: "Eliges el estilo, cuentas qué vendes y el video se crea de una vez. Puedes pedir varios juntos." },
  { to: "/v2", icono: PASOS, nombre: "Video paso a paso", texto: "Con personas a cámara, tu producto, tu app o dibujos. Apruebas la estrategia, el guion y a quien sale antes de producir." },
  { to: "/clonar", icono: COPIAR, nombre: "A partir de un anuncio que te gusta", texto: "Subes el anuncio, estudiamos cómo está armado y hacemos uno nuevo con tu producto." },
];

/** Lo que adorna o recuerda: si no se puede cargar, la portada funciona igual. */
function useOpcional<T>(ruta: string, inicial: T): T {
  const [datos, setDatos] = useState(inicial);
  useEffect(() => { api<T>(ruta).then(setDatos, () => {}); }, [ruta]);
  return datos;
}

function Recientes() {
  const { videos } = useOpcional<{ videos: Video[] }>("/videos?limite=5", { videos: [] });
  const tema = useTemas();
  if (!videos.length) return null;
  return (
    <section aria-labelledby="recientes">
      <div className="recientes-cabeza"><h2 id="recientes">Tus últimos videos</h2><Link to="/videos">Ver todos</Link></div>
      <ul className="recientes">
        {videos.map((v) => {
          const imagen = v.escenas.find((e) => e.imagenKey)?.imagenKey, { marca } = v.pedido.brief;
          return (
            <li key={v.id}>
              <Link to={`/videos/${v.id}`}>
                {imagen ? <img src={`/api/files/${imagen}`} alt="" loading="lazy" /> : <span className="sin-imagen" aria-hidden="true">{marca.slice(0, 1).toUpperCase()}</span>}
                <span>{marca}: {tema(v.pedido.item.tematica)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Home() {
  const portadas = useOpcional<Ejemplo[]>("/ejemplos", []).flatMap((e) => (e.clase === "completo" && e.portada ? [e.portada] : []));
  return (
    <div className="inicio">
      <section className="portada">
        <div className="portada-texto">
          <h1>Videos de marketing, de la idea al anuncio</h1>
          <p>Cuenta qué vendes, elige un estilo y recibe un video vertical con guion, voz y subtítulos.</p>
          <Link className="btn" to="/v1">Crear un video rápido</Link>
        </div>
        {portadas.length >= 6 && (
          <div className="portada-videos" aria-hidden="true">
            {[0, 1, 2].map((c) => <div key={c}>{[c, c + 3].map((i) => <img key={i} src={`/api/files/${portadas.at(-1 - i)}`} alt="" />)}</div>)}
          </div>
        )}
      </section>
      <h2>Elige cómo empezar</h2>
      <ul className="panel formas">
        {FORMAS.map((f) => (
          <li key={f.to}><Icono d={f.icono} /><div><Link to={f.to}>{f.nombre}</Link><p>{f.texto}</p></div><Icono d="m9 5 7 7-7 7" /></li>
        ))}
      </ul>
      <Recientes />
    </div>
  );
}
export default { path: "/", label: "Inicio", order: 0, icono: "M4 11 12 4l8 7v9h-5v-6H9v6H4z", Component: Home } satisfies Pagina;
