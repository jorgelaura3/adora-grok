import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useLocation, useNavigate } from "react-router";
import "./guia.css";
import { useSesion } from "../sesion.ts";
import { RECORRIDOS, recorridoDe, type Parada, type Recorrido } from "./recorridos.ts";

const CLAVE = "adora-guia", ESPERA = 6000, AIRE = 8, HUECO = 14, BORDE = 12;
/** Sin almacenamiento no se puede recordar que ya la vio: mejor no mostrarla sola cada vez. */
function vistas(): string[] {
  try { const v: unknown = JSON.parse(localStorage.getItem(CLAVE) ?? "[]"); return Array.isArray(v) ? v as string[] : []; } catch { return RECORRIDOS.map((r) => r.id); }
}
function anotar(ids: string[]) { try { localStorage.setItem(CLAVE, JSON.stringify([...new Set([...vistas(), ...ids])])); } catch { /* se verá otra vez */ } }

const buscar = (p: Parada) => p.sobre.map((s) => document.querySelector<HTMLElement>(s)).find((e) => e?.checkVisibility()) ?? null;

interface Caja { x: number; y: number; w: number; h: number }
/** Junto a lo iluminado, sin taparlo; si no hay sitio, al pie de la pantalla, para que se vea su comienzo. */
function ubicar(c: Caja, w: number, h: number): { left: number; top: number } {
  const W = innerWidth, H = innerHeight, dentro = (v: number, max: number) => Math.max(BORDE, Math.min(v, max - BORDE));
  const centro = { left: dentro(c.x + c.w / 2 - w / 2, W - w), top: dentro(c.y + c.h / 2 - h / 2, H - h) };
  if (c.y + c.h + HUECO + h + BORDE <= H) return { left: centro.left, top: c.y + c.h + HUECO };
  if (c.y - HUECO - h >= BORDE) return { left: centro.left, top: c.y - HUECO - h };
  if (c.x + c.w + HUECO + w + BORDE <= W) return { left: c.x + c.w + HUECO, top: centro.top };
  if (c.x - HUECO - w >= BORDE) return { left: c.x - HUECO - w, top: centro.top };
  return { left: dentro((W - w) / 2, W - w), top: c.y > H / 2 ? BORDE : H - h - BORDE };
}

function Pasos({ recorrido, cerrar }: { recorrido: Recorrido; cerrar(motivo: "fin" | "saltar", a?: string): void }) {
  // Lo que esta pantalla no tiene no se explica.
  const [paradas] = useState(() => recorrido.paradas.filter(buscar));
  const [i, setI] = useState(0);
  const [sitio, setSitio] = useState<{ caja: Caja; tarjeta: { left: number; top: number } }>();
  const dialogo = useRef<HTMLDialogElement>(null), tarjeta = useRef<HTMLDivElement>(null), titulo = useRef<HTMLHeadingElement>(null);
  const parada = paradas[i], ultima = i === paradas.length - 1;

  useLayoutEffect(() => {
    const d = dialogo.current, volver = document.activeElement as HTMLElement | null;
    d?.showModal();
    return () => { d?.close(); volver?.focus?.({ preventScroll: true }); };
  }, []);
  useLayoutEffect(() => {
    if (!parada) return;
    const medir = () => {
      const e = buscar(parada), t = tarjeta.current;
      if (!e || !t) return;
      const r = e.getBoundingClientRect(), y = Math.max(0, r.top - AIRE), x = Math.max(0, r.left - AIRE);
      const caja = { x, y, w: Math.min(innerWidth, r.right + AIRE) - x, h: Math.max(0, Math.min(innerHeight, r.bottom + AIRE) - y) };
      setSitio({ caja, tarjeta: ubicar(caja, t.offsetWidth, t.offsetHeight) });
    };
    const e = buscar(parada);
    e?.scrollIntoView({ block: "center", behavior: "instant" });
    // Centrado puede no dejar sitio a la tarjeta, ni arriba ni abajo: entonces se sube.
    const alto = (tarjeta.current?.offsetHeight ?? 0) + AIRE + HUECO + BORDE;
    if (e && (innerHeight - e.offsetHeight) / 2 < alto) scrollBy({ top: e.getBoundingClientRect().top - AIRE - BORDE, behavior: "instant" });
    medir();
    // Las imágenes y listas que terminan de cargar mueven lo que se señala.
    const o = new ResizeObserver(medir);
    o.observe(document.body);
    addEventListener("resize", medir); addEventListener("scroll", medir, true);
    return () => { o.disconnect(); removeEventListener("resize", medir); removeEventListener("scroll", medir, true); };
  }, [parada]);

  // Escondida no puede recibir el foco: se le da al colocarla.
  const colocada = !!sitio;
  useEffect(() => { if (colocada) titulo.current?.focus({ preventScroll: true }); }, [colocada, i]);

  if (!parada) return null;
  const { caja } = sitio ?? {};
  return (
    <dialog ref={dialogo} className="guia" aria-labelledby="guia-titulo" aria-describedby="guia-texto" onCancel={(e) => { e.preventDefault(); cerrar("saltar"); }}>
      {caja && <div className="guia-luz" style={{ left: caja.x, top: caja.y, width: caja.w, height: caja.h }} />}
      <div ref={tarjeta} className="guia-tarjeta" style={(sitio ? sitio.tarjeta : { visibility: "hidden" }) as CSSProperties}>
        <h2 id="guia-titulo" ref={titulo} tabIndex={-1}>{parada.titulo}</h2>
        <p id="guia-texto">{parada.texto}</p>
        <div className="guia-avance">
          <span>{i + 1} de {paradas.length}</span>
          {!ultima && <button type="button" className="guia-saltar" onClick={() => cerrar("saltar")}>Saltar guía</button>}
        </div>
        <div className="guia-botones">
          {i > 0 && <button type="button" onClick={() => setI(i - 1)}>Atrás</button>}
          {ultima && recorrido.sigue && <button type="button" onClick={() => cerrar("fin")}>Terminar</button>}
          <button type="button" className="primary" onClick={() => (ultima ? cerrar("fin", recorrido.sigue?.a) : setI(i + 1))}>
            {ultima ? recorrido.sigue?.boton ?? "Entendido" : "Siguiente"}
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** Se abre sola la primera vez en cada pantalla. El botón del menú la repite. */
export function Guia({ alAbrir }: { alAbrir(): void }) {
  const { pathname, search } = useLocation(), ir = useNavigate(), { invitado } = useSesion();
  const [abierto, setAbierto] = useState<Recorrido>();
  const [pedida, setPedida] = useState(false);

  useEffect(() => {
    setAbierto(undefined);
    const r = recorridoDe(pathname, invitado);
    // Con parámetros se llega a algo a medias, como un anuncio clonado: no se interrumpe.
    if (!r || (!pedida && (search || vistas().includes(r.id)))) return;
    const hasta = Date.now() + ESPERA;
    const reloj = setInterval(() => {
      const listas = r.paradas.filter(buscar).length;
      // Sola, solo si está todo y nadie ha abierto otra ventana; pedida, con lo que haya al acabar la espera.
      if (listas === r.paradas.length && !document.querySelector("dialog[open]")) { clearInterval(reloj); setAbierto(r); }
      else if (Date.now() > hasta) { clearInterval(reloj); if (pedida && listas) setAbierto(r); setPedida(false); }
    }, 150);
    return () => clearInterval(reloj);
  }, [pathname, search, pedida, invitado]);

  const cerrar = useCallback((motivo: "fin" | "saltar", a?: string) => {
    // Quien la salta no quiere ver ninguna otra.
    anotar(motivo === "saltar" ? RECORRIDOS.map((r) => r.id) : abierto ? [abierto.id] : []);
    setAbierto(undefined); setPedida(false);
    if (a) ir(a);
  }, [abierto, ir]);

  return (
    <>
      <button type="button" className="lado-guia" onClick={() => { alAbrir(); if (!recorridoDe(pathname, invitado)) ir("/"); setPedida(true); }}>Ver la guía</button>
      {abierto && <Pasos key={abierto.id} recorrido={abierto} cerrar={cerrar} />}
    </>
  );
}
