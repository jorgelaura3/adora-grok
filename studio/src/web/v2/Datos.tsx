import type { FormEvent } from "react";
import { nombreCalidad } from "../engines/Calidad.tsx";
import type { PropsPaso } from "./comun.ts";
import { aDatos, aFicha, esTendencia, opcionesDe, type Ficha } from "./ficha.ts";
import { resumirCierre } from "../v1/borrador.ts";
import { FormFicha, GRUPO } from "./FormFicha.tsx";
import { useRevision } from "./Nuevo.tsx";
import { Pie } from "./Pie.tsx";
import { VideoSeguido } from "./Tendencia.tsx";

export function PasoDatos(c: PropsPaso<"datos">) {
  const { paso, cat, bor } = c, datos = paso.datos!;
  const f = cat.formatos.find((x) => x.id === datos.formato)!;
  const borrador = bor.de<Ficha>("ficha"), guardada = aFicha(datos, f);
  // Un borrador sin segundos escritos eligió otra duración: ahí no valen los guardados.
  const x = { ...guardada, ...(borrador && { personalizada: undefined }), ...borrador };
  const revision = useRevision(x, f, cat);
  if (!c.editable) return <><Resumen x={guardada} c={c} /><Pie c={c} /></>;

  const cambiar = (parte: Partial<Ficha> | ((x: Ficha) => Partial<Ficha>)) =>
    bor.poner<Ficha>("ficha", (a = guardada) => ({ ...a, ...(typeof parte === "function" ? parte(a) : parte) }));
  const guardar = async () => {
    const v = await c.llamar("/pasos/datos", { version: paso.version, cambio: aDatos(x, f) }, "PUT");
    bor.poner("ficha", undefined);
    return v;
  };
  const enviar = (e: FormEvent) => { e.preventDefault(); if (revision.bien()) c.aprobar({ antes: guardar }); };
  const { errores } = revision, error = c.error("aprobar");
  const siguiente = c.p.pasos[1]!;
  return (
    <form ref={revision.formulario} noValidate onSubmit={enviar}>
      <FormFicha proyecto={c.p.id} motor={c.p.motor?.id} x={x} f={f} cat={cat} errores={errores} cambiar={cambiar} alSubir={revision.alSubir} />
      {error && <p role="alert" className="panel v1-fallo"><strong>No se pudo aprobar.</strong> {error}</p>}
      <div className="v1-pie">
        {borrador && <button type="button" onClick={() => bor.poner("ficha", undefined)}>Descartar cambios</button>}
        {Object.keys(errores).length > 0 && <span role="alert" className="error">{errores.subida ?? "Falta completar algo."}</span>}
        <button className="primary" disabled={c.ocupado}>{siguiente.datos === null ? "Aprobar y crear la estrategia" : "Guardar y aprobar"}</button>
      </div>
    </form>
  );
}

function Resumen({ x, c: { cat, paso, p } }: { x: Ficha; c: PropsPaso<"datos"> }) {
  const f = cat.formatos.find((y) => y.id === paso.datos!.formato)!;
  const filas: [string, string][] = [
    ["Marca", x.marca], ["Vendes", x.queVende], ["Público", x.publico], ["Problema", x.dolor], ["Oferta", x.oferta],
    ["Precio", x.precio && `${x.precio}${x.mostrarPrecio ? ", se muestra en el video" : ", no se muestra"}`],
    ["Cómo funciona", x.comoFunciona], ["Beneficios", x.beneficios.split("\n").join(", ")], ["No decir", x.prohibido], ["Indicaciones", x.indicaciones],
    ["País", cat.paises.find((p) => p.id === x.pais)?.nombre ?? ""], ["Lleva a", cat.destinos.find((d) => d.id === x.destino)?.nombre ?? ""],
    ["Cierre", resumirCierre(x.cierre)],
    ["Duración", `${paso.datos!.duracion} s${x.duracion === null ? ", como el original" : ""}`],
    ["Calidad", f.usaMotorVideo ? nombreCalidad(x.calidad) : ""],
    ...f.opciones.flatMap((g): [string, string][] => { const o = opcionesDe(cat, g).find((y) => y.id === x.opciones[g]); return o ? [[GRUPO[g][0], o.nombre]] : []; }),
  ];
  return (
    <section className="panel v1-tema" aria-label="Datos del proyecto">
      <dl className="v1-ficha">{filas.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      {x.video && esTendencia(f) ? <VideoSeguido proyecto={p.id} /> : x.video && <video className="v2-mini" controls playsInline preload="metadata" src={`/api/files/${x.video.key}`} aria-label="Video que subiste" />}
      {x.fotos.length > 0 && <ul className="v1-fotos">{x.fotos.map((y) => <li key={y.key}><img src={`/api/files/${y.key}`} alt={`Foto ${y.nombre}`} /></li>)}</ul>}
    </section>
  );
}
