import type { Pagina } from "../main.tsx";
import "../v1/v1.css";
import "../videos/videos.css";
import { Inicio } from "./Inicio.tsx";
import { Nuevo } from "./Nuevo.tsx";
import { Proyecto } from "./Proyecto.tsx";
import "./v2.css";

export default [
  { path: "/v2", label: "Paso a paso", order: 12, Component: Inicio },
  { path: "/v2/nuevo", Component: Nuevo },
  { path: "/v2/:id", Component: Proyecto },
] satisfies Pagina[];
