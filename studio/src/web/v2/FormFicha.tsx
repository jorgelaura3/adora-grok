import { useState } from "react";
import type { Catalogo, Formato } from "../../shared/catalog.ts";
import type { Cotizacion } from "../../server/costs/tipos.ts";
import { Desglose, PrecioTotal, SelectorCalidad } from "../engines/Calidad.tsx";
import { useCosto } from "../engines/costo.ts";
import { errorDeSegundos, LIMITE, MAX, type Errores } from "../v1/borrador.ts";
import { Campo } from "../v1/campos.tsx";
import { CampoSegundos, OpcionPropia } from "../v1/Duracion.tsx";
import { medidas } from "../../server/v2/projects/medidas.ts";
import { GrupoCierre } from "../v1/FormCierre.tsx";
import { Fotos, Video } from "./Archivos.tsx";
import { duracionesDe, escritosDe, esTendencia, maxFotos, minFotos, opcionesDe, paraPrecio, type Ficha } from "./ficha.ts";
import { Tendencia } from "./Tendencia.tsx";

export const GRUPO: Record<Formato["opciones"][number], [nombre: string, vacio: string]> = {
  tipoAnuncio: ["Tipo de anuncio", "Venta directa"], gancho: ["Cómo empieza", "Que lo elija la IA"], grabacion: ["Dónde se graba", "Que lo elija la IA"], acabado: ["Acabado de la imagen", "Que lo elija la IA"],
  modoVoz: ["Voz", "La del clip"], estiloAnimacion: ["Tipo de animación", "Animación 3D familiar"], estiloGrafico: ["Aspecto de los gráficos", "Plano"], estilo: ["Estilo de edición", "Clásico"],
};

export function FormFicha({ x, f, cat, errores, cambiar, alSubir, proyecto, motor }: {
  /** El que se está editando; sin él, es uno nuevo. */
  proyecto?: string;
  /** Con qué se hará; sin él, el de por defecto. */
  motor?: string | null;
  x: Ficha; f: Formato; cat: Catalogo; errores: Errores; cambiar(parte: Partial<Ficha> | ((x: Ficha) => Partial<Ficha>)): void; alSubir(que: "fotos" | "video" | "cierre", n: number): void;
}) {
  const texto = (id: keyof typeof LIMITE & keyof Ficha) =>
    ({ id, max: LIMITE[id], valor: x[id] as string, error: errores[id], alCambiar: (v: string) => cambiar({ [id]: v }) });
  const [extras, setExtras] = useState(!!(x.comoFunciona || x.beneficios || x.prohibido || x.indicaciones));
  const moneda = cat.paises.find((p) => p.id === x.pais)?.moneda ?? "$";
  const comoOriginal = esTendencia(f), base = duracionesDe(f), propia = escritosDe(x, f);
  const largos: [string, number | null][] = comoOriginal ? [["Como el original", null], ...base] : base;
  const duracion = largos.some(([, s]) => s === x.duracion) ? x.duracion : comoOriginal ? null : base[1]![1];
  // «Voz del clip» es lo mismo que no elegir.
  const listas = f.opciones.map((g) => [g, opcionesDe(cat, g).filter((o) => o.id !== "original")] as const);
  const precio = useCosto<Cotizacion>("/costos/proyectos", propia !== undefined && errorDeSegundos(propia) ? null : paraPrecio(x, f, motor));
  return (
    <>
      <div className="v1-dos">
        <Campo {...texto("marca")} etiqueta="Marca o producto" placeholder="LicuaMás" />
        <div className="v1-campo">
          <label htmlFor="pais">País del anuncio</label>
          <select id="pais" value={x.pais} onChange={(e) => cambiar({ pais: e.target.value })}>{cat.paises.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select>
        </div>
      </div>
      <Campo {...texto("queVende")} etiqueta="Qué vendes" filas={3} placeholder="Una licuadora portátil que se carga por USB" />
      {esTendencia(f) ? <Tendencia etiqueta={f.archivo!.etiqueta} video={x.video} error={errores.video} proyecto={proyecto} cambiar={cambiar} alSubir={(n) => alSubir("video", n)} />
        : f.archivo?.tipo === "video" && <Video id="video" etiqueta={f.archivo.etiqueta} video={x.video} error={errores.video} cambiar={(video) => cambiar({ video })} alSubir={(n) => alSubir("video", n)} />}
      {f.archivo && (
        <Fotos id="fotos" etiqueta={f.archivo.tipo === "imagen" ? f.archivo.etiqueta : "Fotos del producto o la marca"} min={minFotos(f)} max={maxFotos(f)} fotos={x.fotos} error={errores.fotos}
          ayuda={`${maxFotos(f) === 1 ? "Una imagen" : `Hasta ${maxFotos(f)} imágenes`} JPG, PNG o WebP, de 12 MB como máximo.`}
          cambiar={(fn) => cambiar((a) => ({ fotos: fn(a.fotos) }))} alSubir={(n) => alSubir("fotos", n)} />
      )}
      <p className="muted">Lo que dejes vacío lo propone la IA en la estrategia, y tú lo confirmas o lo corriges.</p>
      <Campo {...texto("publico")} etiqueta="A quién le hablas" opcional placeholder="Personas que desayunan apuradas" />
      <Campo {...texto("dolor")} etiqueta="Qué problema tienen" filas={3} opcional placeholder="Salen sin desayunar porque lavar la licuadora toma tiempo" />
      <Campo {...texto("oferta")} etiqueta="Qué ofreces" opcional placeholder="Envío gratis esta semana" />
      <div className="v1-dos">
        <Campo {...texto("precio")} etiqueta="Precio" opcional={!x.mostrarPrecio} placeholder={`${moneda} 99`} />
        <label className="v1-check">
          <input type="checkbox" checked={x.mostrarPrecio} onChange={(e) => cambiar({ mostrarPrecio: e.target.checked })} />
          Mostrar el precio en el video
        </label>
      </div>
      <div className="v1-campo">
        <label htmlFor="destino">A dónde lleva el anuncio</label>
        <select id="destino" value={x.destino} onChange={(e) => cambiar({ destino: e.target.value })}>{cat.destinos.map((d) => <option key={d.id} value={d.id}>{d.nombre}: «{d.descripcion}»</option>)}</select>
      </div>
      <GrupoCierre id="cierre" c={x.cierre} sugerido={cat.destinos.find((d) => d.id === x.destino)?.descripcion ?? ""} cambiar={(g) => cambiar((a) => ({ cierre: g(a.cierre) }))} alSubir={(n) => alSubir("cierre", n)} />
      <details className="v1-extras" open={extras || !!errores.beneficios} onToggle={(e) => setExtras(e.currentTarget.open)}>
        <summary>Más detalles para un mejor guion (opcional)</summary>
        <div>
          <Campo {...texto("comoFunciona")} etiqueta="Cómo funciona" filas={3} opcional ayuda="Lo que se debería ver en pantalla al usarlo." />
          <Campo id="beneficios" etiqueta="Beneficios" filas={4} opcional valor={x.beneficios} error={errores.beneficios} alCambiar={(beneficios) => cambiar({ beneficios })} ayuda={`Uno por línea, hasta ${MAX.beneficios}.`} />
          <Campo {...texto("prohibido")} etiqueta="Qué no decir" filas={2} opcional placeholder="Palabras o promesas que quieres evitar" />
          <Campo {...texto("indicaciones")} etiqueta="Otras indicaciones" filas={3} opcional />
        </div>
      </details>
      <fieldset className="v1-grupo">
        <legend>Duración</legend>
        <div className="v1-opciones">
          {largos.map(([nombre, s]) => (
            <label key={nombre} className="panel v1-opcion">
              <input type="radio" name="duracion" checked={propia === undefined && duracion === s} onChange={() => cambiar({ duracion: s, personalizada: undefined })} />
              <span>{nombre}{s !== null && <small className="muted">unos {s} s</small>}</span>
            </label>
          ))}
          <OpcionPropia nombre="duracion" elegida={propia !== undefined} elegir={() => cambiar({ personalizada: `${duracion ?? base[1]![1]}` })} />
        </div>
        {propia !== undefined && (
          <CampoSegundos id="segundos" valor={propia} error={errores.segundos} alCambiar={(personalizada) => cambiar({ personalizada })}
            escenas={(s) => (comoOriginal ? "Las escenas siguen a las del original." : `Saldrán ${medidas(f, s).clips} escenas y la tarjeta final.`)} />
        )}
      </fieldset>
      {listas.length > 0 && (
        <div className="v1-dos">
          {listas.map(([g, opciones]) => (
            <div key={g} className="v1-campo">
              <label htmlFor={`op-${g}`}>{GRUPO[g][0]}</label>
              <select id={`op-${g}`} value={opciones.some((o) => o.id === x.opciones[g]) ? x.opciones[g] : ""} onChange={(e) => { const id = e.target.value; cambiar((a) => ({ opciones: { ...a.opciones, [g]: id } })); }}>
                <option value="">{GRUPO[g][1]}</option>
                {opciones.map((o) => <option key={o.id} value={o.id}>{o.nombre}{o.descripcion && `: ${o.descripcion.charAt(0).toLowerCase()}${o.descripcion.slice(1).replace(/\.$/, "")}`}</option>)}
              </select>
            </div>
          ))}
        </div>
      )}
      {f.usaMotorVideo && <SelectorCalidad valor={x.calidad} alCambiar={(calidad) => cambiar({ calidad })} cotizacion={precio.datos} />}
      <PrecioTotal cotizacion={precio.datos} valor={x.calidad} calculando={precio.calculando} error={precio.error} de="por cada video"
        nota={`Con su estrategia y su guion. Después puedes hacer hasta 3.${f.avatar ? " Crear una persona nueva se cobra aparte." : ""}`} />
      <Desglose filas={precio.datos?.desglose} />
    </>
  );
}
