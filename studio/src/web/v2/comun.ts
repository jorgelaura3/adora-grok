// Lo que comparten las pantallas de V2: datos del servidor, borradores y nombres de los estados.
import { useEffect, useRef, useState } from "react";
import type { EstadoPaso, IdPaso, Pasos, VistaPaso, VistaProyecto } from "../../server/v2/projects/tipos.ts";
import type {} from "../../server/v2/production/tipos.ts";
import type { Catalogo } from "../../shared/catalog.ts";
import { api } from "../api.ts";
import { mensaje } from "../v1/ideas.ts";

/** Pide `ruta` una vez y otra cuando cambia `clave`. Con `ruta` null no pide nada. */
export function useCarga<T>(ruta: string | null, clave: string | number = "") {
  const [r, setR] = useState<{ ruta: string; datos?: T; error?: string }>();
  const [vuelta, setVuelta] = useState(0);
  useEffect(() => {
    if (!ruta) return;
    const corte = new AbortController();
    setR((a) => (a?.ruta === ruta ? { ruta, datos: a.datos } : undefined));
    api<T>(ruta, { signal: corte.signal }).then((datos) => setR({ ruta, datos }), (e) => {
      if (!corte.signal.aborted) setR((a) => ({ ruta, datos: a?.datos, error: mensaje(e) }));
    });
    return () => corte.abort();
  }, [ruta, clave, vuelta]);
  const vigente = r?.ruta === ruta ? r : undefined;
  return { datos: vigente?.datos, error: vigente?.error, reintentar: () => setVuelta((n) => n + 1) };
}

/** El catálogo solo con los formatos que ya se pueden producir. */
export function useCatalogo() {
  const cat = useCarga<Catalogo>("/catalog"), listos = useCarga<{ formatos: string[] }>("/produccion/formatos");
  return {
    cat: cat.datos,
    formatos: cat.datos && listos.datos && cat.datos.formatos.filter((f) => listos.datos!.formatos.includes(f.id)),
    error: cat.error ?? listos.error,
    reintentar() { cat.reintentar(); listos.reintentar(); },
  };
}

type Mapa = Record<string, unknown>;
const leer = (clave: string): Mapa => {
  try { const x = JSON.parse(localStorage.getItem(clave) ?? "null"); return x && typeof x === "object" ? x : {}; } catch { return {}; }
};
export interface Borradores {
  de<T>(id: string): T | undefined;
  /** Con undefined se descarta. */
  poner<T>(id: string, v: T | undefined | ((antes: T | undefined) => T | undefined)): void;
  /** Hay algo escrito sin guardar en lo que empieza por `prefijo`. */
  hay(prefijo: string): boolean;
}
/** Lo que se está escribiendo y todavía no se envió. Sobrevive a cambiar de paso y a recargar. */
export function useBorradores(clave: string): Borradores {
  const [todo, setTodo] = useState(() => leer(clave));
  useEffect(() => {
    try { if (Object.keys(todo).length) localStorage.setItem(clave, JSON.stringify(todo)); else localStorage.removeItem(clave); } catch { /* sin almacenamiento se sigue en memoria */ }
  }, [clave, todo]);
  return {
    de: <T>(id: string) => todo[id] as T | undefined,
    poner: (id, v) => setTodo((a) => {
      const { [id]: antes, ...resto } = a;
      const nuevo = typeof v === "function" ? (v as (x: unknown) => unknown)(antes) : v;
      return nuevo === undefined ? resto : { ...resto, [id]: nuevo };
    }),
    hay: (prefijo) => Object.keys(todo).some((k) => k.startsWith(prefijo)),
  };
}
export const claveBorrador = (id: string) => `studio.v2.${id}`;

export const ESTADO: Record<EstadoPaso, string> = {
  pendiente: "por hacer", generando: "en marcha", listo: "por aprobar", aprobado: "aprobado", fallido: "con error", desactualizado: "por revisar",
};
export const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Lo que recibe la pantalla de cada paso. */
export interface PropsPaso<K extends IdPaso = IdPaso> {
  p: VistaProyecto; paso: VistaPaso<K>; cat: Catalogo; bor: Borradores;
  /** Se puede cambiar: ni aprobado, ni en marcha, ni a la espera de un paso anterior. */
  editable: boolean;
  /** Llama a una ruta del proyecto y muestra lo que responde. Se usa dentro de `hacer`. */
  llamar(ruta: string, body?: unknown, method?: string): Promise<VistaProyecto>;
  /** Una acción a la vez; true si salió bien. Su error se lee con `error(en)`. */
  hacer(en: string, tarea: () => Promise<unknown>): Promise<boolean>;
  error(en: string): string | undefined;
  ocupado: boolean;
  ir(paso: IdPaso): void;
  recargar(): void;
  /** Aprueba y pone en marcha el paso siguiente si solo falta pedirlo. `antes` guarda lo que haga falta. */
  aprobar(o?: { aceptar?: boolean; antes?: () => Promise<VistaProyecto> }): void;
}
export const pasoDe = <K extends IdPaso>(p: VistaProyecto, id: K) => p.pasos.find((x) => x.id === id) as VistaPaso<K> | undefined;
export const datosDe = (p: VistaProyecto): Pasos["datos"] => pasoDe(p, "datos")!.datos!;

/** Lleva el foco al elemento cuando `cuando` cambia, pero no al abrir la pantalla. */
export function useFoco<E extends HTMLElement>(cuando: unknown) {
  const ref = useRef<E>(null), previo = useRef(cuando);
  useEffect(() => {
    if (previo.current === cuando) return;
    previo.current = cuando;
    window.scrollTo(0, 0);
    ref.current?.focus({ preventScroll: true });
  }, [cuando]);
  return ref;
}
