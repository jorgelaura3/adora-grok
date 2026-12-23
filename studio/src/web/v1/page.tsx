import type { Pagina } from "../main.tsx";
import { Asistente } from "./Asistente.tsx";
import { Lote } from "./Lote.tsx";
import "./v1.css";

export default [
  { path: "/v1", label: "Crear video", order: 10, Component: Asistente },
  { path: "/v1/lote/:lote", Component: Lote },
] satisfies Pagina[];
