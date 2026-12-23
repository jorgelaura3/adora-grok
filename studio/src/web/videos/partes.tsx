import { useEffect, useRef, useState, type ReactNode } from "react";

/** Confirmación con el foco dentro; Escape y «Volver» la cierran sin hacer nada. */
export function Confirmar({ titulo, children, boton, ocupado, espera, error, alConfirmar, alCerrar }: {
  titulo: string; children: ReactNode; boton: string; ocupado: boolean; /** Aún falta algo para poder confirmar. */ espera?: boolean; error?: string; alConfirmar(): void; alCerrar(): void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!dialogo.current!.open) dialogo.current!.showModal(); }, []);
  // El evento `close` llega un instante después: se avisa ya, para que volver a abrir enseguida funcione. `close()` devuelve el foco.
  const cerrar = () => { dialogo.current!.close(); alCerrar(); };
  return (
    <dialog ref={dialogo} className="panel vid-dialogo" aria-labelledby="confirmar-titulo" aria-describedby="confirmar-texto"
      onCancel={(e) => { e.preventDefault(); if (!ocupado) cerrar(); }} onClose={alCerrar}>
      <h2 id="confirmar-titulo">{titulo}</h2>
      <div id="confirmar-texto">{children}</div>
      {error && <p role="alert" className="error">{error}</p>}
      <div className="row">
        <button type="button" autoFocus disabled={ocupado} onClick={cerrar}>Volver</button>
        <button type="button" className="primary" disabled={ocupado || espera} onClick={alConfirmar}>{ocupado ? "Un momento…" : boton}</button>
      </div>
    </dialog>
  );
}

/** Un texto del anuncio con su botón de copiar. */
export function Copiable({ nombre, texto }: { nombre: string; texto: string }) {
  const [estado, setEstado] = useState("");
  const parrafo = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!estado) return;
    const t = setTimeout(() => setEstado(""), 4000);
    return () => clearTimeout(t);
  }, [estado]);
  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto);
      setEstado("Copiado");
    } catch {
      // Sin permiso o sin https: queda seleccionado para copiarlo a mano.
      getSelection()?.selectAllChildren(parrafo.current!);
      setEstado("Quedó seleccionado: cópialo con tu teclado o menú");
    }
  }
  return (
    <div className="vid-copiable">
      <h3>{nombre}</h3>
      <p ref={parrafo}>{texto}</p>
      <div className="row">
        <button type="button" aria-label={`Copiar ${nombre.toLowerCase()}`} onClick={() => void copiar()}>Copiar</button>
        <span role="status" className="muted">{estado}</span>
      </div>
    </div>
  );
}
