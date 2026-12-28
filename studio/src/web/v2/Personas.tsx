import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Avatar, AvatarGuardado } from "../../server/v2/avatar/tipos.ts";
import type { PapelProyecto, PersonaProyecto } from "../../server/v2/production/tipos.ts";
import { ApiError } from "../api.ts";
import { api } from "./campos.ts";
import { UsoMotores } from "../engines/Costo.tsx";
import { Campo } from "../v1/campos.tsx";
import { useAccion, useSeguir } from "../v1/seguir.ts";
import { Fotos, type Foto } from "./Archivos.tsx";
import { useMuestras } from "../voz/Muestra.tsx";
import { datosDe, pasoDe, useCarga, useDevolverFoco, type PropsPaso } from "./comun.ts";
import { Pie } from "./Pie.tsx";

type C = PropsPaso<"avatar">;
type Letra = PersonaProyecto["etiqueta"];
interface Nueva { modo: "describir" | "inspiracion" | "propias" | "guardada"; descripcion: string; inspiracion: Foto[]; propias: Foto[]; consentimiento: boolean }
const NUEVA: Nueva = { modo: "describir", descripcion: "", inspiracion: [], propias: [], consentimiento: false };
const MODO: Record<Nueva["modo"], string> = { describir: "Describirla", inspiracion: "Partir de una foto", propias: "Soy yo", guardada: "Usar una anterior" };

export function PasoPersonas(c: C) {
  const { p, paso, editable } = c;
  const guiones = pasoDe(p, "guiones")!;
  const { datos, error, reintentar } = useCarga<{ personas: PapelProyecto[] }>(guiones.datos ? `/proyectos/${p.id}/personas` : null, `${guiones.version}.${paso.version}`);
  const [estados, setEstados] = useState<Partial<Record<Letra, string>>>({});
  if (error && !datos) return <div role="alert"><p className="error">{error}</p><button type="button" onClick={reintentar}>Intentar otra vez</button></div>;
  if (!datos) return guiones.datos && <p role="status">Buscando quién habla en tus guiones…</p>;
  const { personas } = datos;
  const nombre = (x: PapelProyecto) => x.nombres.filter((n) => n !== "Narrador").join(" y ") || (personas.length > 1 ? `Persona ${x.etiqueta === "A" ? 1 : 2}` : "La persona del video");
  const elegida = (l: Letra) => paso.datos?.personas.find((x) => x.etiqueta === l);
  const pendientes = personas.filter((x) => !elegida(x.etiqueta) || estados[x.etiqueta] !== "listo").map(nombre);
  return (
    <>
      <p className="muted">{personas.length > 1 ? "Este formato necesita dos personas distintas." : "Será la misma persona en todos los videos de este proyecto."} Son caras creadas por IA, salvo que uses tus propias fotos.</p>
      {personas.map((x) => (
        <Papel key={x.etiqueta} c={c} letra={x.etiqueta} nombre={nombre(x)} persona={elegida(x.etiqueta)} lista={estados[x.etiqueta] === "listo"} avisar={(e) => setEstados((a) => (a[x.etiqueta] === e ? a : { ...a, [x.etiqueta]: e }))} />
      ))}
      <Pie c={c} falta={pendientes.length ? `Falta elegir: ${pendientes.join(" y ")}.` : undefined} />
    </>
  );
}

function Papel({ c, letra, nombre, persona, lista, avisar }: { c: C; letra: Letra; nombre: string; persona?: PersonaProyecto; /** Ya se sabe cómo es quien habla. */ lista: boolean; avisar(estado?: string): void }) {
  const { bor, editable, paso } = c;
  // Lo último que se pidió para este papel, por si no sale o hay que cambiar algo. No es un borrador: no impide aprobar.
  const ultima = `pedida.${letra}`;
  const clave = `avatar.${letra}.nueva`, nueva = bor.de<Nueva>(clave);
  const id = `papel-${letra}`;
  /** Cambia solo a esta persona; la otra se envía como estaba. */
  const guardar = (en: string, cambio: Partial<PersonaProyecto>) => c.hacer(en, () => c.llamar("/pasos/avatar", {
    version: paso.version,
    cambio: { personas: [...(paso.datos?.personas ?? []).filter((x) => x.etiqueta !== letra), { ...persona, ...cambio, etiqueta: letra }] },
  }, "PUT"));
  return (
    <section className="panel v2-papel" aria-labelledby={id}>
      <h3 id={id} tabIndex={-1} data-parte={`avatar.${letra}`}>{nombre}</h3>
      {persona && !(nueva && editable) && <VerAvatar key={persona.avatarId} c={c} letra={letra} nombre={nombre} avatarId={persona.avatarId} opcion={persona.opcion} avisar={avisar} />}
      {editable && (nueva || !persona) && <Crear c={c} letra={letra} nombre={nombre} clave={clave} x={nueva ?? NUEVA} conSalida={!!persona} alCrear={() => bor.poner(ultima, nueva)} alUsar={(a) => guardar(clave, { avatarId: a.id, opcion: a.elegida })} />}
      {persona && (
        <div className="v1-campo v2-voz">
          <label htmlFor={`voz-${letra}`}>Voz de {nombre === "La persona del video" ? "la persona" : nombre}</label>
          <select id={`voz-${letra}`} value={persona.voz} disabled={!editable || c.ocupado} onChange={(e) => void guardar(`voz-${letra}`, { voz: e.target.value as PersonaProyecto["voz"] })}>
            {c.cat.voces.map((v) => <option key={v.id} value={v.id}>{v.nombre}{v.descripcion && `: ${v.descripcion}`}</option>)}
          </select>
          {c.error(`voz-${letra}`) && <p role="alert" className="error">{c.error(`voz-${letra}`)}</p>}
          {lista && <Tonos c={c} persona={persona} />}
        </div>
      )}
      {editable && persona && !nueva && <button type="button" data-editar={clave} aria-label={`Cambiar de persona: ${nombre}`} disabled={c.ocupado} onClick={() => bor.poner(clave, bor.de<Nueva>(ultima) ?? NUEVA)}>Cambiar de persona</button>}
    </section>
  );
}

function Tonos({ c, persona }: { c: C; persona: PersonaProyecto }) {
  const muestras = useMuestras({ motor: c.p.motor?.id, pais: datosDe(c.p).brief.pais, persona: persona.avatarId, opcion: persona.opcion });
  return (
    <>
      <ul className="voz-lista" aria-label="Muestras de cada tono">{c.cat.voces.map((v) => <li key={v.id}>{v.nombre}{muestras.boton(v)}</li>)}</ul>
      {muestras.estado}
      <p className="muted v1-ayuda">{muestras.hay && "Es la voz que narra, de hombre o de mujer según la descripción de la persona. "}Cuando habla a cámara, su voz la crea el video y puede sonar distinta.</p>
    </>
  );
}

function Crear({ c, letra, nombre, clave, x, conSalida, alCrear, alUsar }: { c: C; letra: Letra; nombre: string; clave: string; x: Nueva; conSalida: boolean; alCrear(): void; alUsar(a: AvatarGuardado): Promise<boolean> }) {
  const guardadas = useCarga<{ avatares: AvatarGuardado[] }>("/avatares");
  const [subiendo, setSubiendo] = useState(0);
  const [falta, setFalta] = useState<string>();
  const poner = (parte: Partial<Nueva> | ((a: Nueva) => Partial<Nueva>)) => { setFalta(undefined); c.bor.poner<Nueva>(clave, (a = x) => ({ ...a, ...(typeof parte === "function" ? parte(a) : parte) })); };
  const enUso = c.paso.datos?.personas.map((y) => y.avatarId) ?? [];
  const libres = guardadas.datos?.avatares.filter((a) => !enUso.includes(a.id)) ?? [];
  const id = `nueva-${letra}`, error = c.error(clave);
  const motivo = subiendo ? "Espera a que termine de subir la foto." : x.modo === "describir" && !x.descripcion.trim() ? "Describe a la persona." : x.modo === "inspiracion" && !x.inspiracion.length ? "Sube una foto."
    : x.modo === "propias" && !x.propias.length ? "Sube al menos una foto tuya." : x.modo === "propias" && !x.consentimiento ? "Confirma que las fotos son tuyas." : undefined;
  async function crear(e: FormEvent) {
    e.preventDefault();
    if (motivo) return setFalta(motivo);
    const bien = await c.hacer(clave, () => c.llamar("/personas", {
      etiqueta: letra, nombre: nombre.slice(0, 80), descripcion: x.descripcion.trim(),
      ...(x.modo === "inspiracion" && { fotoInspiracion: x.inspiracion[0]!.key }),
      ...(x.modo === "propias" && { fotosPropias: x.propias.map((f) => f.key), consentimiento: x.consentimiento }),
    }));
    if (bien) { alCrear(); c.bor.poner(clave, undefined); }
  }
  return (
    <form className="v1-edicion" noValidate onSubmit={(e) => void crear(e)}>
      <fieldset className="v1-grupo">
        <legend>¿Cómo quieres elegirla?</legend>
        <div className="v1-opciones v2-modos">
          {(Object.keys(MODO) as Nueva["modo"][]).filter((m) => m !== "guardada" || libres.length > 0 || x.modo === m).map((m) => (
            <label key={m} className="panel v1-opcion"><input type="radio" name={`modo-${letra}`} checked={x.modo === m} onChange={() => poner({ modo: m })} /><span>{MODO[m]}</span></label>
          ))}
        </div>
      </fieldset>
      {x.modo === "guardada" ? (
        <>
          {guardadas.error && <p role="alert" className="error">{guardadas.error}</p>}
          <ul className="v2-caras">
            {libres.map((a) => (
              <li key={a.id}>
                <img src={`/api/files/${a.referencias[0]!.key}`} alt="" loading="lazy" />
                <p><strong>{a.nombre}</strong></p>
                <p className="muted v2-corto">{a.descripcion}</p>
                {a.pedidoPor && <p className="muted">La creó {a.pedidoPor}</p>}
                <button type="button" aria-label={`Usar a ${a.nombre}`} disabled={c.ocupado} onClick={() => void alUsar(a).then((bien) => { if (bien) c.bor.poner(clave, undefined); })}>Usar</button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          {x.modo === "inspiracion" && <Fotos id={`${id}-foto`} etiqueta="Foto de inspiración" min={1} max={1} fotos={x.inspiracion} alSubir={setSubiendo} cambiar={(f) => poner((a) => ({ inspiracion: f(a.inspiracion) }))} ayuda="Se toma el estilo, la ropa y el ánimo. La cara será otra." />}
          {x.modo === "propias" && (
            <>
              <Fotos id={`${id}-propias`} etiqueta="Fotos de tu cara" min={1} max={3} fotos={x.propias} alSubir={setSubiendo} cambiar={(f) => poner((a) => ({ propias: f(a.propias) }))} ayuda="Hasta 3: de frente y de cada lado, con buena luz." />
              <label className="v1-check"><input type="checkbox" checked={x.consentimiento} onChange={(e) => poner({ consentimiento: e.target.checked })} /><span>Las fotos son mías y acepto que se use mi imagen en estos videos.</span></label>
            </>
          )}
          <Campo id={`${id}-desc`} etiqueta="Cómo es la persona" filas={3} max={1500} opcional={x.modo !== "describir"} valor={x.descripcion}
            placeholder="Mujer de unos 35 años, pelo negro recogido, ropa sencilla y gesto amable" alCambiar={(descripcion) => poner({ descripcion })} />
          <p className="muted">Se crean 4 opciones y un revisor descarta las que tengan defectos. Tarda 1 o 2 minutos. Siempre son personas adultas.</p>
        </>
      )}
      {(falta ?? error) && <p role="alert" className="error">{falta ?? error}</p>}
      <div className="row">
        {x.modo !== "guardada" && <button className="primary" disabled={c.ocupado}>{c.ocupado ? "Un momento…" : "Crear opciones"}</button>}
        {conSalida && <button type="button" onClick={() => c.bor.poner(clave, undefined)}>Dejar la actual</button>}
      </div>
    </form>
  );
}

function VerAvatar({ c, letra, nombre, avatarId, opcion, avisar }: { c: C; letra: Letra; nombre: string; avatarId: string; /** La que usa este proyecto. */ opcion?: number; avisar(estado?: string): void }) {
  const cual = opcion ? `?opcion=${opcion}` : "";
  const { datos: a, aviso, noExiste, poner, recargar } = useSeguir(avatarId, (signal) => api<Avatar>(`/avatares/${avatarId}${cual}`, { signal }), (x) => x.estado === "creando" || x.estado === "preparando");
  const accion = useAccion();
  useDevolverFoco(accion.activa);
  const claveNota = `avatar.${letra}.nota`, nota = c.bor.de<string>(claveNota);
  const avisa = useRef(avisar);
  avisa.current = avisar;
  useEffect(() => { avisa.current(a?.estado); return () => avisa.current(undefined); }, [a?.estado]);
  if (noExiste) return <p className="error">Esta persona ya no existe. Elige otra.</p>;
  if (!a) return aviso ? <p role="alert" className="error">{aviso}</p> : <p role="status">Buscando a la persona…</p>;

  const enviar = async (en: string, ruta: string, body?: unknown) => {
    let bien = false;
    await accion.hacer(en, async () => {
      const nuevo = await api<Avatar>(`/avatares/${avatarId}${ruta}`, { method: "POST", body }).catch((e) => { if (e instanceof ApiError && e.status === 409) recargar(); throw e; });
      poner(() => nuevo);
      bien = true;
    });
    return bien;
  };
  /** Se guarda en el proyecto: los videos hechos con otra quedan por revisar. */
  const elegir = (numero: number) => accion.hacer("elegir", async () => {
    await c.llamar(`/personas/${letra}/elegir`, { opcion: numero }).catch((e) => { recargar(); throw e; });
    const nuevo = await api<Avatar>(`/avatares/${avatarId}?opcion=${numero}`);
    poner(() => nuevo);
  });
  const enMarcha = a.estado === "creando" || a.estado === "preparando", libre = c.editable && !enMarcha;
  const opciones = a.rondas.findLast((r) => r.opciones.length)?.opciones ?? [];
  // La elegida puede ser de una ronda anterior.
  const suya = a.rondas.flatMap((r) => r.opciones).find((o) => o.numero === a.elegida);
  const vistas = suya && !opciones.includes(suya) ? [suya, ...opciones] : opciones;
  async function otras(e: FormEvent) {
    e.preventDefault();
    if (await enviar("otras", "/otras", { nota: nota!.trim() })) c.bor.poner(claveNota, undefined);
  }
  return (
    <>
      {aviso && <p role="alert" className="error">{aviso}</p>}
      {enMarcha && (
        <div className="v2-marcha">
          <p role="status">{a.etapa || "En espera"}. {a.estado === "creando" ? "Podrás elegir cuando termine la revisión." : "Se crean otras vistas de la persona elegida para que no cambie entre escenas."}</p>
          <progress max={1} value={a.progreso} aria-label={`Avance: ${nombre}`} />
        </div>
      )}
      {a.estado === "opciones" && <p role="status"><strong>Elige una opción.</strong> <span className="muted">Pasaron la revisión y cada una lleva su puntaje.</span></p>}
      {a.estado === "listo" && <p role="status" className="v2-hecho">Persona lista.</p>}
      {a.error && !enMarcha && (
        <div role="alert" className="v2-fallo">
          <p className="error">{a.error}</p>
          {libre && <button type="button" disabled={accion.activa} onClick={() => void enviar("reintentar", `/reintentar${cual}`)}>Intentar otra vez</button>}
        </div>
      )}
      {vistas.length > 0 && a.estado !== "creando" && (
        <ul className="v2-opciones">
          {vistas.map((o) => {
            const elegida = o.numero === a.elegida;
            return (
              <li key={o.numero} data-elegida={elegida || undefined}>
                <img src={`/api/files/${o.key}`} alt={`Opción ${o.numero}: ${o.descripcion}`} />
                <p><strong>Opción {o.numero}</strong> <span className="muted">{o.puntaje} de 10</span>{o.recomendada && <b className="v2-hecho"> Recomendada</b>}</p>
                <p className="muted">{o.motivo}</p>
                {c.editable && <button type="button" aria-pressed={elegida} aria-label={`${elegida ? "Elegida" : "Elegir"}: opción ${o.numero}`} aria-disabled={!libre || accion.activa || elegida || undefined} onClick={() => { if (libre && !accion.activa && !elegida) void elegir(o.numero); }}>{elegida ? "Elegida" : "Elegir"}</button>}
              </li>
            );
          })}
        </ul>
      )}
      {["elegir", "reintentar"].includes(accion.en ?? "") && accion.error && <p role="alert" className="error">{accion.error}</p>}
      {a.avisos.length > 0 && <details className="v1-revisar"><summary>{a.avisos.length === 1 ? "Un detalle de la revisión" : `${a.avisos.length} detalles de la revisión`}</summary><ul>{a.avisos.map((t) => <li key={t}>{t}</li>)}</ul></details>}
      {/* Una persona traída de otro proyecto pudo hacerse con otro motor. */}
      <UsoMotores grupo={`avatar-${avatarId}`} motor={a.creadoEn >= c.p.creado ? c.p.motor : undefined} refrescar={`${a.estado} ${a.progreso}`} />
      {libre && (nota !== undefined ? (
        <form className="v1-edicion" noValidate onSubmit={(e) => void otras(e)}>
          <Campo id={`nota-${letra}`} etiqueta="Qué quieres cambiar" opcional filas={2} max={1000} valor={nota} autoFocus ayuda="Por ejemplo: «Como la opción 2, pero con lentes». Vacío, se crean cuatro personas distintas." alCambiar={(v) => c.bor.poner(claveNota, v)} />
          {accion.en === "otras" && accion.error && <p role="alert" className="error">{accion.error}</p>}
          <div className="row"><button className="primary" disabled={accion.activa}>Crear otras 4</button><button type="button" onClick={() => c.bor.poner(claveNota, undefined)}>Descartar</button></div>
        </form>
      ) : <button type="button" data-editar={claveNota} aria-label={`Pedir otras opciones: ${nombre}`} onClick={() => c.bor.poner(claveNota, "")}>Pedir otras opciones</button>)}
    </>
  );
}
