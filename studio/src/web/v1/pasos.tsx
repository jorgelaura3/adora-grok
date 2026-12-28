// Pasos con opciones y datos: temática, guion, negocio, duración y voz.
import { useState } from "react";
import { Link } from "react-router";
import type { EstimacionPedido } from "../../server/v1/tipos.ts";
import type { Catalogo, Tematica } from "../../shared/catalog.ts";
import { Desglose, PrecioTotal, SelectorCalidad } from "../engines/Calidad.tsx";
import { useCosto } from "../engines/costo.ts";
import { deReferencia, disponibles, duraciones, clipsDe, elegidas, escritos, LIMITE, lineas, MAX, medirGuion, pedidoDePrueba, segundos, segundosDe, validar } from "./borrador.ts";
import { CampoSegundos, OpcionPropia } from "./Duracion.tsx";
import { GrupoCierre } from "./FormCierre.tsx";
import { Campo, Hilo, LeyendaHilo, MensajeError, type PropsPaso } from "./campos.tsx";
import { useMuestras } from "../voz/Muestra.tsx";

type ConCatalogo = PropsPaso & { cat: Catalogo };

const GRUPO: Record<Tematica["grupo"], string> = { personas: "Personas", animada: "Animación", musical: "Música", referencia: "Referencia" };
const QUIEN: Record<Tematica["voz"], string> = {
  personas: "Hablan personas", personajes: "Hablan personajes", narrador: "Con narrador", cancion: "Cantado", referencia: "Según el anuncio",
};

export function PasoTematica({ b, cambiar, errores, cat }: ConCatalogo) {
  const [grupo, setGrupo] = useState<Tematica["grupo"] | null>(null);
  const todas = disponibles(cat);
  const vistas = todas.filter((t) => !grupo || t.grupo === grupo);
  const marcadas = elegidas(b, cat);
  const propia = deReferencia(cat);
  const alternar = (id: string) =>
    cambiar((a) => ({ tematicas: a.tematicas.includes(id) ? a.tematicas.filter((x) => x !== id) : [...a.tematicas, id] }));
  return (
    <>
      <p className="muted">Puedes marcar varias: cada una da un video distinto del mismo negocio. La duración de cada tarjeta es una sugerencia: después puedes elegir otra, de 10 segundos a 3 minutos.</p>
      <div className="row v1-filtros" role="group" aria-label="Filtrar por tipo">
        <button type="button" aria-pressed={!grupo} onClick={() => setGrupo(null)}>Todas</button>
        {[...new Set(todas.map((t) => t.grupo))].map((g) => (
          <button key={g} type="button" aria-pressed={grupo === g} onClick={() => setGrupo(g)}>{GRUPO[g]}</button>
        ))}
      </div>
      <LeyendaHilo />
      <fieldset className="v1-grupo" aria-describedby={errores.tematicas ? "tematicas-error" : undefined}>
        <legend className="v1-oculto">Temáticas</legend>
        <div className="grid">
          {vistas.map((t, i) => (
            <label key={t.id} className="panel v1-tarjeta">
              <input type="checkbox" checked={b.tematicas.includes(t.id)} onChange={() => alternar(t.id)}
                aria-invalid={errores.tematicas && i === 0 ? true : undefined} />
              <span className="v1-titulo">{t.nombre}</span>
              <Hilo tematica={t} />
              <span className="v1-texto">{t.resumen}</span>
              <span className="muted v1-texto">Va bien para: {t.idealPara.toLowerCase()}</span>
              <span className="v1-datos">
                {t.duracionIdeal && <span>Sugerido: {t.duracionIdeal[0]} a {t.duracionIdeal[1]} s</span>}
                <span>{QUIEN[t.voz]}</span>
              </span>
            </label>
          ))}
          {!grupo && propia && (
            <div className="panel v1-tarjeta v1-referencia">
              {b.referencia
                ? <label className="v1-check"><span className="v1-titulo">{propia.nombre}</span><input type="checkbox" checked={b.tematicas.includes(propia.id)} onChange={() => alternar(propia.id)} /></label>
                : <span className="v1-titulo">{propia.nombre}</span>}
              <span className="v1-texto">{b.referencia ? `${b.referencia.nombre}. Unos ${b.referencia.segundos} s en ${b.referencia.clips} escenas.` : propia.resumen}</span>
              <Link className="btn" to={b.referencia ? `/clonar?anuncio=${b.referencia.id}` : "/clonar"}>{b.referencia ? "Ver o cambiar el anuncio" : "Subir un anuncio"}</Link>
            </div>
          )}
        </div>
      </fieldset>
      <p role="status" className="muted">{marcadas.length ? `Elegidas: ${marcadas.map((t) => t.nombre).join(", ")}.` : "Todavía no eliges ninguna."}</p>
      <MensajeError id="tematicas" texto={errores.tematicas} />
    </>
  );
}

export function PasoGuion({ b, cambiar, errores }: PropsPaso) {
  const m = medirGuion(b.guionPropio);
  return (
    <>
      <fieldset className="v1-grupo">
        <legend>¿Quién escribe el guion?</legend>
        <div className="grid">
          <label className="panel v1-tarjeta">
            <input type="radio" name="modo" checked={b.modo === "ia"} onChange={() => cambiar({ modo: "ia" })} />
            <span className="v1-titulo">Lo escribe la IA</span>
            <span className="v1-texto">Con los datos de tu negocio y el ángulo que elijas más adelante.</span>
          </label>
          <label className="panel v1-tarjeta">
            <input type="radio" name="modo" checked={b.modo === "propio"} onChange={() => cambiar({ modo: "propio" })} />
            <span className="v1-titulo">Ya tengo mi texto</span>
            <span className="v1-texto">Se dice tal como lo escribas. No hace falta elegir ángulos.</span>
          </label>
        </div>
      </fieldset>
      {b.modo === "propio" && (
        <>
          <Campo id="guionPropio" etiqueta="Tu guion" filas={10} max={LIMITE.guionPropio} error={errores.guionPropio}
            valor={b.guionPropio} alCambiar={(guionPropio) => cambiar({ guionPropio })}
            ayuda="Solo lo que se escucha. Deja una línea en blanco donde quieras cambiar de escena." />
          {m.palabras > 0 && <p className="muted">{m.palabras} palabras: unos {m.segundos} segundos de voz en {m.clips} escenas.</p>}
        </>
      )}
    </>
  );
}

export function PasoNegocio({ b, cambiar, errores, cat, subidas, subir, alSubirCierre }: ConCatalogo & { alSubirCierre(n: number): void; subidas: Subida[]; subir(archivos: File[]): void }) {
  const texto = (id: keyof typeof LIMITE & keyof typeof b) =>
    ({ id, max: LIMITE[id as keyof typeof LIMITE], valor: b[id] as string, error: errores[id], alCambiar: (v: string) => cambiar({ [id]: v }) });
  const propio = b.modo === "propio";
  const moneda = cat.paises.find((p) => p.id === b.pais)?.moneda ?? "$";
  const [extras, setExtras] = useState(!!(b.comoFunciona || b.beneficios || b.prohibido || b.indicaciones));
  const libres = MAX.fotos - b.fotos.length - subidas.filter((s) => !s.error).length;
  return (
    <>
      <div className="v1-dos">
        <Campo {...texto("marca")} etiqueta="Marca o producto" placeholder="LicuaMás" />
        <div className="v1-campo">
          <label htmlFor="pais">País del anuncio</label>
          <select id="pais" value={b.pais} onChange={(e) => cambiar({ pais: e.target.value })}>
            {cat.paises.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select>
        </div>
      </div>
      <Campo {...texto("queVende")} etiqueta="Qué vendes" filas={3} placeholder="Una licuadora portátil que se carga por USB" />
      <Campo {...texto("publico")} etiqueta="A quién le hablas" opcional={propio} placeholder="Personas que desayunan apuradas" />
      <Campo {...texto("dolor")} etiqueta="Qué problema tienen" filas={3} opcional={propio} placeholder="Salen sin desayunar porque lavar la licuadora toma tiempo" />
      <Campo {...texto("oferta")} etiqueta="Qué ofreces" opcional={propio} placeholder="Envío gratis esta semana" />
      <div className="v1-dos">
        <Campo {...texto("precio")} etiqueta="Precio" opcional={!b.mostrarPrecio} placeholder={`${moneda} 99`} />
        <label className="v1-check">
          <input type="checkbox" checked={b.mostrarPrecio} onChange={(e) => cambiar({ mostrarPrecio: e.target.checked })} />
          Mostrar el precio en el video
        </label>
      </div>
      <div className="v1-campo">
        <label htmlFor="destino">A dónde lleva el anuncio</label>
        <select id="destino" value={b.destino} onChange={(e) => cambiar({ destino: e.target.value })}>
          {cat.destinos.map((d) => <option key={d.id} value={d.id}>{d.nombre}: «{d.descripcion}»</option>)}
        </select>
      </div>

      <GrupoCierre id="cierre" c={b.cierre} sugerido={cat.destinos.find((d) => d.id === b.destino)?.descripcion ?? ""} cambiar={(f) => cambiar((a) => ({ cierre: f(a.cierre) }))} alSubir={alSubirCierre} />

      <section aria-labelledby="fotos-titulo" className="v1-campo">
        <strong id="fotos-titulo">Fotos del producto <small className="muted">(opcional)</small></strong>
        <span id="fotos-ayuda" className="muted v1-ayuda">Hasta {MAX.fotos} en JPG, PNG o WebP, de 12 MB cada una. Ayudan a que tu producto salga igual al real.</span>
        <ul className="v1-fotos">
          {b.fotos.map((f) => (
            <li key={f.key}>
              <img src={`/api/files/${f.key}`} alt={`Foto ${f.nombre}`} />
              <button type="button" aria-label={`Quitar ${f.nombre}`} onClick={() => cambiar((a) => ({ fotos: a.fotos.filter((x) => x.key !== f.key) }))}>Quitar</button>
            </li>
          ))}
          {subidas.filter((s) => !s.error).map((s) => <li key={s.id} className="v1-subiendo" role="status">Subiendo {s.nombre}…</li>)}
          {libres > 0 && (
            <li>
              <label className="btn v1-subir">
                + Agregar fotos
                <input type="file" multiple accept="image/jpeg,image/png,image/webp" className="v1-oculto" aria-describedby="fotos-ayuda"
                  onChange={(e) => { subir([...e.target.files!]); e.target.value = ""; }} />
              </label>
            </li>
          )}
        </ul>
        {subidas.filter((s) => s.error).map((s) => <span key={s.id} role="alert" className="error v1-aviso">{s.nombre}: {s.error}</span>)}
        <MensajeError id="fotos" texto={errores.fotos} />
      </section>

      <details className="v1-extras" open={extras || !!errores.beneficios} onToggle={(e) => setExtras(e.currentTarget.open)}>
        <summary>Más detalles para un mejor guion (opcional)</summary>
        <div>
          <Campo {...texto("comoFunciona")} etiqueta="Cómo funciona" filas={3} opcional ayuda="Lo que se debería ver en pantalla al usarlo." />
          <Campo id="beneficios" etiqueta="Beneficios" filas={4} opcional valor={b.beneficios} error={errores.beneficios}
            alCambiar={(beneficios) => cambiar({ beneficios })} ayuda={`Uno por línea, hasta ${MAX.beneficios}.`} />
          <Campo {...texto("prohibido")} etiqueta="Qué no decir" filas={2} opcional placeholder="Palabras o promesas que quieres evitar" />
          <Campo {...texto("indicaciones")} etiqueta="Otras indicaciones" filas={3} opcional />
        </div>
      </details>
    </>
  );
}
export interface Subida { id: string; nombre: string; error?: string }

export function PasoVoz({ b, cambiar, errores, cat }: ConCatalogo) {
  const m = medirGuion(b.guionPropio);
  const muestras = useMuestras({ motor: b.motor, pais: b.pais }), tipos = new Set(elegidas(b, cat).map((t) => t.tipoEscena));
  return (
    <>
      {b.modo === "propio"
        ? <p className="panel">La duración sale de tu texto: unos {m.segundos} segundos de voz en {m.clips} escenas, más el cierre. Para cambiarla, acorta o alarga el guion.</p>
        : elegidas(b, cat).map((t) => (t.grupo === "referencia" ? (
          <p key={t.id} className="panel">«{t.nombre}» sigue al anuncio que subiste: unos {b.referencia!.segundos} s en {b.referencia!.clips} escenas.</p>
        ) : (
          <fieldset key={t.id} className="v1-grupo">
            <legend>Duración de «{t.nombre}»</legend>
            <div className="v1-opciones">
              {duraciones(t).map((o) => (
                <label key={o.clips} className="panel v1-opcion">
                  <input type="radio" name={`clips-${t.id}`} checked={escritos(b, t) === undefined && clipsDe(b, t) === o.clips}
                    onChange={() => cambiar((a) => ({ clips: { ...a.clips, [t.id]: o.clips }, segundos: Object.fromEntries(Object.entries(a.segundos).filter(([id]) => id !== t.id)) }))} />
                  <span>{o.nombre}<small className="muted">unos {segundos(o.clips)} s, {o.clips} escenas</small></span>
                </label>
              ))}
              <OpcionPropia nombre={`clips-${t.id}`} tipo={t.tipoEscena} elegida={escritos(b, t) !== undefined}
                elegir={() => cambiar((a) => ({ segundos: { ...a.segundos, [t.id]: `${segundosDe(a, t)}` } }))} />
            </div>
            {escritos(b, t) !== undefined && (
              <CampoSegundos id={`segundos-${t.id}`} tipo={t.tipoEscena} valor={escritos(b, t)!} error={errores[`segundos-${t.id}`]}
                alCambiar={(v) => cambiar((a) => ({ segundos: { ...a.segundos, [t.id]: v } }))}
                escenas={() => `Saldrán ${clipsDe(b, t)} escenas y la tarjeta final.`} />
            )}
          </fieldset>
        )))}
      <fieldset className="v1-grupo">
        <legend>Tono de la voz</legend>
        <div className="v1-opciones">
          {cat.voces.map((v) => (
            <div key={v.id} className="voz-tono">
              <label className="panel v1-opcion">
                <input type="radio" name="voz" checked={b.voz === v.id} onChange={() => cambiar({ voz: v.id })} />
                <span>{v.nombre}<small className="muted">{v.descripcion || v.prompt}</small></span>
              </label>
              {muestras.boton(v)}
            </div>
          ))}
        </div>
        {muestras.estado}
        <p className="muted v1-ayuda">
          {muestras.hay && "La muestra es la voz del narrador; si es de hombre o de mujer depende del tono."}
          {tipos.has("dialogo") && " Cuando alguien habla a cámara, su voz la crea el video y puede sonar distinta."}
          {tipos.has("cancion") && " En los videos cantados, el tono solo orienta a quien canta: su voz será otra."}
        </p>
      </fieldset>
      <CalidadYPrecio b={b} cambiar={cambiar} cat={cat} />
    </>
  );
}

function CalidadYPrecio({ b, cambiar, cat }: Omit<ConCatalogo, "errores">) {
  const pedido = pedidoDePrueba(b, cat), sinAngulos = !lineas(b, cat).some((l) => l.cantidad);
  const { datos, error, calculando } = useCosto<EstimacionPedido>("/costos/videos", Object.keys(validar("voz", b, cat)).length ? null : pedido);
  return (
    <>
      <SelectorCalidad valor={b.calidad} alCambiar={(calidad) => cambiar({ calidad })} cotizacion={datos} />
      <PrecioTotal cotizacion={datos} valor={b.calidad} calculando={calculando} error={error} de={datos && `por ${datos.videos} ${datos.videos === 1 ? "video" : "videos"}`}
        nota={sinAngulos ? "Cuenta un video por temática. Después puedes elegir más ángulos o copias, y verás el precio nuevo." : undefined} />
      <Desglose filas={datos?.desglose} />
    </>
  );
}
