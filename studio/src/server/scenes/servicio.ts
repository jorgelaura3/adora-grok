import { conCalidad } from "../../shared/schemas.ts";
import type { Ctx, Trabajo } from "../contracts.ts";
import type { CargaClip, CargaImagen, Escenas, EscenaVigente, EscenaVisual, EstadoImagen, PedidoEscenas, PersonaVisual, ResultadoClipEscena } from "./tipos.ts";

export const TIPO_IMAGEN = "escena.imagen";
export const TIPO_CLIP = "escena.clip";

const detenido = (t: Trabajo) => t.status === "fallido" || t.status === "cancelado";

export function crearEscenas(ctx: Ctx): Escenas {
  /** Todo o nada, y compatible con una transacción de quien llama. */
  function atomico<T>(fn: () => T): T {
    ctx.db.exec("SAVEPOINT escenas");
    try {
      const r = fn();
      ctx.db.exec("RELEASE escenas");
      return r;
    } catch (e) {
      ctx.db.exec("ROLLBACK TO escenas; RELEASE escenas");
      throw e;
    }
  }

  const encolarTrabajo = (type: string, groupId: string, c: CargaImagen | CargaClip) => ctx.queue.enqueue({
    type, groupId, payload: c, dependsOn: c.dependsOn,
    key: `${c.prefijo}:${type}:${c.escena.numero}:v${c.version}`,
  }).id;

  function vigentes(groupId: string, prefijo?: string): EscenaVigente[] {
    const mapa = new Map<string, EscenaVigente>();
    // group() va por orden de creación, así que queda la última versión.
    for (const t of ctx.queue.group(groupId)) {
      if (t.type !== TIPO_IMAGEN && t.type !== TIPO_CLIP) continue;
      const c = t.payload as CargaImagen | CargaClip;
      if (prefijo !== undefined && c.prefijo !== prefijo) continue;
      const id = JSON.stringify([c.prefijo, c.escena.numero]);
      const e = mapa.get(id) ?? ({ prefijo: c.prefijo, numero: c.escena.numero } as EscenaVigente);
      mapa.set(id, Object.assign(e, { [t.type === TIPO_IMAGEN ? "imagen" : "clip"]: t }));
    }
    // Una escena puede usar la imagen de otra. Cada imagen nueva trae su clip; si un clip volvió a una imagen anterior, esa es la que vale.
    for (const e of mapa.values()) {
      const suya = e.clip && ctx.queue.get(e.clip.payload.imagenJobId);
      if (suya) e.imagen = suya as EscenaVigente["imagen"];
    }
    return [...mapa.values()].sort((a, b) => a.numero - b.numero);
  }

  function vigente(groupId: string, numero: number, prefijo?: string): EscenaVigente {
    const [actual, otra] = vigentes(groupId, prefijo).filter((e) => e.numero === numero);
    if (!actual) throw new Error(`No existe la escena ${numero}`);
    if (otra) throw new Error(`Hay varios videos con la escena ${numero}: indica el prefijo`);
    return actual;
  }

  const versiones = (tipo: string, groupId: string, c: CargaImagen | CargaClip) => ctx.queue.group(groupId).filter((t) => {
    const p = t.payload as CargaImagen;
    return t.type === tipo && p.prefijo === c.prefijo && p.escena.numero === c.escena.numero;
  });
  /** Número libre: la vigente no siempre es la última si después hubo un intento que no salió. */
  const siguiente = (tipo: string, groupId: string, c: CargaImagen | CargaClip) => versiones(tipo, groupId, c).length + 1;

  /** La primera imagen que fijó el producto. Una escena anterior a ella se creó sin esperarla. */
  const guiaDe = (groupId: string, prefijo: string) => ctx.queue.group(groupId).find((t) => {
    const c = t.payload as CargaImagen;
    return t.type === TIPO_IMAGEN && c.prefijo === prefijo && c.esReferencia;
  })?.id;

  /** Sin `correcciones` si cambió lo que se ve: los rechazos hablaban de la escena anterior. */
  const imagenNueva = (imagen: EscenaVigente["imagen"], groupId: string, clip: CargaClip, escena: EscenaVisual, correcciones?: string[]) => {
    const c = imagen.payload;
    const referenciaJobId = c.referenciaJobId ?? (c.esReferencia ? imagen.id : guiaDe(groupId, clip.prefijo));
    return encolarTrabajo(TIPO_IMAGEN, groupId, {
      // La imagen pudo prestarla otra escena: la nueva es de la escena del clip.
      ...c, prefijo: clip.prefijo, personas: c.personas.map((x) => fijada({ ...(clip.personas.find((y) => y.label === x.label) ?? x), imagenJobId: x.imagenJobId }, imagen.id)), escena: { ...escena, numero: clip.escena.numero }, correcciones, version: siguiente(TIPO_IMAGEN, groupId, clip),
      // Las demás escenas copiaron el producto de esta: su nueva versión también debe copiarlo.
      referenciaJobId, dependsOn: [...new Set([...c.dependsOn, ...(referenciaJobId ? [referenciaJobId] : [])])],
    });
  };

  /** La imagen terminada más reciente con esa misma descripción. */
  const imagenHecha = (groupId: string, c: CargaImagen | CargaClip, queSeVe: string) =>
    versiones(TIPO_IMAGEN, groupId, c).findLast((t) => t.status === "listo" && (t.payload as CargaImagen).escena.queSeVe === queSeVe);

  /** Reintenta un trabajo detenido, empezando por lo que lo detuvo. */
  function revivir(id: string) {
    const t = ctx.queue.get(id);
    if (!t || !detenido(t)) return;
    if (t.type === TIPO_IMAGEN || t.type === TIPO_CLIP) (t.payload as CargaImagen).dependsOn.forEach(revivir);
    ctx.queue.retry(id);
  }

  return {
    vigentes,
    encolar(p) {
      validar(p);
      const { groupId, prefijo, producto, aspecto, motor, dependsOn = [], antesDeClips = [] } = p;
      const comun = (escena: EscenaVisual) => ({
        prefijo, version: 1, escena, producto, aspecto, motor, estiloVisual: p.estiloVisual,
        personas: quienes(escena),
      });
      const quienes = (escena: EscenaVisual) => (p.personas ?? []).filter((x) => escena.personas?.includes(x.label) ?? true);
      const conImagen = p.escenas.filter((e) => e.imagenDe === undefined && !e.imagenJobId);
      const guia = producto.fotos.length || p.sinReferencia ? undefined : escenaDeReferencia(conImagen, producto.nombre);

      return atomico(() => {
        const propias = new Map<number, string>();
        const sinFoto = (p.personas ?? []).some((x) => !x.keys.length);
        /** Crea antes las imágenes que copia: la del producto y la primera de cada persona sin fotos. Nunca hay vueltas: las de personas son de escenas anteriores. */
        const imagen = (escena: EscenaVisual): string => {
          const hecha = propias.get(escena.numero);
          if (hecha) return hecha;
          // La guía puede copiar a una persona de una escena anterior; esa todavía no muestra el producto y no la espera.
          const antes = sinFoto && !!guia && conImagen.indexOf(escena) < conImagen.indexOf(guia);
          const referenciaJobId = guia && escena !== guia && !antes ? imagen(guia) : undefined;
          const personas = quienes(escena).map((x) => {
            const primera = x.keys.length ? escena : conImagen.find((e) => quienes(e).includes(x))!;
            return primera === escena ? x : { ...x, imagenJobId: imagen(primera) };
          });
          const id = encolarTrabajo(TIPO_IMAGEN, groupId, {
            ...comun({ ...escena, queSeVe: loQueSeVe(escena) }), personas, esReferencia: escena === guia, referenciaJobId,
            dependsOn: [...new Set([...dependsOn, ...(referenciaJobId ? [referenciaJobId] : []), ...personas.flatMap((x) => x.imagenJobId ?? [])])],
          });
          propias.set(escena.numero, id);
          return id;
        };
        const referencia = guia && imagen(guia);
        conImagen.forEach(imagen);
        const imagenes = p.escenas.map((e) => e.imagenJobId ?? propias.get(e.imagenDe ?? e.numero)!);
        const clips = p.escenas.map((escena, i) => encolarTrabajo(TIPO_CLIP, groupId, {
          ...comun(escena), ...conCalidad(p.calidad), imagenJobId: imagenes[i]!, referenciaJobId: referencia,
          dependsOn: [imagenes[i]!, ...(escena.vozJobId ? [escena.vozJobId] : []), ...antesDeClips],
        }));
        return { imagenes, clips };
      });
    },
    repetir({ groupId, numero, que: pedido, prefijo, personas = [] }) {
      const { imagen: ultima, clip } = vigente(groupId, numero, prefijo);
      const actuales = clip.payload.personas.map((x) => personas.find((y) => y.label === x.label) ?? x);
      const otraCara = JSON.stringify(actuales) !== JSON.stringify(clip.payload.personas), que = otraCara ? "imagen" : pedido;
      // Para otro clip no hace falta la imagen que no salió: sirve la que ya estaba hecha.
      const hecha = que === "clip" && detenido(ultima) ? imagenHecha(groupId, clip.payload, loQueSeVe(clip.payload.escena)) : undefined;
      const imagen = (hecha as typeof ultima | undefined) ?? ultima;

      return atomico(() => {
        const enCurso = [imagen, clip].some((t) => t.status !== "listo" && !detenido(t));
        if (otraCara ? enCurso : imagen.status !== "listo" || (que === "clip" && !hecha && clip.status !== "listo")) {
          revivir(clip.id);
          return { imagen: imagen.id, clip: clip.id };
        }
        const rechazos = ((imagen.state as EstadoImagen | null)?.intentos ?? []).filter((i) => !i.aprobada && i.motivo).map((i) => i.motivo);
        const imagenId = que === "imagen"
          ? imagenNueva(imagen, groupId, { ...clip.payload, personas: actuales }, imagen.payload.escena, [...new Set([...(imagen.payload.correcciones ?? []), ...rechazos])]) : imagen.id;
        const c = clip.payload;
        // Con otra imagen, lo que falló en el clip anterior ya no viene al caso.
        const correcciones = que === "clip" ? [...new Set([...(c.correcciones ?? []), ...((clip.result as ResultadoClipEscena | null)?.defectos ?? [])])] : undefined;
        const clipId = encolarTrabajo(TIPO_CLIP, groupId, {
          ...c, personas: actuales, version: siguiente(TIPO_CLIP, groupId, c), imagenJobId: imagenId, anteriorJobId: undefined, correcciones,
          dependsOn: c.dependsOn.map((d) => (d === c.imagenJobId ? imagenId : d)),
        });
        return { imagen: imagenId, clip: clipId };
      });
    },
    otraCalidad(groupId, prefijo, calidad) {
      atomico(() => {
        for (const { clip: { id, status, payload: { calidad: _, ...c } } } of vigentes(groupId, prefijo)) {
          if (status !== "pendiente") continue;
          encolarTrabajo(TIPO_CLIP, groupId, { ...c, ...conCalidad(calidad), version: siguiente(TIPO_CLIP, groupId, c as CargaClip) } as CargaClip);
          ctx.queue.cancelGroup(groupId, [id]);
        }
      });
    },
    cambiar({ groupId, numero, prefijo, escena: cambios }) {
      const { imagen, clip } = vigente(groupId, numero, prefijo);
      const c = clip.payload;
      const escena = { ...c.escena, ...cambios };
      const otraEscena = escena.queSeVe !== c.escena.queSeVe;
      // El fotograma describía la escena anterior.
      if (otraEscena) delete escena.fotograma;

      return atomico(() => {
        // Al volver a una descripción anterior, o si el último intento no salió, sirve la imagen que ya estaba hecha.
        const hecha = otraEscena || detenido(imagen) ? imagenHecha(groupId, c, loQueSeVe(escena)) : imagen;
        const imagenId = hecha?.id ?? (otraEscena ? imagenNueva(imagen, groupId, c, escena) : imagen.id);
        const anteriorJobId = escena.speech ? undefined
          : versiones(TIPO_CLIP, groupId, c).findLast((t) => t.status === "listo" && (t.payload as CargaClip).imagenJobId === imagenId)?.id;
        const clipId = encolarTrabajo(TIPO_CLIP, groupId, {
          ...c, escena, version: siguiente(TIPO_CLIP, groupId, c), imagenJobId: imagenId, anteriorJobId,
          dependsOn: [...c.dependsOn.filter((d) => d !== c.imagenJobId && d !== c.escena.vozJobId), imagenId, ...(escena.vozJobId ? [escena.vozJobId] : [])],
        });
        return { imagen: imagenId, clip: clipId };
      });
    },
  };
}

/** Al rehacer la imagen que fijó a alguien, la nueva lo copia de la anterior: las demás escenas ya lo hicieron. */
const fijada = (p: PersonaVisual, imagenJobId: string): PersonaVisual => (p.keys.length || p.imagenJobId ? p : { ...p, imagenJobId });

/** Lo que muestra la imagen fija de la escena. */
const loQueSeVe = (e: EscenaVisual) => e.fotograma ?? e.queSeVe;

const plano = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Primera escena que muestra el producto; undefined si ninguna lo muestra. */
export function escenaDeReferencia(escenas: EscenaVisual[], nombre: string): EscenaVisual | undefined {
  const palabras = plano(nombre).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Palabra completa: «Sol» no está en «consola».
  const loNombra = new RegExp(`(?<![\\p{L}\\p{N}])${palabras}(?![\\p{L}\\p{N}])`, "u");
  return escenas.find((e) => e.objetivo === "producto" || loNombra.test(plano(e.queSeVe)))
    ?? escenas.find((e) => e.objetivo === "resultado" || e.objetivo === "oferta");
}

function validar({ escenas, producto, personas = [] }: PedidoEscenas) {
  if (!escenas.length) throw new Error("No hay escenas");
  if (!producto.nombre.trim()) throw new Error("Falta el nombre del producto");
  if (new Set(escenas.map((e) => e.numero)).size !== escenas.length) throw new Error("Hay escenas con el mismo número");
  const labels = new Set(personas.map((p) => p.label));
  for (const e of escenas) {
    if (!e.vozJobId && !((e.segundos ?? 0) > 0)) throw new Error(`La escena ${e.numero} necesita segundos o una voz`);
    const falta = e.personas?.find((l) => !labels.has(l));
    if (e.imagenDe !== undefined && !escenas.some((x) => x.numero === e.imagenDe && x.imagenDe === undefined))
      throw new Error(`La escena ${e.numero} usa la imagen de la ${e.imagenDe}, que no tiene una propia`);
    if (falta !== undefined) throw new Error(`La escena ${e.numero} usa la persona ${falta}, que no existe`);
  }
}
