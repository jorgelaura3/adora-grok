import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Catalogo, type Formato, type Opcion, type Tematica } from "../../shared/catalog.ts";
import type { Brief } from "../../shared/schemas.ts";
import { ErrorDefinitivo, type Modulo } from "../contracts.ts";

export interface ServicioCatalogo {
  todo: Catalogo;
  tematica(id: string): Tematica;
  formato(id: string): Formato;
  opcion(grupo: keyof Catalogo["opciones"], id: string): Opcion;
  pais(id: string): Catalogo["paises"][number];
  /** Lo que se dice y se lee en el botón final: lo que escribió la persona o lo que toca según el destino. */
  llamado(brief: Pick<Brief, "destino" | "cierre">): string;
}
declare module "../contracts.ts" { interface Servicios { catalogo: ServicioCatalogo } }

const DATOS = join(import.meta.dirname, "data");

/** Lee los JSON de la carpeta; agregar una temática es editar datos. */
export function cargarCatalogo(dir = DATOS): Catalogo {
  const leer = (n: string) => JSON.parse(readFileSync(join(dir, `${n}.json`), "utf8"));
  return Catalogo.parse({ tematicas: leer("tematicas"), formatos: leer("formatos"), opciones: leer("opciones"), ...leer("mercado") });
}

export function crearCatalogo(todo: Catalogo): ServicioCatalogo {
  const buscar = <T extends { id: string }>(lista: T[], id: string, que: string) => {
    const x = lista.find((e) => e.id === id);
    if (!x) throw new ErrorDefinitivo(`No existe ${que} «${id}».`);
    return x;
  };
  return {
    todo,
    tematica: (id) => buscar(todo.tematicas, id, "la temática"),
    formato: (id) => buscar(todo.formatos, id, "el formato"),
    opcion: (g, id) => buscar(todo.opciones[g], id, `la opción de ${g}`),
    pais: (id) => buscar(todo.paises, id, "el país"),
    llamado: ({ destino, cierre }) => cierre?.boton || buscar(todo.destinos, destino, "el destino").descripcion,
  };
}

export default {
  name: "catalogo",
  order: 5,
  setup(ctx) {
    ctx.services.catalogo = crearCatalogo(cargarCatalogo());
    ctx.app.get("/api/catalog", (c) => c.json(ctx.services.catalogo.todo));
  },
} satisfies Modulo;
