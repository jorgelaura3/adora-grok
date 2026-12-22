import type { Pagina } from "../main.tsx";

function Home() {
  return (
    <section className="hero">
      <h1>Videos de marketing, de la idea al anuncio</h1>
      <p>Cuenta qué vendes, elige un estilo y recibe un video vertical con guion, voz y subtítulos.</p>
    </section>
  );
}
export default { path: "/", label: "Inicio", order: 0, Component: Home } satisfies Pagina;
