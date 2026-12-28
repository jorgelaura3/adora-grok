import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { Catalogo } from "../../shared/catalog.ts";
import { api } from "../api.ts";
import { PasoAngulos } from "./Angulos.tsx";
import { desactualizado, guardar, leer, lineas, MAX, paraOtroPedido, pasosDe, prepararEnvio, totalVideos, VACIO, validar, type Borrador, type Paso } from "./borrador.ts";
import type { PropsPaso } from "./campos.tsx";
import { mensaje, useIdeas } from "./ideas.ts";
import { PasoGuion, PasoNegocio, PasoTematica, PasoVoz, type Subida } from "./pasos.tsx";
import { cuenta, PasoResumen } from "./Resumen.tsx";

const TITULO: Record<Paso, string> = {
  tematica: "Elige cómo contarlo", guion: "Define el guion", negocio: "Cuéntanos de tu negocio",
  voz: "Duración y voz", angulos: "Elige los ángulos", resumen: "Revisa tu pedido",
};

export function Asistente() {
  const [cat, setCat] = useState<Catalogo>();
  const [error, setError] = useState<string>();
  const [intento, setIntento] = useState(0);
  useEffect(() => {
    let vigente = true;
    setError(undefined);
    api<Catalogo>("/catalog").then((c) => vigente && setCat(c), (e) => vigente && setError(mensaje(e)));
    return () => { vigente = false; };
  }, [intento]);
  if (cat) return <Recorrido cat={cat} />;
  if (error) return <div role="alert"><p className="error">No se pudieron cargar las opciones. {error}</p><button onClick={() => setIntento(intento + 1)}>Intentar otra vez</button></div>;
  return <p role="status">Cargando opciones…</p>;
}

function Recorrido({ cat }: { cat: Catalogo }) {
  const [b, setB] = useState(() => leer(cat));
  const [params, setParams] = useSearchParams();
  const navegar = useNavigate();
  const [intentados, setIntentados] = useState<Paso[]>([]);
  const [rechazo, setRechazo] = useState(0);
  const [subidas, setSubidas] = useState<Subida[]>([]);
  const [subiendoCierre, setSubiendoCierre] = useState(0);
  const [creando, setCreando] = useState(false);
  const [fallo, setFallo] = useState<string | null>(null);
  const formulario = useRef<HTMLFormElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);

  const cambiar: PropsPaso["cambiar"] = (parte) => setB((a) => ({ ...a, ...(typeof parte === "function" ? parte(a) : parte) }));
  const ideas = useIdeas(b, cambiar, cat);
  const subiendo = subidas.filter((s) => !s.error).length;

  // El paso va en la dirección para que «atrás» del navegador retroceda dentro del asistente.
  const pasos = pasosDe(b);
  const revisar = (p: Paso) => validar(p, b, cat, subiendo + subiendoCierre);
  const primeroMal = pasos.findIndex((p) => Object.keys(revisar(p.id)).length);
  const alcance = primeroMal === -1 ? pasos.length - 1 : primeroMal;
  const pedido = pasos.findIndex((p) => p.id === (params.get("paso") ?? b.paso));
  const indice = Math.min(Math.max(pedido, 0), alcance);
  const { id: paso } = pasos[indice]!;
  const errores = intentados.includes(paso) ? revisar(paso) : {};
  const total = totalVideos(lineas(b, cat));

  useEffect(() => guardar({ ...b, paso }), [b, paso]);

  const anterior = useRef(paso);
  useEffect(() => {
    if (anterior.current === paso) return;
    anterior.current = paso;
    window.scrollTo(0, 0);
    titulo.current?.focus({ preventScroll: true });
  }, [paso]);
  useEffect(() => { if (rechazo) formulario.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(); }, [rechazo]);

  function ir(destino: Paso) {
    cambiar({ paso: destino });
    setFallo(null);
    setParams({ paso: destino });
  }

  async function avanzar(e: FormEvent) {
    e.preventDefault();
    if (Object.keys(revisar(paso)).length) {
      setIntentados((i) => [...i, paso]);
      setRechazo((n) => n + 1);
      return;
    }
    if (paso === "resumen") return crear();
    const siguiente = pasos[indice + 1]!.id;
    if (siguiente === "angulos" && !b.angulos.some((a) => a.elegido || !desactualizado(a, b))) void ideas.pedir();
    ir(siguiente);
  }

  async function crear() {
    setCreando(true);
    setFallo(null);
    const envio = prepararEnvio(b, cat);
    cambiar({ envio });
    // Antes de enviar: si se pierde la respuesta o se recarga, el reintento lleva el mismo id.
    guardar({ ...b, paso, envio });
    try {
      const { lote } = await api<{ lote: string }>("/videos", { method: "POST", body: { ...JSON.parse(envio.pedido), pedidoId: envio.id } });
      // Se guarda aquí: al salir de la pantalla el efecto ya no corre.
      guardar(paraOtroPedido(b));
      navegar(`/v1/lote/${lote}`);
    } catch (e) {
      setFallo(mensaje(e));
      setCreando(false);
    }
  }

  async function subir(archivos: File[]) {
    setSubidas((s) => s.filter((x) => !x.error));
    const libres = MAX.fotos - b.fotos.length - subiendo;
    const cola = archivos.map((archivo, i) => {
      const error = !/^image\/(jpeg|png|webp)$/.test(archivo.type) ? "usa una imagen JPG, PNG o WebP."
        : archivo.size > 12 * 1024 * 1024 ? "pesa más de 12 MB."
        : i >= libres ? `no se agregó; el máximo es ${MAX.fotos} fotos.` : undefined;
      return { archivo, id: crypto.randomUUID(), nombre: archivo.name, error };
    });
    setSubidas((s) => [...s, ...cola.map(({ archivo, ...x }) => x)]);
    await Promise.all(cola.filter((c) => !c.error).map(async ({ archivo, id, nombre }) => {
      try {
        const { key } = await api<{ key: string }>("/files", { method: "POST", body: archivo });
        cambiar((a) => ({ fotos: [...a.fotos, { key, nombre }] }));
        setSubidas((s) => s.filter((x) => x.id !== id));
      } catch (e) {
        setSubidas((s) => s.map((x) => (x.id === id ? { ...x, error: mensaje(e) } : x)));
      }
    }));
  }

  function vaciar() {
    if (!confirm("Se borrará todo lo que escribiste en este pedido. ¿Continuar?")) return;
    setB({ ...VACIO, pais: b.pais });
    setIntentados([]);
    setSubidas([]);
    setParams({ paso: "tematica" });
  }

  const props = { b, cambiar, errores, cat };
  return (
    <div className="v1">
      <div className="v1-cabeza">
        <h1>Crear videos</h1>
        <button type="button" onClick={vaciar}>Empezar de cero</button>
      </div>
      <nav aria-label="Pasos">
        <ol className="v1-pasos">
          {pasos.map((p, i) => (
            <li key={p.id} data-hecho={i < indice || undefined}>
              <button type="button" aria-current={i === indice ? "step" : undefined} disabled={i > alcance} onClick={() => ir(p.id)}>
                <b aria-hidden="true">{i + 1}</b><span>{p.nombre}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <form ref={formulario} noValidate onSubmit={avanzar}>
        <h2 ref={titulo} tabIndex={-1}>{TITULO[paso]} <small className="muted">Paso {indice + 1} de {pasos.length}</small></h2>
        {paso === "tematica" && <PasoTematica {...props} />}
        {paso === "guion" && <PasoGuion {...props} />}
        {paso === "negocio" && <PasoNegocio {...props} subidas={subidas} subir={subir} alSubirCierre={setSubiendoCierre} />}
        {paso === "voz" && <PasoVoz {...props} />}
        {paso === "angulos" && <PasoAngulos {...props} ideas={ideas} />}
        {paso === "resumen" && <PasoResumen {...props} ir={ir} />}
        {fallo && <p role="alert" className="panel v1-fallo"><strong>No se pudo crear el pedido.</strong> {fallo} Tus datos siguen aquí.</p>}
        <div className="v1-pie">
          {indice > 0 && <button type="button" onClick={() => ir(pasos[indice - 1]!.id)}>Atrás</button>}
          {Object.keys(errores).length > 0 && <span role="alert" className="error">Falta completar algo en este paso.</span>}
          <button className="primary" disabled={creando}>{paso !== "resumen" ? "Siguiente" : creando ? "Creando…" : total ? `Crear ${cuenta(total)}` : "Crear"}</button>
        </div>
      </form>
    </div>
  );
}
