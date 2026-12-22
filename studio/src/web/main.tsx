import { StrictMode, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, NavLink, Route, Routes } from "react-router";
import "./styles.css";

/** Cada pantalla exporta esto desde su `page.tsx` y aparece sola en el menú. */
export interface Pagina { path: string; label?: string; order?: number; Component: ComponentType }

const mods = import.meta.glob<{ default: Pagina | Pagina[] }>("./**/page.tsx", { eager: true });
const paginas = Object.values(mods).flatMap((m) => m.default).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <header className="top">
        <strong>Jimmy Studio</strong>
        <nav aria-label="Principal">
          {paginas.filter((p) => p.label).map((p) => <NavLink key={p.path} to={p.path} end={p.path === "/"}>{p.label}</NavLink>)}
        </nav>
      </header>
      <main>
        <Routes>
          {paginas.map((p) => <Route key={p.path} path={p.path} element={<p.Component />} />)}
          <Route path="*" element={<h1>Página no encontrada</h1>} />
        </Routes>
      </main>
    </BrowserRouter>
  </StrictMode>,
);
