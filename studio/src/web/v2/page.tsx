import type { Pagina } from "../main.tsx";
import "../v1/v1.css";
import "../videos/videos.css";
import { Inicio } from "./Inicio.tsx";
import { Nuevo } from "./Nuevo.tsx";
import { Proyecto } from "./Proyecto.tsx";
import "./v2.css";

export default [
  { path: "/v2", label: "Paso a paso", order: 11, grupo: "Crear", icono: "M4 6h4M4 12h4M4 18h4M12 6h8M12 12h8M12 18h5", Component: Inicio },
  { path: "/v2/nuevo", Component: Nuevo },
  { path: "/v2/:id", Component: Proyecto },
] satisfies Pagina[];
