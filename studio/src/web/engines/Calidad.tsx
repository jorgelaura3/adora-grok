// Elegir la calidad viendo el precio. El total y el desglose van aparte: el desglose nombra a los modelos.
import { useId } from "react";
import type { Cotizacion, FilaDesglose, OpcionCalidad } from "../../server/costs/tipos.ts";
import { CALIDADES, type Calidad } from "../../shared/schemas.ts";
import { useSesion } from "../sesion.ts";
import { dolares, PIEZA } from "./costo.ts";
import "./engines.css";

const NOMBRE: Record<Calidad, [nombre: string, para: string]> = {
  "480p": ["480p", "La más barata"], "720p": ["720p", "La de siempre"], "1080p": ["1080p", "Más nítida"], "2k": ["2K", "La mayor resolución"],
};
export const nombreCalidad = (c: Calidad = "720p") => NOMBRE[c][0];

/** Cuánto cambia el precio al pasar a otra, p. ej. "de US$ 0.42 a 0.84 más". */
function diferencia(desde: OpcionCalidad, hasta: OpcionCalidad): string {
  if (!desde.usd || !hasta.usd) return "";
  const a = hasta.usd.minimo - desde.usd.minimo, b = hasta.usd.maximo - desde.usd.maximo;
  if (!a && !b) return "";
  return `${dolares({ minimo: Math.min(Math.abs(a), Math.abs(b)), maximo: Math.max(Math.abs(a), Math.abs(b)) })} ${b > 0 ? "más" : "menos"}`;
}
const CONSEJO = [["480p", "Para probar ideas"], ["1080p", "Para anuncios pagados"]] as const;
/** Solo con los precios de este pedido; sin ellos no se recomienda nada. */
export function consejos(calidades: OpcionCalidad[], elegida: Calidad): string[] {
  const actual = calidades.find((c) => c.id === elegida);
  return CONSEJO.flatMap(([id, para]) => {
    const otra = calidades.find((c) => c.id === id), cambio = actual && otra && id !== elegida ? diferencia(actual, otra) : "";
    return cambio ? [`${para}, ${nombreCalidad(id)}: ${cambio}.`] : [];
  });
}

export function SelectorCalidad({ valor, alCambiar, cotizacion }: { valor: Calidad; alCambiar(c: Calidad): void; /** Con los precios ya calculados. */ cotizacion?: Pick<Cotizacion, "calidades"> }) {
  const id = useId(), calidades = cotizacion?.calidades ?? [];
  const mal = calidades.find((c) => c.id === valor)?.motivo;
  return (
    <fieldset className="v1-grupo calidad" aria-describedby={`${id}-consejo`}>
      <legend>Calidad del video</legend>
      <div className="v1-opciones">
        {CALIDADES.map((c) => {
          const o = calidades.find((x) => x.id === c), motivo = o?.motivo;
          return (
            <label key={c} className="panel v1-opcion" data-apagado={motivo ? true : undefined}>
              <input type="radio" name={id} value={c} checked={valor === c} disabled={!!motivo && valor !== c} onChange={() => alCambiar(c)} aria-describedby={`${id}-${c}`} aria-label={NOMBRE[c][0]} />
              <span>{NOMBRE[c][0]}<small id={`${id}-${c}`} className="muted">{motivo ? `No disponible: ${motivo.charAt(0).toLowerCase()}${motivo.slice(1)}` : o?.usd ? dolares(o.usd) : NOMBRE[c][1]}</small></span>
            </label>
          );
        })}
      </div>
      {mal && <p role="alert" className="error">Elige otra calidad para seguir. {mal}</p>}
      <div id={`${id}-consejo`} className="calidad-consejo muted">{consejos(calidades, valor).map((t) => <p key={t}>{t}</p>)}</div>
    </fieldset>
  );
}

/** Solo el total, sin decir quién lo hace. */
export function PrecioTotal({ cotizacion, valor, calculando, error, de, nota, titulo = "Precio estimado" }: {
  titulo?: string;
  cotizacion?: Cotizacion; valor: Calidad; calculando?: boolean; error?: string; /** Qué se está contando, p. ej. "por 3 videos". */ de?: string; nota?: string;
}) {
  const id = useId(), elegida = cotizacion?.calidades.find((c) => c.id === valor);
  const pagos = cotizacion?.costo.motores.flatMap((m) => m.usd ?? []) ?? [];
  const usd = elegida ? elegida.usd : pagos.length ? { minimo: pagos.reduce((n, x) => n + x.minimo, 0), maximo: pagos.reduce((n, x) => n + x.maximo, 0) } : null;
  return (
    <section className="panel motor-costo" aria-labelledby={id}>
      <h3 id={id}>{titulo}{de && <small className="muted"> {de}</small>}</h3>
      <div role="status">
        {error ? <p className="error">{error}</p> : !cotizacion ? <p className="muted">{calculando ? "Calculando…" : "Aún no se puede calcular."}</p>
          : elegida?.motivo ? <p className="muted">Sin precio: esa calidad no está disponible.</p>
          : usd?.maximo ? <p className="precio-total">{dolares(usd)}</p> : <p>No se cobra por pedido.</p>}
      </div>
      {nota && <p className="muted">{nota}</p>}
    </section>
  );
}

/** En qué se va el dinero, por modelo. Solo para el administrador: a un invitado el servidor tampoco se lo manda. */
export function Desglose({ filas }: { filas?: FilaDesglose[] }) {
  const { invitado } = useSesion();
  if (invitado || !filas?.length) return null;
  return (
    <details className="panel motor-costo desglose">
      <summary>Precio por modelo</summary>
      <dl>
        {filas.map((f) => (
          <div key={`${f.tipo} ${f.modelo} ${f.proveedor}`}>
            <dt>{f.modelo}<small className="muted">{PIEZA[f.tipo][1]}{f.proveedor !== f.modelo && `, en ${f.proveedor}`}</small></dt>
            <dd><strong>{f.usd ? dolares(f.usd) : "Sin cobro por pedido"}</strong><small>{f.pedidos.minimo === f.pedidos.maximo ? f.pedidos.maximo : `${f.pedidos.minimo} a ${f.pedidos.maximo}`} {f.pedidos.maximo === 1 ? "pedido" : "pedidos"}</small></dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
