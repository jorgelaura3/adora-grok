import { Link } from "react-router";
import type { Pagina } from "../main.tsx";

const MOTORES = [
  { to: "/v1", nombre: "Video rápido", texto: "Eliges el estilo, cuentas qué vendes y el video se crea de una vez. Puedes pedir varios juntos.", boton: "Crear un video rápido" },
  { to: "/v2", nombre: "Video paso a paso", texto: "Con personas a cámara, tu producto, tu app o dibujos. Apruebas la estrategia, el guion y a quien sale antes de producir.", boton: "Empezar paso a paso" },
];
function Home() {
  return (
    <>
      <section className="hero">
        <h1>Videos de marketing, de la idea al anuncio</h1>
        <p>Cuenta qué vendes, elige un estilo y recibe un video vertical con guion, voz y subtítulos.</p>
      </section>
      <div className="grid">
        {MOTORES.map((m) => (
          <section key={m.to} className="panel" aria-label={m.nombre}>
            <h2 style={{ margin: 0, fontSize: "1.2rem" }}>{m.nombre}</h2>
            <p className="muted">{m.texto}</p>
            <Link className="btn primary" to={m.to}>{m.boton}</Link>
          </section>
        ))}
      </div>
    </>
  );
}
export default { path: "/", label: "Inicio", order: 0, Component: Home } satisfies Pagina;
