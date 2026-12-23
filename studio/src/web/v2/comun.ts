// Lo que comparten las pantallas de V2: datos del servidor, borradores y nombres de los estados.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { EstadoPaso, IdPaso, Pasos, VistaPaso, VistaProyecto } from "../../server/v2/projects/tipos.ts";
import type {} from "../../server/v2/production/tipos.ts";
import type { Catalogo } from "../../shared/catalog.ts";
import { api } from "./campos.ts";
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
  claves: string[];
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
    claves: Object.keys(todo),
    hay: (prefijo) => Object.keys(todo).some((k) => k.startsWith(prefijo)),
  };
}
/** Lo que se escribía sobre algo que ya no está, p. ej. porque el paso se hizo otra vez en otra ventana. */
export function huerfanos(p: VistaProyecto, { claves, de }: Pick<Borradores, "claves" | "de">): { clave: string; paso: string }[] {
  const { estrategia, angulos, guiones } = Object.fromEntries(p.pasos.filter((x) => x.estado !== "generando").map((x) => [x.id, x.datos])) as Partial<Pasos>;
  const falta = (clave: string) => {
    const [paso, id = ""] = clave.split(".");
    if (paso === "angulos") return !!angulos && id !== "nuevo" && !angulos.propuestos.some((a) => a.id === id);
    if (paso === "guiones") return !!guiones && !guiones.guiones.some((g) => g.id === id);
    if (paso !== "estrategia" || !estrategia) return false;
    if (id.startsWith("supuesto-")) return !estrategia.supuestos.some((s) => `supuesto-${s.id}` === id);
    if (id !== "dolores" && id !== "deseos" && id !== "objeciones") return false;
    return !!de<{ id?: string }[]>(clave)?.some((i) => i.id && !estrategia[id].some((x) => x.id === i.id));
  };
  return claves.filter(falta).map((clave) => ({ clave, paso: clave.split(".")[0]! }));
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
  /** Quita el error de esa acción si ya no viene al caso. */
  olvidar(en: string): void;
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

const sinFoco = () => document.activeElement === document.body || !document.activeElement;
/** Un botón que se desactiva mientras trabaja pierde el foco: se le devuelve al terminar. */
export function useDevolverFoco(ocupado: boolean) {
  const previo = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (ocupado) { previo.current = document.activeElement; return; }
    if (previo.current instanceof HTMLElement && previo.current.isConnected && sinFoco()) previo.current.focus({ preventScroll: true });
    previo.current = null;
  }, [ocupado]);
}
/** Al cerrarse un editor, el foco vuelve al botón que lo abre (`data-editar` con su clave) o, si ya no está, al título de su parte (`data-parte`). */
export function useFocoAlCerrar(claves: string[], otro: { current: HTMLElement | null }) {
  const previas = useRef(claves), firma = claves.join("|");
  useEffect(() => {
    const cerrada = previas.current.find((k) => k.includes(".") && !claves.includes(k));
    previas.current = claves;
    if (!cerrada || !sinFoco()) return;
    const el = (atributo: string, valor: string) => document.querySelector<HTMLElement>(`[${atributo}="${CSS.escape(valor)}"]`);
    (el("data-editar", cerrada) ?? el("data-parte", cerrada.slice(0, cerrada.lastIndexOf("."))) ?? otro.current)?.focus();
  }, [firma]);
}
