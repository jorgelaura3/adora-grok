import { useEffect, useRef, useState } from "react";
import { api } from "./campos.ts";
import { MAX_MB, motivoRechazo, subir } from "../clone/subir.ts";
import { mensaje } from "../v1/ideas.ts";
import { MensajeError } from "../v1/campos.tsx";

export interface Foto { key: string; nombre: string }
interface PropsFotos {
  id: string; etiqueta: string; ayuda: string; min?: number; max: number; fotos: Foto[]; error?: string;
  cambiar(f: (antes: Foto[]) => Foto[]): void;
  /** Cuántas se están subiendo. */
  alSubir?(n: number): void;
}
export function Fotos({ id, etiqueta, ayuda, min = 0, max, fotos, error, cambiar, alSubir }: PropsFotos) {
  const [cola, setCola] = useState<{ id: string; nombre: string; error?: string }[]>([]);
  const subiendo = cola.filter((s) => !s.error).length, libres = max - fotos.length - subiendo;
  const avisar = useRef(alSubir);
  avisar.current = alSubir;
  useEffect(() => { avisar.current?.(subiendo); return () => avisar.current?.(0); }, [subiendo]);

  async function elegir(archivos: File[]) {
    const nuevos = archivos.map((archivo, i) => ({
      archivo, id: crypto.randomUUID(), nombre: archivo.name,
      error: !/^image\/(jpeg|png|webp)$/.test(archivo.type) ? "usa una imagen JPG, PNG o WebP." : archivo.size > 12 * 1024 * 1024 ? "pesa más de 12 MB."
        : i >= libres ? `no se agregó; el máximo es ${max}.` : undefined,
    }));
    setCola((s) => [...s.filter((x) => !x.error), ...nuevos.map(({ archivo: _, ...x }) => x)]);
    await Promise.all(nuevos.filter((n) => !n.error).map(async ({ archivo, id, nombre }) => {
      try {
        const { key } = await api<{ key: string }>("/files", { method: "POST", body: archivo });
        cambiar((a) => [...a, { key, nombre }]);
        setCola((s) => s.filter((x) => x.id !== id));
      } catch (e) { setCola((s) => s.map((x) => (x.id === id ? { ...x, error: mensaje(e) } : x))); }
    }));
  }
  return (
    <section aria-labelledby={`${id}-titulo`} className="v1-campo">
      <strong id={`${id}-titulo`}>{etiqueta}{!min && !/opcional/.test(etiqueta) && <small className="muted"> (opcional)</small>}</strong>
      <span id={`${id}-ayuda`} className="muted v1-ayuda">{ayuda}</span>
      <ul className="v1-fotos">
        {fotos.map((f) => (
          <li key={f.key}>
            <img src={`/api/files/${f.key}`} alt={`Foto ${f.nombre}`} />
            <button type="button" aria-label={`Quitar ${f.nombre}`} onClick={() => cambiar((a) => a.filter((x) => x.key !== f.key))}>Quitar</button>
          </li>
        ))}
        {cola.filter((s) => !s.error).map((s) => <li key={s.id} className="v1-subiendo" role="status">Subiendo {s.nombre}…</li>)}
        {libres > 0 && (
          <li>
            <label className="btn v1-subir">
              {max === 1 ? "+ Agregar foto" : "+ Agregar fotos"}
              <input type="file" multiple={max > 1} accept="image/jpeg,image/png,image/webp" className="v1-oculto" aria-label={`Agregar: ${etiqueta}`}
                aria-invalid={error ? true : undefined} aria-describedby={`${id}-ayuda${error ? ` ${id}-error` : ""}`}
                onChange={(e) => { void elegir([...e.target.files!]); e.target.value = ""; }} />
            </label>
          </li>
        )}
      </ul>
      {cola.filter((s) => s.error).map((s) => <span key={s.id} role="alert" className="error v1-aviso">{s.nombre}: {s.error}</span>)}
      <MensajeError id={id} texto={error} />
    </section>
  );
}

export function Video({ id, etiqueta, ayuda, video, error, cambiar, alSubir }: {
  id: string; etiqueta: string; ayuda?: string; /** `archivo`: lo que se reproduce, si no es `key`. */ video: (Foto & { archivo?: string }) | null; error?: string; cambiar(v: Foto | null): void; alSubir?(n: number): void;
}) {
  const [subida, setSubida] = useState<{ nombre: string; parte: number }>();
  const [fallo, setFallo] = useState<string>();
  const corte = useRef<AbortController>(undefined);
  useEffect(() => () => corte.current?.abort(), []);
  const avisar = useRef(alSubir);
  avisar.current = alSubir;
  useEffect(() => avisar.current?.(subida ? 1 : 0), [!!subida]);

  async function elegir(f: File | undefined) {
    if (!f) return;
    const motivo = motivoRechazo(f);
    setFallo(motivo ?? undefined);
    if (motivo) return;
    const { signal } = (corte.current = new AbortController());
    setSubida({ nombre: f.name, parte: 0 });
    try {
      const { key } = await subir(f, (parte) => setSubida({ nombre: f.name, parte }), signal);
      cambiar({ key, nombre: f.name });
    } catch (e) { if (!signal.aborted) setFallo(mensaje(e)); }
    setSubida(undefined);
  }
  return (
    <section aria-labelledby={`${id}-titulo`} className="v1-campo">
      <strong id={`${id}-titulo`}>{etiqueta}</strong>
      <span id={`${id}-ayuda`} className="muted v1-ayuda">MP4, MOV o WebM, hasta {MAX_MB} MB. {ayuda}</span>
      {video && !subida && (
        <div className="v2-grabacion">
          <video controls playsInline preload="metadata" src={`/api/files/${video.archivo ?? video.key}`} aria-label={`${etiqueta}: ${video.nombre}`} />
          <button type="button" onClick={() => cambiar(null)}>Quitar video</button>
        </div>
      )}
      {subida ? (
        <div className="v2-subida">
          <span role="status">{subida.parte < 1 ? `Subiendo ${subida.nombre}…` : "Guardando el video…"}</span>
          <progress aria-label={`Subida de ${subida.nombre}`} max={1} value={subida.parte} />
          <button type="button" onClick={() => corte.current?.abort()}>Cancelar la subida</button>
        </div>
      ) : !video && (
        <label className="btn v1-subir v2-elegir">
          Elegir video
          <input type="file" accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm" className="v1-oculto" aria-label={`Elegir: ${etiqueta}`}
            aria-invalid={error ? true : undefined} aria-describedby={`${id}-ayuda${error ? ` ${id}-error` : ""}`}
            onChange={(e) => { const f = e.target.files![0]; e.target.value = ""; void elegir(f); }} />
        </label>
      )}
      {fallo && <span role="alert" className="error v1-aviso">{fallo}</span>}
      <MensajeError id={id} texto={error} />
    </section>
  );
}
