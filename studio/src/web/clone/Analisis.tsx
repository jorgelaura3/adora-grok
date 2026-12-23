import { useState } from "react";
import { useNavigate } from "react-router";
import type { Catalogo } from "../../shared/catalog.ts";
import { OBJETIVOS } from "../../shared/schemas.ts";
import { LIMITE_TEXTO, type Analisis, type EscenaAnuncio, type VistaReferencia } from "../../server/clone/esquema.ts";
import { planear } from "../../server/clone/plan.ts";
import { api } from "../api.ts";
import { usarReferencia } from "../v1/borrador.ts";
import { Campo } from "../v1/campos.tsx";
import { mensaje } from "../v1/ideas.ts";

export const NOMBRE: Record<EscenaAnuncio["objetivo"], string> = { gancho: "Gancho", problema: "Problema", producto: "Producto", resultado: "Resultado", oferta: "Oferta" };
const VOZ: Record<Analisis["voz"], string> = {
  personas: "En tu video hablarán las personas que salen en escena.", narrador: "Tu video tendrá un narrador.",
  cancion: "El anuncio es cantado. El tuyo tendrá un narrador.", ninguna: "El anuncio no tiene voz. El tuyo tendrá un narrador.",
};
const LLAMADO: Record<Analisis["llamado"], string> = {
  comprar: "comprar", escribir: "escribir un mensaje", visitar: "visitar una página o tienda", registrarse: "registrarse", ninguno: "nada en concreto",
};
const s = (n: number) => `${String(Math.round(n * 10) / 10).replace(".", ",")} s`;

export function VerAnalisis({ id, resultado: r, alGuardar }: {
  id: string; resultado: NonNullable<VistaReferencia["resultado"]>;
  /** Quien lo recibe decide qué hacer con lo corregido. Sin él, sigue en el formulario de video rápido. */
  alGuardar?(v: VistaReferencia): void;
}) {
  const [a, setA] = useState(r.analisis);
  const [abierta, setAbierta] = useState<number>();
  const [guardando, setGuardando] = useState(false);
  const [fallo, setFallo] = useState<string>();
  const navegar = useNavigate();
  const plan = planear(a.escenas);
  const texto = (campo: "gancho" | "ritmo" | "tono" | "estiloVisual") => ({ id: campo, max: LIMITE_TEXTO, filas: 2, valor: a[campo], alCambiar: (v: string) => setA({ ...a, [campo]: v }) });
  const editar = (i: number, parte: Partial<EscenaAnuncio>) => setA({ ...a, escenas: a.escenas.map((e, j) => (j === i ? { ...e, ...parte } : e)) });

  async function usar() {
    setGuardando(true);
    setFallo(undefined);
    try {
      if (alGuardar) {
        const v = await api<VistaReferencia>(`/referencias/${id}`, { method: "PUT", body: a });
        setGuardando(false);
        return alGuardar(v);
      }
      const [v, cat] = await Promise.all([
        api<VistaReferencia>(`/referencias/${id}`, { method: "PUT", body: a }), api<Catalogo>("/catalog"),
      ]);
      const { key, analisis, plan: { clips, segundos } } = v.resultado!;
      usarReferencia({ id, key, nombre: analisis.formato || "Anuncio de referencia", clips, segundos }, cat);
      navegar("/v1?paso=guion");
    } catch (e) {
      setFallo(mensaje(e));
      setGuardando(false);
    }
  }

  const cuadroDe = (e: EscenaAnuncio) => {
    const medio = e.inicio + e.segundos / 2;
    return r.cuadros.reduce((x, c) => (Math.abs(c.segundo - medio) < Math.abs(x.segundo - medio) ? c : x));
  };
  return (
    <>
      <section className="panel clon-resumen" aria-labelledby="clon-plan">
        <h2 id="clon-plan">{a.formato || "Así está hecho el anuncio"}</h2>
        <p>El anuncio dura {s(r.duracion)} y tiene {r.cortes === 1 ? "1 corte" : `${r.cortes} cortes`}.{!alGuardar && <strong> Tu video durará unos {plan.segundos} s, en {plan.clips} escenas y una tarjeta final.</strong>}</p>
        {r.duracion > 61 ? <p>Como es largo, resumimos su estructura en un minuto.</p>
          : plan.clips < a.escenas.length && <p>Cada escena necesita al menos 3 s, así que juntamos algunos momentos.</p>}
        <div className="clon-linea" role="img" aria-label={`Orden del anuncio: ${a.escenas.map((e) => `${NOMBRE[e.objetivo]}, ${s(e.segundos)}`).join("; ")}`}>
          {a.escenas.map((e, i) => <i key={i} data-momento={e.objetivo} style={{ flexGrow: e.segundos }} />)}
        </div>
        <p className="muted">{VOZ[a.voz]} Al final, el anuncio invita a {LLAMADO[a.llamado]}; el tuyo invitará a lo que elijas en tu negocio.</p>
        {r.avisos.map((t) => <p key={t} role="note">{t}</p>)}
        {r.voz === "sin-audio" && <p role="note">Este video no tiene sonido. Lo analizamos solo por sus imágenes.</p>}
        {r.voz === "no-escuchada" && <p role="note">No se pudo analizar la voz. Usamos solo las imágenes, así que no podemos comprobar si tu guion repite algo que se dice en el anuncio.</p>}
        {r.frases > 0 && <p className="muted">No usaremos su marca, sus personas, su música ni sus frases. Tu guion se revisa para que no las repita.</p>}
      </section>

      <h2>Qué vamos a imitar</h2>
      <p className="muted">Corrige lo que no te convenza.</p>
      <div className="v1-dos clon-campos">
        <Campo {...texto("gancho")} etiqueta="Cómo atrapa al inicio" />
        <Campo {...texto("ritmo")} etiqueta="Ritmo" />
        <Campo {...texto("tono")} etiqueta="Tono" />
        <Campo {...texto("estiloVisual")} etiqueta="Cómo se ve" />
      </div>

      <h2>Escenas del anuncio</h2>
      <ol className="clon-escenas">
        {a.escenas.map((e, i) => (
          <li key={i} className="panel">
            <img src={`/api/files/${cuadroDe(e).key}`} alt={`Imagen del anuncio en el segundo ${Math.round(cuadroDe(e).segundo)}`} loading="lazy" />
            <div>
              <h3><i data-momento={e.objetivo} aria-hidden="true" />{i + 1}. {NOMBRE[e.objetivo]} <small className="muted">{s(e.inicio)} a {s(e.inicio + e.segundos)}</small></h3>
              {abierta === i ? (
                <div className="v1-edicion">
                  <div className="v1-campo">
                    <label htmlFor={`objetivo-${i}`}>Para qué sirve</label>
                    <select id={`objetivo-${i}`} value={e.objetivo} onChange={(x) => editar(i, { objetivo: x.target.value as EscenaAnuncio["objetivo"] })}>
                      {OBJETIVOS.map((o) => <option key={o} value={o}>{NOMBRE[o]}</option>)}
                    </select>
                  </div>
                  <Campo id={`queSeVe-${i}`} etiqueta="Qué pasa" filas={2} max={LIMITE_TEXTO} valor={e.queSeVe} alCambiar={(queSeVe) => editar(i, { queSeVe })} autoFocus />
                  <Campo id={`encuadre-${i}`} etiqueta="Encuadre" opcional max={LIMITE_TEXTO} valor={e.encuadre} alCambiar={(encuadre) => editar(i, { encuadre })} />
                  <Campo id={`movimiento-${i}`} etiqueta="Movimiento" opcional max={LIMITE_TEXTO} valor={e.movimiento} alCambiar={(movimiento) => editar(i, { movimiento })} />
                  <div className="row">
                    <button type="button" onClick={() => setAbierta(undefined)}>Listo</button>
                    {a.escenas.length > 1 && <button type="button" onClick={() => { setA({ ...a, escenas: a.escenas.filter((_, j) => j !== i) }); setAbierta(undefined); }}>Quitar escena</button>}
                  </div>
                </div>
              ) : (
                <>
                  <p>{e.queSeVe || "Sin descripción."}</p>
                  <p className="muted clon-camara">{[e.encuadre, e.movimiento].filter(Boolean).join(", ")}</p>
                  <button type="button" aria-label={`Editar escena ${i + 1}`} onClick={() => setAbierta(i)}>Editar</button>
                </>
              )}
            </div>
          </li>
        ))}
      </ol>
      {fallo && <p role="alert" className="error">No se pudo guardar. {fallo}</p>}
      <div className="v1-pie"><button type="button" className="primary" disabled={guardando} onClick={usar}>{guardando ? "Guardando…" : alGuardar ? "Guardar la estructura" : "Usar esta estructura"}</button></div>
    </>
  );
}
