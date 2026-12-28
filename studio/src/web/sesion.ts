import type { VistaSesion } from "../server/access/sesion.ts";
import { api } from "./api.ts";

/** Si no se puede preguntar, se muestra lo mínimo; de todos modos es el servidor quien decide qué entrega. */
let actual: VistaSesion = { modo: "invitado", nombre: "", salir: false };
/** Se espera antes de pintar: así nadie ve aparecer y desaparecer lo que no es para su modo. */
export const cargarSesion = () => api<VistaSesion>("/sesion").then((s) => { actual = s; }, () => {});
/** No cambia mientras la página está abierta: entrar y salir la recargan. */
export const useSesion = () => ({ ...actual, invitado: actual.modo === "invitado" });
