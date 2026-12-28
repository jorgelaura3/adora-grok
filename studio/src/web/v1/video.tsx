// Lo que comparten las pantallas que muestran videos ya pedidos.
import { useEffect, useState } from "react";
import type { VistaVideo } from "../../server/v1/tipos.ts";
import type { Catalogo } from "../../shared/catalog.ts";
import type { EstadoVideo, Etapa } from "../../shared/schemas.ts";
import { api } from "../api.ts";

export type Video = VistaVideo;

export const ESTADO: Record<EstadoVideo, string> = {
  en_cola: "En espera", dirigiendo: "Escribiendo el guion", produciendo: "En producción", por_aprobar: "Esperando tu aprobación", completado: "Listo", fallido: "Falló", cancelado: "Cancelado",
};
const ETAPA: Record<Etapa, string> = {
  guion: "Escribiendo el guion", voz: "Grabando la voz", imagenes: "Creando las imágenes", clips: "Animando las escenas", montaje: "Uniendo todo",
};
/** Ya no avanza por sí solo. */
export const terminado = (v: Video) => v.estado === "completado" || v.estado === "por_aprobar" || v.estado === "fallido" || v.estado === "cancelado";

export function useCatalogo(): Catalogo | undefined {
  const [cat, setCat] = useState<Catalogo>();
  useEffect(() => { api<Catalogo>("/catalog").then(setCat, () => { /* sin catálogo se muestra el id */ }); }, []);
  return cat;
}
/** Nombre de cada temática; mientras no hay catálogo, su id. */
export const nombrarTema = (cat?: Catalogo) => (id: string) => cat?.tematicas.find((t) => t.id === id)?.nombre ?? id;
export const useTemas = () => nombrarTema(useCatalogo());
export const anguloDe = ({ pedido: { item } }: Video) =>
  (item.angulos.length === 1 ? item.angulos[0]!.nombre || item.angulos[0]!.gancho : item.guionPropio ? "Con tu guion" : "");

const archivo = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export function enlaceDescarga(v: Video, ...detalles: (string | number)[]) {
  const nombre = [v.pedido.brief.marca, v.pedido.item.tematica, ...detalles].map((x) => archivo(String(x))).filter(Boolean).join("-");
  return `/api/files/${v.videoKey}?download=${encodeURIComponent(`${nombre}.${v.videoKey!.split(".").at(-1)}`)}`;
}

/** `titulo` es el id de lo que nombra al video. */
export function Avance({ v, titulo }: { v: Video; titulo: string }) {
  const avance = Math.round(Math.min(1, Math.max(0, v.progreso || 0)) * 100);
  return (
    <>
      <p className="v1-estado"><span>{v.etiqueta || (v.estado === "produciendo" && ETAPA[v.etapa]) || ESTADO[v.estado]}</span><span>{avance} %</span></p>
      <progress max={100} value={avance} aria-labelledby={titulo} />
    </>
  );
}

export function Avisos({ avisos, nota = "El video se puede usar. Míralo antes de publicarlo:" }: { avisos: string[]; nota?: string }) {
  if (!avisos.length) return null;
  return (
    <details className="v1-revisar" open={avisos.length <= 3}>
      <summary>{avisos.length === 1 ? "Un detalle para revisar" : `${avisos.length} detalles para revisar`}</summary>
      <p className="muted">{nota}</p>
      <ul>{avisos.map((t) => <li key={t}>{t}</li>)}</ul>
    </details>
  );
}
