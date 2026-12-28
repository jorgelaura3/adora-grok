import type { Pagina } from "../main.tsx";
import { Asistente } from "./Asistente.tsx";
import { Lote } from "./Lote.tsx";
import "./v1.css";

export default [
  { path: "/v1", label: "Crear video", order: 10, grupo: "Crear", icono: "M13 3 5 13.5h6L10 21l9-11h-6.5z", Component: Asistente },
  { path: "/v1/lote/:lote", Component: Lote },
] satisfies Pagina[];
