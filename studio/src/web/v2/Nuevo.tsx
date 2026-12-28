import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import type { VistaProyecto } from "../../server/v2/projects/tipos.ts";
import type { Catalogo, Formato } from "../../shared/catalog.ts";
import { api } from "./campos.ts";
import { useAccion } from "../v1/seguir.ts";
import { SelectorMotor } from "../engines/SelectorMotor.tsx";
import { mensaje } from "../v1/ideas.ts";
import { useBorradores, useCatalogo } from "./comun.ts";
import { aDatos, FICHA_VACIA, revisarFicha, type Ficha } from "./ficha.ts";
import { FormFicha } from "./FormFicha.tsx";

export const CLAVE_NUEVO = "studio.v2.nuevo";

export function Nuevo() {
  const { cat, formatos, error, reintentar } = useCatalogo();
  const [params] = useSearchParams();
  if (error) return <div role="alert"><p className="error">No se pudieron cargar las opciones. {error}</p><button type="button" onClick={reintentar}>Intentar otra vez</button></div>;
  if (!cat || !formatos) return <p role="status">Cargando opciones…</p>;
  const f = formatos.find((x) => x.id === params.get("formato"));
  return f ? <Formulario key={f.id} cat={cat} f={f} /> : <Navigate to="/v2" replace />;
}

/** Valida una ficha y lleva el foco a lo primero que falte. */
export function useRevision(x: Ficha, f: Formato, cat: Catalogo) {
  const [intentado, setIntentado] = useState(0);
  const [subiendo, setSubiendo] = useState({ fotos: 0, video: 0, cierre: 0 });
  const formulario = useRef<HTMLFormElement>(null);
  useEffect(() => { if (intentado) formulario.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(); }, [intentado]);
  const errores = revisarFicha(x, f, cat, subiendo.fotos + subiendo.video + subiendo.cierre);
  return {
    formulario, errores: intentado ? errores : {},
    alSubir: (que: "fotos" | "video" | "cierre", n: number) => setSubiendo((s) => ({ ...s, [que]: n })),
    /** false si falta algo; en ese caso lo muestra. */
    bien() { if (!Object.keys(errores).length) return true; setIntentado((n) => n + 1); return false; },
  };
}

function Formulario({ cat, f }: { cat: Catalogo; f: Formato }) {
  const bor = useBorradores(CLAVE_NUEVO);
  const navegar = useNavigate();
  const accion = useAccion();
  const x: Ficha = { ...FICHA_VACIA, ...bor.de<Ficha>("ficha") };
  const motor = bor.de<string>("motor") ?? null;
  const revision = useRevision(x, f, cat);
  const cambiar = (parte: Partial<Ficha> | ((x: Ficha) => Partial<Ficha>)) => {
    bor.poner("formato", f.id);
    bor.poner<Ficha>("ficha", (a) => { const antes = { ...FICHA_VACIA, ...a }; return { ...antes, ...(typeof parte === "function" ? parte(antes) : parte) }; });
  };

  function crear(e: FormEvent) {
    e.preventDefault();
    if (!revision.bien()) return;
    void accion.hacer("crear", async () => {
      const datos = { ...aDatos(x, f), ...(motor && { motor }) }, pedido = JSON.stringify(datos), previo = bor.de<{ id: string; pedido: string }>("envio");
      // Si se pierde la respuesta, repetir lo mismo devuelve el mismo proyecto.
      const envio = previo?.pedido === pedido ? previo : { id: crypto.randomUUID(), pedido };
      bor.poner("envio", envio);
      const p = await api<VistaProyecto>("/proyectos", { method: "POST", body: { ...datos, pedidoId: envio.id } });
      let destino = "datos", fallo: string | undefined;
      try {
        await api(`/proyectos/${p.id}/pasos/datos/aprobar`, { method: "POST", body: { version: p.pasos[0]!.version } });
        destino = "estrategia";
        await api(`/proyectos/${p.id}/pasos/estrategia/ejecutar`, { method: "POST", body: {} });
      } catch (e) { fallo = mensaje(e); }
      localStorage.removeItem(CLAVE_NUEVO);
      navegar(`/v2/${p.id}?paso=${destino}`, { replace: true, state: { fallo } });
    });
  }
  function vaciar() {
    if (!confirm("Se borrará todo lo que escribiste en este formulario. ¿Continuar?")) return;
    for (const k of ["ficha", "formato", "motor", "envio"]) bor.poner(k, undefined);
  }
  const { errores } = revision;
  return (
    <div className="v1 v2">
      <p><Link to="/v2">Cambiar de formato</Link></p>
      <div className="v1-cabeza">
        <h1>{f.nombre}</h1>
        {bor.hay("ficha") && <button type="button" onClick={vaciar}>Vaciar</button>}
      </div>
      <p className="muted">{f.resumen} Primero, cuéntanos de tu negocio.</p>
      <form ref={revision.formulario} noValidate onSubmit={crear}>
        <FormFicha motor={motor} x={x} f={f} cat={cat} errores={errores} cambiar={cambiar} alSubir={revision.alSubir} />
        <SelectorMotor valor={motor} alCambiar={(m) => { bor.poner("formato", f.id); bor.poner("motor", m); }} />
        {accion.error && <p role="alert" className="panel v1-fallo"><strong>No se pudo crear el proyecto.</strong> {accion.error} Tus datos siguen aquí.</p>}
        <div className="v1-pie">
          {Object.keys(errores).length > 0 && <span role="alert" className="error">{errores.subida ?? "Falta completar algo."}</span>}
          <button className="primary" disabled={accion.activa}>{accion.activa ? "Creando…" : "Crear la estrategia"}</button>
        </div>
      </form>
    </div>
  );
}
