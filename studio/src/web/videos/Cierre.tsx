import { useState, type FormEvent } from "react";
import type { CambioCierre } from "../../server/v1/tipos.ts";
import type { Brief, Guion } from "../../shared/schemas.ts";
import { describirCosto } from "../engines/costo.ts";
import { aCierreEditable, cierreDe, resumirCierre, type CierreEditable } from "../v1/borrador.ts";
import { Campo } from "../v1/campos.tsx";
import { CamposCierre } from "../v1/FormCierre.tsx";
import { useEstimacion } from "./estimar.ts";

export function Cierre({ cierre, brief, sugerido, ruta, cantado, editable, ocupado, error, alCambiar, alDesactualizado }: {
  cierre: Guion["cierre"]; brief: Brief; sugerido: string; ruta: string; cantado?: boolean; editable: boolean; ocupado: boolean; error?: string;
  /** Devuelve true si el cambio se aceptó. */
  alCambiar(cambio: CambioCierre): Promise<boolean>; alDesactualizado(): void;
}) {
  const [borrador, setBorrador] = useState<{ c: CierreEditable; voz: string }>();
  const [subiendo, setSubiendo] = useState(0);
  const nuevo = borrador && cierreDe(borrador.c), voz = borrador?.voz.trim() ?? "";
  const otraVoz = !!borrador && voz !== cierre.voz.trim(), sinVoz = otraVoz && !/[\p{L}\p{N}]/u.test(voz);
  const cambio: CambioCierre | null = borrador && !sinVoz && !subiendo && (otraVoz || JSON.stringify(nuevo) !== JSON.stringify(cierreDe(aCierreEditable(brief.cierre))))
    ? { ...(nuevo && { cierre: nuevo }), ...(otraVoz && { voz }) } : null;
  const { estimacion, error: sinEstimar, calculando } = useEstimacion(ruta, "PATCH", editable ? cambio : null, alDesactualizado);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    if (cambio && await alCambiar(cambio)) setBorrador(undefined);
  }
  const propia = resumirCierre(aCierreEditable(brief.cierre));
  return (
    <li className="panel vid-cierre" aria-labelledby="cierre">
      <h3 id="cierre">Llamada a la acción</h3>
      {borrador && editable ? (
        <form className="v1-edicion" noValidate onSubmit={(ev) => void guardar(ev)}>
          <CamposCierre id="cierre" c={borrador.c} sugerido={sugerido} cambiar={(f) => setBorrador((b) => b && { ...b, c: f(b.c) })} alSubir={setSubiendo} />
          {!cantado && <Campo id="cierre-voz" etiqueta="Qué se dice al final" filas={2} max={400} valor={borrador.voz} error={sinVoz ? "Escribe lo que se dice." : undefined}
            ayuda="Si cambias el botón, cambia también esta frase para que digan lo mismo." alCambiar={(v) => setBorrador((b) => b && { ...b, voz: v })} />}
          <div role="status" className="muted">
            {estimacion ? <><p>Tus escenas no se vuelven a hacer.</p>{estimacion.boceto && !estimacion.costo.motores.length && <p>No cuesta nada: solo se vuelve a montar el borrador animado.</p>}{describirCosto(estimacion.costo).map((t) => <p key={t}>{t}</p>)}</>
              : <p>{subiendo ? "Espera a que termine de subir la imagen." : calculando ? "Calculando qué hay que rehacer…" : sinEstimar ?? (!sinVoz && "Cambia algo para poder guardar.")}</p>}
          </div>
          {error && <p role="alert" className="error">{error}</p>}
          <div className="row">
            <button className="primary" disabled={ocupado || !cambio || calculando}>{ocupado ? "Guardando…" : "Guardar y rehacer"}</button>
            <button type="button" disabled={ocupado} onClick={() => setBorrador(undefined)}>Descartar</button>
          </div>
        </form>
      ) : (
        <>
          <dl className="vid-guion">
            <div><dt>Se dice</dt><dd>{cierre.voz.trim() || "Sin palabras"}</dd></div>
            {brief.cierre?.imagen && brief.cierre.usoImagen === "tal_cual" ? <div><dt>Se ve</dt><dd>Tu imagen, tal cual</dd></div> : (
              <div><dt>Se lee</dt><dd>{[cierre.titular, cierre.oferta, cierre.detalle, cierre.llamado].filter(Boolean).map((t) => <span key={t}>{t}</span>)}</dd></div>
            )}
            {propia && <div><dt>Diseño</dt><dd>{propia}</dd></div>}
          </dl>
          {editable && <div className="row"><button type="button" disabled={ocupado} onClick={() => setBorrador({ c: aCierreEditable(brief.cierre), voz: cierre.voz })}>Cambiar la llamada a la acción</button></div>}
        </>
      )}
    </li>
  );
}
