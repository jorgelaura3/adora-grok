import { useState } from "react";
import type { CierreMedida } from "../../shared/schemas.ts";
import { Fotos } from "../v2/Archivos.tsx";
import { LIMITE, type CierreEditable } from "./borrador.ts";
import { Campo } from "./campos.tsx";

const USO: [CierreMedida["usoImagen"], string, string][] = [
  ["referencia", "Copiar su diseño", "Usamos sus colores y su orden, con tus textos."],
  ["tal_cual", "Usarla tal cual", "Ocupa toda la pantalla final, sin textos encima."],
];

export function CamposCierre({ id, c, sugerido, cambiar, alSubir }: {
  id: string; c: CierreEditable; /** Lo que dice el botón si no se escribe otro. */ sugerido: string;
  cambiar(f: (antes: CierreEditable) => CierreEditable): void; alSubir(n: number): void;
}) {
  const poner = (parte: Partial<CierreEditable>) => cambiar((a) => ({ ...a, ...parte }));
  const talCual = !!c.imagen && c.usoImagen === "tal_cual";
  return (
    <>
      <Campo id={`${id}-boton`} etiqueta="Texto del botón" opcional max={LIMITE.boton} valor={c.boton} placeholder={sugerido} alCambiar={(boton) => poner({ boton })}
        ayuda={talCual ? "Tu imagen ya trae sus textos: esto solo se dice en voz alta." : `Se dice y se lee así. Si lo dejas vacío: «${sugerido}».`} />
      <Fotos id={`${id}-imagen`} etiqueta="Tu imagen" max={1} fotos={c.imagen ? [c.imagen] : []} ayuda="Una pantalla final ya hecha o un diseño que te guste, en JPG, PNG o WebP."
        cambiar={(f) => cambiar((a) => ({ ...a, imagen: f(a.imagen ? [a.imagen] : [])[0] ?? null }))} alSubir={alSubir} />
      {c.imagen && (
        <fieldset className="v1-grupo">
          <legend>Qué hacemos con tu imagen</legend>
          <div className="v1-opciones">
            {USO.map(([uso, nombre, detalle]) => (
              <label key={uso} className="panel v1-opcion">
                <input type="radio" name={`${id}-uso`} checked={c.usoImagen === uso} onChange={() => poner({ usoImagen: uso })} />
                <span>{nombre}<small className="muted">{detalle}</small></span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {!talCual && (
        <Campo id={`${id}-instrucciones`} etiqueta="Cómo la quieres" filas={4} opcional max={LIMITE.instrucciones} valor={c.instrucciones} alCambiar={(instrucciones) => poner({ instrucciones })}
          placeholder="Fondo rojo, el precio enorme en amarillo y arriba «Solo este sábado»"
          ayuda="Colores, tamaños, qué va arriba o abajo, el fondo. Lo que pongas entre comillas se escribe tal cual." />
      )}
    </>
  );
}

/** El mismo grupo en los dos formularios: plegado, porque sin tocarlo el cierre sale como siempre. */
export function GrupoCierre(p: Parameters<typeof CamposCierre>[0]) {
  const [abierto, setAbierto] = useState(!!(p.c.boton || p.c.instrucciones || p.c.imagen));
  return (
    <details className="v1-extras" open={abierto} onToggle={(e) => setAbierto(e.currentTarget.open)}>
      <summary>Llamada a la acción a tu medida (opcional)</summary>
      <div>
        <p className="muted v1-ayuda">Es la pantalla final del video. Si no cambias nada, la armamos nosotros.</p>
        <CamposCierre {...p} />
      </div>
    </details>
  );
}
