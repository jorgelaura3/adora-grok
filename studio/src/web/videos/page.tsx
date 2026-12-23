import type { Pagina } from "../main.tsx";
import { Biblioteca } from "./Biblioteca.tsx";
import { Detalle } from "./Detalle.tsx";
import "./videos.css";

export default [
  { path: "/videos", label: "Mis videos", order: 20, Component: Biblioteca },
  { path: "/videos/:id", Component: Detalle },
] satisfies Pagina[];
