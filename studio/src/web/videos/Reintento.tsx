import { describirCosto } from "../engines/costo.ts";
import { useEstimacion } from "./estimar.ts";
import { Confirmar } from "./partes.tsx";

/** Pregunta antes de volver a intentar un video, con lo que falta pedir. */
export function ConfirmarReintento({ id, cancelado, ocupado, error, alConfirmar, alCerrar }: {
  id: string; /** Lo detuvo la persona: no falló. */ cancelado: boolean; ocupado: boolean; error?: string; alConfirmar(): void; alCerrar(): void;
}) {
  const { estimacion, error: sinEstimar, calculando } = useEstimacion(`/videos/${id}/reintentar`, "POST", {}, () => {});
  const frases = estimacion && describirCosto(estimacion.costo);
  return (
    <Confirmar titulo={cancelado ? "¿Continuar este video?" : "¿Intentar otra vez este video?"} boton={cancelado ? "Continuar" : "Intentar otra vez"}
      ocupado={ocupado} espera={calculando} error={error} alCerrar={alCerrar} alConfirmar={alConfirmar}>
      <p>Lo que ya está hecho se aprovecha.</p>
      <div role="status">
        {calculando && <p>Calculando qué falta…</p>}
        {frases && (frases.length ? frases.map((t) => <p key={t}>{t}</p>) : <p>{estimacion.boceto ? "No hace falta pedir nada: el borrador animado vuelve a esperar tu aprobación." : "Ya no hace falta pedir nada: solo se termina el video."}</p>)}
        {estimacion?.boceto && <p>Los clips se cuentan cuando apruebes el borrador animado.</p>}
        {/* Sin el cálculo se puede seguir: quizá solo falte recoger algo ya pagado. */}
        {sinEstimar && <p className="error">No se pudo calcular el costo. {sinEstimar}</p>}
      </div>
    </Confirmar>
  );
}
