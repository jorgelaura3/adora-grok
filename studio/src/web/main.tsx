import "@fontsource-variable/bricolage-grotesque/wght.css";
import "@fontsource-variable/figtree/wght.css";
import { StrictMode, useEffect, useState, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from "react-router";
import { Guia } from "./guia/Guia.tsx";
import { Icono, Marca } from "./marca.tsx";
import { cargarSesion, useSesion } from "./sesion.ts";
import "./styles.css";

const GRUPOS = ["", "Crear", "Biblioteca", "Ajustes"] as const;
/** Cada pantalla exporta esto desde su `page.tsx` y aparece sola en el menú, en su grupo. */
export interface Pagina { path: string; label?: string; order?: number; grupo?: (typeof GRUPOS)[number]; icono?: string; /** Un invitado no la ve. */ soloAdmin?: true; /** El administrador no la ve. */ soloInvitado?: true; Component: ComponentType }

const mods = import.meta.glob<{ default: Pagina | Pagina[] }>("./**/page.tsx", { eager: true });
const todas = Object.values(mods).flatMap((m) => m.default).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));

function Marco() {
  const { pathname } = useLocation();
  const sesion = useSesion();
  const paginas = todas.filter((p) => !(sesion.invitado ? p.soloAdmin : p.soloInvitado)), menu = paginas.filter((p) => p.label);
  const [abierto, setAbierto] = useState(false);
  useEffect(() => {
    setAbierto(false);
    const suya = menu.find((p) => p.path !== "/" && (pathname === p.path || pathname.startsWith(`${p.path}/`)));
    document.title = suya ? `${suya.label} | Adora AI` : "Adora AI";
  }, [pathname]);
  return (
    <div className="marco">
      <a className="saltar" href="#contenido">Saltar al contenido</a>
      <header className="lado" data-abierto={abierto || undefined} onKeyDown={(e) => { if (e.key === "Escape") setAbierto(false); }}>
        <Link to="/" className="lado-marca"><Marca />Adora AI</Link>
        <button type="button" className="lado-boton" aria-expanded={abierto} aria-controls="menu" onClick={() => setAbierto(!abierto)}>{abierto ? "Cerrar" : "Menú"}</button>
        <nav id="menu" aria-label="Principal">
          {GRUPOS.map((g) => {
            const suyas = menu.filter((p) => (p.grupo ?? "") === g);
            return suyas.length > 0 && (
              <div key={g} role={g ? "group" : undefined} aria-label={g || undefined}>
                {g && <p aria-hidden="true">{g}</p>}
                {suyas.map((p) => <NavLink key={p.path} to={p.path} end={p.path === "/"}>{p.icono && <Icono d={p.icono} />}{p.label}</NavLink>)}
              </div>
            );
          })}
        </nav>
        <Guia alAbrir={() => setAbierto(false)} />
        {sesion.salir && (
          <form className="lado-sesion" method="post" action="/salir">
            <span>{sesion.nombre}</span><button>Salir</button>
          </form>
        )}
      </header>
      <main id="contenido" tabIndex={-1}>
        <Routes>
          {paginas.map((p) => <Route key={p.path} path={p.path} element={<p.Component />} />)}
          <Route path="*" element={<><h1>Página no encontrada</h1><p><Link to="/">Ir al inicio</Link></p></>} />
        </Routes>
      </main>
    </div>
  );
}

void cargarSesion().then(() => createRoot(document.getElementById("root")!).render(<StrictMode><BrowserRouter><Marco /></BrowserRouter></StrictMode>));
