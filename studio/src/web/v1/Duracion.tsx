// «Personalizada»: la persona escribe los segundos. Es la misma en «Crear video» y en «Paso a paso».
import { useState } from "react";
import { rangoDe } from "../../server/script/duracion.ts";
import type { Escena } from "../../shared/schemas.ts";
import { errorDeSegundos } from "./borrador.ts";
import { MensajeError } from "./campos.tsx";

type Tipo = Escena["tipo"];

export function OpcionPropia({ nombre, elegida, elegir, tipo }: { /** El `name` de las otras opciones. */ nombre: string; elegida: boolean; elegir(): void; tipo?: Tipo }) {
  const { min, max } = rangoDe(tipo);
  return (
    <label className="panel v1-opcion">
      <input type="radio" name={nombre} checked={elegida} onChange={elegir} />
      <span>Personalizada<small className="muted">de {min} a {max} s</small></span>
    </label>
  );
}

export function CampoSegundos({ id, valor, alCambiar, tipo, escenas, error }: {
  id: string; valor: string; alCambiar(v: string): void; tipo?: Tipo;
  /** Las que saldrán con esos segundos, dicho para la persona. */
  escenas(segundos: number): string;
  /** Al intentar seguir. Antes solo se dice al salir del campo, para no regañar a medio escribir. */
  error?: string;
}) {
  const [visto, setVisto] = useState(false);
  const mal = errorDeSegundos(valor, tipo), aviso = error ?? (visto ? mal : undefined);
  return (
    <div className="v1-campo v1-segundos">
      <label htmlFor={id}>¿Cuántos segundos?</label>
      <div>
        <input id={id} type="text" inputMode="numeric" autoComplete="off" maxLength={4} value={valor} aria-required aria-invalid={aviso ? true : undefined}
          aria-describedby={`${id}-escenas ${id}-ayuda${aviso ? ` ${id}-error` : ""}`} onChange={(e) => alCambiar(e.target.value)} onBlur={() => setVisto(true)} />
        <span id={`${id}-escenas`} role="status">{mal ? "" : escenas(Number(valor))}</span>
      </div>
      <MensajeError id={id} texto={aviso} />
      <span id={`${id}-ayuda`} className="muted v1-ayuda">
        {tipo === "cancion" ? "Cantado dura al menos 30 segundos: una canción más corta no se puede crear." : "El video puede quedar unos segundos más corto o más largo."}
      </span>
    </div>
  );
}
