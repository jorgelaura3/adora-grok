import type { Catalogo } from "../../shared/catalog.ts";
import type { EstimacionPedido } from "../../server/v1/tipos.ts";
import { Desglose, nombreCalidad, SelectorCalidad } from "../engines/Calidad.tsx";
import { CostoEstimado } from "../engines/Costo.tsx";
import { useCosto } from "../engines/costo.ts";
import { SelectorMotor } from "../engines/SelectorMotor.tsx";
import { armarPedido, clipsDe, elegidas, lineas, MAX, resumirCierre, segundosDe, totalVideos, validar, type Paso } from "./borrador.ts";
import { MensajeError, type PropsPaso } from "./campos.tsx";

export const cuenta = (n: number) => `${n} ${n === 1 ? "video" : "videos"}`;

export function PasoResumen({ b, cambiar, errores, cat, ir }: PropsPaso & { cat: Catalogo; ir(p: Paso): void }) {
  const ls = lineas(b, cat);
  const total = totalVideos(ls);
  const poner = (id: string, n: number) => cambiar((a) => ({ cantidades: { ...a.cantidades, [id]: n } }));
  const { datos: estimado, error, calculando } = useCosto<EstimacionPedido>("/costos/videos", Object.keys(validar("resumen", b, cat)).length ? null : armarPedido(b, cat));
  const datos: [string, string][] = [
    ["Marca", b.marca], ["Vendes", b.queVende], ["Público", b.publico], ["Oferta", b.oferta],
    ["Precio", b.precio && `${b.precio}${b.mostrarPrecio ? ", se muestra en el video" : ", no se muestra"}`],
    ["País", cat.paises.find((p) => p.id === b.pais)?.nombre ?? ""], ["Lleva a", cat.destinos.find((d) => d.id === b.destino)?.nombre ?? ""],
    ["Cierre", resumirCierre(b.cierre)],
    ["Voz", cat.voces.find((v) => v.id === b.voz)?.nombre ?? ""], ["Guion", b.modo === "propio" ? "Tu texto" : "Lo escribe la IA"],
  ];
  return (
    <>
      <p className="v1-total" role="status">Vas a crear <strong>{cuenta(total)}</strong>.{total > MAX.videos && ` El máximo por pedido es ${MAX.videos}: quita ${total - MAX.videos}.`}</p>
      {elegidas(b, cat).map((t) => (
        <section key={t.id} className="panel v1-tema" aria-labelledby={`tema-${t.id}`}>
          <h3 id={`tema-${t.id}`}>{t.nombre}</h3>
          <p className="muted">{b.modo === "propio" ? `${clipsDe(b, t)} escenas, según tu texto` : `Unos ${segundosDe(b, t)} segundos, ${clipsDe(b, t)} escenas`}</p>
          <ul>
            {ls.filter((l) => l.tematica.id === t.id).map((l) => {
              const nombre = l.angulo ? l.angulo.nombre || l.angulo.gancho : "Con tu guion";
              return (
                <li key={l.id} data-fuera={!l.cantidad || undefined}>
                  <span>{nombre}</span>
                  <span className="v1-cantidad" role="group" aria-label={`Cantidad de «${nombre}» en ${t.nombre}`}>
                    <button type="button" aria-label="Uno menos" disabled={!l.cantidad} onClick={() => poner(l.id, l.cantidad - 1)}>−</button>
                    <output>{l.cantidad}</output>
                    <button type="button" aria-label="Uno más" disabled={l.cantidad >= MAX.porLinea} onClick={() => poner(l.id, l.cantidad + 1)}>+</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <MensajeError id="carrito" texto={errores.carrito} />
      <SelectorCalidad valor={b.calidad} alCambiar={(calidad) => cambiar({ calidad })} cotizacion={estimado} />
      <label className="panel v1-opcion">
        <input type="checkbox" checked={b.boceto} onChange={(e) => cambiar({ boceto: e.target.checked })} aria-label="Ver un borrador animado antes de crear los clips" aria-describedby="boceto-ayuda" />
        <span>Ver un borrador animado antes de crear los clips<small id="boceto-ayuda" className="muted">Ves las imágenes con voz, subtítulos y cierre. Los clips, lo más caro, se pagan solo si lo apruebas.</small></span>
      </label>
      <SelectorMotor valor={b.motor} alCambiar={(motor) => cambiar({ motor })} />
      <CostoEstimado costo={estimado?.costo} calculando={calculando} error={error} de={estimado && `por ${cuenta(estimado.videos)} en ${nombreCalidad(estimado.calidad)}`} />
      <Desglose filas={estimado?.desglose} />
      <section className="panel v1-tema" aria-labelledby="datos-titulo">
        <div className="v1-cabeza"><h3 id="datos-titulo">Tu negocio</h3><button type="button" onClick={() => ir("negocio")}>Corregir datos</button></div>
        <dl className="v1-ficha">{datos.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        {b.fotos.length > 0 && <ul className="v1-fotos">{b.fotos.map((f) => <li key={f.key}><img src={`/api/files/${f.key}`} alt={`Foto ${f.nombre}`} /></li>)}</ul>}
      </section>
    </>
  );
}
