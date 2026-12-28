// El borrador animado: se mira, se cambia y se aprueba antes de pagar los clips.
import { useState, type Ref } from "react";
import type { Cotizacion } from "../../server/costs/tipos.ts";
import type { Calidad } from "../../shared/schemas.ts";
import { Desglose, PrecioTotal, SelectorCalidad } from "../engines/Calidad.tsx";
import { enumerar, useCosto } from "../engines/costo.ts";
import { UsoMotores } from "../engines/Costo.tsx";
import { Avisos, type Video } from "../v1/video.tsx";

/** Escenas donde la voz la crea el propio clip. */
const hablanEnSuClip = ({ guion, cantado }: Video) => (cantado ? [] : (guion?.escenas ?? [])
  .filter((e) => e.tipo !== "narrador" && e.tipo !== "mudo" && /[\p{L}\p{N}]/u.test(e.voz)).map((e) => e.numero));

export function BocetoAnimado({ v }: { v: Video }) {
  const { key } = v.boceto!, hablan = hablanEnSuClip(v);
  return (
    <>
      <video key={key} className="vid-final" controls playsInline preload="metadata" src={`/api/files/${key}`} aria-label={`Borrador animado de ${v.pedido.brief.marca}`} />
      <p className="muted vid-nota">Es un borrador: las imágenes solo se acercan o se alejan. El movimiento real de cada clip se conoce solo al crearlo.</p>
      {hablan.length > 0 && (
        <p className="muted vid-nota">{hablan.length === 1 ? `En la escena ${hablan[0]}` : `En las escenas ${enumerar(hablan)}`} alguien habla a cámara. Su voz se crea junto con el clip, así que aquí ves sus subtítulos sin sonido.</p>
      )}
      {v.estado === "por_aprobar" && <Avisos avisos={v.avisos} nota="Puedes corregirlo ahora, antes de crear los clips:" />}
    </>
  );
}

export function Aprobacion({ v, ref, ocupado, error, alAprobar, alCancelar }: {
  v: Video; ref: Ref<HTMLElement>; ocupado: boolean; error?: string; alAprobar(c: Calidad): void; alCancelar(): void;
}) {
  const [calidad, setCalidad] = useState<Calidad>(v.pedido.calidad ?? "720p");
  const { datos, error: sinPrecio, calculando } = useCosto<Cotizacion>(`/videos/${v.id}/aprobar?estimar=1`, { calidad });
  const imposible = !!datos?.calidades.find((c) => c.id === calidad)?.motivo;
  return (
    <section ref={ref} tabIndex={-1} className="vid-aprobar" aria-labelledby="aprobar">
      <h2 id="aprobar">Esperando tu aprobación</h2>
      <p>Mira el borrador animado. Si te convence, creamos los clips con estas mismas imágenes y voces. Si no, cambia lo que quieras más abajo.</p>
      <SelectorCalidad valor={calidad} alCambiar={setCalidad} cotizacion={datos} />
      <div className="vid-cuentas">
        <PrecioTotal titulo="Falta gastar" cotizacion={datos} valor={calidad} calculando={calculando} error={sinPrecio} nota="Son los clips y su revisión. Solo se piden si apruebas." />
        <UsoMotores grupo={v.id} motor={v.motor} />
      </div>
      <Desglose filas={datos?.desglose} />
      {error && <p role="alert" className="error">{error}</p>}
      <div className="row">
        <button type="button" className="primary" disabled={ocupado || calculando || imposible || !!sinPrecio} onClick={() => alAprobar(calidad)}>{ocupado ? "Un momento…" : "Aprobar y crear los clips"}</button>
        <button type="button" disabled={ocupado} onClick={alCancelar}>Cancelar el video</button>
      </div>
      <p className="muted vid-nota">Puedes cerrar esta página: el borrador te espera en «Mis videos».</p>
    </section>
  );
}
