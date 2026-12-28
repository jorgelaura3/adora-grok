import { useEffect, useState, type ComponentType } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import type { IdPaso, VistaProyecto } from "../../server/v2/projects/tipos.ts";
import { ApiError } from "../api.ts";
import { api } from "./campos.ts";
import { useAccion, useSeguir } from "../v1/seguir.ts";
import { Confirmar } from "../videos/partes.tsx";
import { PasoAngulos } from "./Angulos.tsx";
import { claveBorrador, ESTADO, huerfanos, useBorradores, useCatalogo, useDevolverFoco, useFoco, useFocoAlCerrar, type PropsPaso } from "./comun.ts";
import { PasoDatos } from "./Datos.tsx";
import { PasoEstrategia } from "./Estrategia.tsx";
import { PasoGuiones } from "./Guiones.tsx";
import { PasoPersonas } from "./Personas.tsx";
import { PasoProduccion } from "./Produccion.tsx";

const PANTALLA: Record<string, ComponentType<any>> = {
  datos: PasoDatos, estrategia: PasoEstrategia, angulos: PasoAngulos, guiones: PasoGuiones, avatar: PasoPersonas, produccion: PasoProduccion,
};
const TITULO: Record<string, string> = {
  datos: "Tu negocio y tu video", estrategia: "Por qué te comprarían", angulos: "Elige los ángulos", guiones: "Revisa los guiones", avatar: "Elige quién sale", produccion: "Tus videos",
};
/** Pasos que se piden a la IA al aprobar el anterior. La producción espera a que se vea cuánto usa. */
const PEDIR: Record<string, [boton: string, espera: string]> = {
  estrategia: ["Crear la estrategia", "Pensando la estrategia. Suele tardar cerca de un minuto."],
  angulos: ["Buscar ángulos", "Buscando ángulos. Suele tardar menos de un minuto."],
  guiones: ["Escribir los guiones", "Escribiendo. Cada guion tarda cerca de un minuto."],
};

export function Proyecto() {
  const { id = "" } = useParams();
  return <Cargar key={id} id={id} />;
}

function Cargar({ id }: { id: string }) {
  const { cat, error, reintentar } = useCatalogo();
  const seguir = useSeguir(id, (signal) => api<VistaProyecto>(`/proyectos/${encodeURIComponent(id)}`, { signal }), (p) => p.pasos.some((x) => x.estado === "generando"));
  const { datos: p, aviso, noExiste } = seguir;
  if (noExiste) return <div className="v1"><h1>No encontramos este proyecto</h1><p>Puede que se haya borrado. <Link to="/v2">Ver tus proyectos</Link></p></div>;
  if (error) return <div role="alert"><p className="error">No se pudieron cargar las opciones. {error}</p><button type="button" onClick={reintentar}>Intentar otra vez</button></div>;
  if (!p || !cat) return aviso ? <p role="alert" className="error">{aviso}</p> : <p role="status">Abriendo el proyecto…</p>;
  return <Recorrido p={p} cat={cat} aviso={aviso} poner={seguir.poner} recargar={seguir.recargar} />;
}

function Recorrido({ p, cat, aviso, poner, recargar }: Pick<PropsPaso, "p" | "cat" | "recargar"> & { aviso: string | null; poner(f: (p: VistaProyecto) => VistaProyecto): void }) {
  const [params, setParams] = useSearchParams();
  const navegar = useNavigate(), { state } = useLocation();
  const bor = useBorradores(claveBorrador(p.id));
  const accion = useAccion();
  const [fallo, setFallo] = useState<string | undefined>(state?.fallo);
  const [borrando, setBorrando] = useState(false);

  // Se llega hasta el primero sin aprobar, y a los que ya tienen algo hecho.
  const actual = p.actual ?? p.pasos.at(-1)!.id;
  const alcance = p.pasos.findIndex((x) => x.id === actual);
  const abierto = (i: number) => i <= alcance || p.pasos[i]!.datos !== null || p.pasos[i]!.estado !== "pendiente";
  const pedido = p.pasos.findIndex((x) => x.id === params.get("paso"));
  const indice = pedido >= 0 && abierto(pedido) ? pedido : alcance;
  const paso = p.pasos[indice]!;
  const titulo = useFoco<HTMLHeadingElement>(paso.id);
  useFocoAlCerrar(bor.claves, titulo);
  useDevolverFoco(accion.activa);
  const [perdidos, setPerdidos] = useState<string[]>([]);
  const sueltos = huerfanos(p, bor);
  useEffect(() => {
    if (!sueltos.length) return;
    for (const x of sueltos) bor.poner(x.clave, undefined);
    setPerdidos((a) => [...new Set([...a, ...sueltos.map((x) => p.pasos.find((y) => y.id === x.paso)!.nombre)])]);
  }, [sueltos.map((x) => x.clave).join()]);
  // El paso va en la dirección: recargar lo conserva y «atrás» retrocede.
  useEffect(() => { if (params.get("paso") !== paso.id || state?.fallo) setParams({ paso: paso.id }, { replace: true, state: null }); }, [params, paso.id, state]);

  const ir = (destino: IdPaso) => { accion.olvidar(); setFallo(undefined); setParams({ paso: destino }); };
  const llamar: PropsPaso["llamar"] = async (ruta, body, method = "POST") => {
    try {
      const v = await api<VistaProyecto>(`/proyectos/${p.id}${ruta}`, { method, body });
      poner(() => v);
      return v;
    } catch (e) {
      // Cambió desde otra ventana o avanzó solo: se muestra cómo está ahora.
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) recargar();
      throw e;
    }
  };
  const hacer: PropsPaso["hacer"] = async (en, tarea) => {
    let bien = false;
    setFallo(undefined);
    await accion.hacer(en, async () => { await tarea(); bien = true; });
    return bien;
  };
  const aprobar: PropsPaso["aprobar"] = ({ aceptar, antes } = {}) => void hacer("aprobar", async () => {
    let v = (await antes?.()) ?? p;
    v = await llamar(`/pasos/${paso.id}/aprobar`, { version: v.pasos[indice]!.version, ...(paso.estado === "desactualizado" && { aceptarCambio: true }), ...(aceptar && { aceptarAvisos: true }) });
    const { actual: siguiente } = v;
    if (!siguiente) return;
    setParams({ paso: siguiente });
    const { estado, datos } = v.pasos.find((x) => x.id === siguiente)!;
    if (PEDIR[siguiente] && (estado === "pendiente" || (estado === "fallido" && datos === null))) await llamar(`/pasos/${siguiente}/ejecutar`, {});
  });

  const previo = p.pasos.slice(0, indice).find((x) => x.estado !== "aprobado");
  const c: PropsPaso = {
    p, paso, cat, bor, ir, llamar, hacer, aprobar, recargar, ocupado: accion.activa, olvidar: (en) => { if (accion.en === en) accion.olvidar(); },
    editable: !previo && paso.estado !== "aprobado" && paso.estado !== "generando",
    error: (en) => (accion.en === en ? accion.error : undefined),
  };
  const Pantalla = PANTALLA[paso.id];
  const pedir = PEDIR[paso.id];
  const generar = () => void hacer("generar", () => llamar(`/pasos/${paso.id}/ejecutar`, {}));
  const errorGenerar = c.error("generar") ?? (paso.estado === "pendiente" ? c.error("aprobar") : undefined) ?? fallo;

  return (
    <div className="v1 v2">
      <p><Link to="/v2">Tus proyectos</Link></p>
      <h1>{p.nombre}</h1>
      <p className="muted vid-sub">{cat.formatos.find((f) => f.id === p.formato)?.nombre ?? p.formato}{p.pedidoPor && `, pedido por ${p.pedidoPor}`}</p>
      <nav aria-label="Pasos">
        <ol className="v1-pasos">
          {p.pasos.map((x, i) => (
            <li key={x.id} data-hecho={x.estado === "aprobado" || undefined} data-estado={x.estado}>
              <button type="button" aria-current={i === indice ? "step" : undefined} disabled={!abierto(i)} onClick={() => ir(x.id)}>
                <b aria-hidden="true">{x.estado === "aprobado" ? "✓" : x.estado === "fallido" || x.estado === "desactualizado" ? "!" : i + 1}</b>
                <span>{x.nombre}<span className="v1-oculto">, {ESTADO[x.estado]}</span></span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <h2 ref={titulo} tabIndex={-1}>{TITULO[paso.id] ?? paso.nombre} <small className="muted">Paso {indice + 1} de {p.pasos.length}</small></h2>
      <div className="v2-paso" key={paso.id}>
        {aviso && <p role="alert" className="error">{aviso}</p>}
        {perdidos.length > 0 && (
          <div role="status" className="panel v1-cambio">
            <p><strong>Quitamos un texto que no habías guardado.</strong> Era de {perdidos.map((x) => `«${x}»`).join(" y ")}, sobre algo que ya no existe porque ese paso se hizo otra vez.</p>
            <button type="button" onClick={() => { setPerdidos([]); titulo.current?.focus(); }}>Entendido</button>
          </div>
        )}
        {previo ? (
          <div role="status" className="panel v1-cambio">
            <p><strong>Falta aprobar «{previo.nombre}».</strong> {previo.estado === "desactualizado" ? "Cambió algo de lo que depende." : "Mientras tanto, aquí solo puedes mirar."}</p>
            <button type="button" onClick={() => ir(previo.id)}>Ir a {previo.nombre}</button>
          </div>
        ) : paso.estado === "desactualizado" ? (
          <div role="status" className="panel v1-cambio">
            <p><strong>Cambiaste un paso anterior.</strong> {pedir ? "Esto se hizo con los datos de antes. Pídelo otra vez o, si todavía sirve, apruébalo como está. Se conserva lo que escribiste tú."
              : paso.id === "produccion" ? "Estos videos son de antes del cambio. Puedes actualizarlos o aprobarlos como están." : "Revisa si todavía sirve y apruébalo, o cámbialo."}</p>
            {pedir && <button type="button" disabled={accion.activa || bor.hay(`${paso.id}.`)} onClick={generar}>Hacerlo otra vez</button>}
          </div>
        ) : null}
        {pedir && paso.estado === "generando" && (
          <div className="panel v2-marcha">
            <p role="status">{pedir[1]} Puedes cerrar esta página: sigue en marcha.</p>
            <progress max={1} value={paso.progreso} aria-label={`Avance: ${paso.nombre}`} />
          </div>
        )}
        {pedir && !previo && paso.estado === "fallido" && (
          <div role="alert" className="panel v1-fallo">
            <p><strong>{paso.datos === null ? "No salió." : "El último pedido no salió; abajo sigue lo que ya tenías."}</strong> {paso.error}</p>
            <button type="button" disabled={accion.activa} onClick={generar}>Intentar otra vez</button>
          </div>
        )}
        {pedir && !previo && paso.estado === "pendiente" && <div className="row"><button type="button" className="primary" disabled={accion.activa} onClick={generar}>{pedir[0]}</button></div>}
        {errorGenerar && <p role="alert" className="error">{errorGenerar}</p>}
        {Pantalla ? <Pantalla {...c} /> : <p className="muted">Este paso todavía no tiene pantalla.</p>}
      </div>
      <button type="button" className="vid-borrar" disabled={accion.activa} onClick={() => { accion.olvidar(); setBorrando(true); }}>Borrar este proyecto</button>
      {borrando && (
        <Confirmar titulo="¿Borrar este proyecto?" boton="Borrar proyecto" ocupado={accion.activa} error={c.error("borrar")} alCerrar={() => setBorrando(false)}
          alConfirmar={() => void hacer("borrar", async () => {
            await api(`/proyectos/${p.id}`, { method: "DELETE" });
            localStorage.removeItem(claveBorrador(p.id));
            navegar("/v2", { replace: true });
          })}>
          <p>Se borran sus textos y sus videos, y se detiene lo que esté en marcha. Las personas que creaste se conservan. No se puede recuperar.</p>
        </Confirmar>
      )}
    </div>
  );
}
