import type { Pagina } from "../main.tsx";
import { Biblioteca } from "./Biblioteca.tsx";
import { Detalle } from "./Detalle.tsx";
import "./videos.css";

export default [
  { path: "/videos", label: "Mis videos", order: 20, grupo: "Biblioteca", icono: "M7 3h10v18H7zM10.5 9.5v5l4-2.5z", Component: Biblioteca },
  { path: "/videos/:id", Component: Detalle },
] satisfies Pagina[];
