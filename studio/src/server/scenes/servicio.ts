import type { Ctx, Trabajo } from "../contracts.ts";
import type { CargaClip, CargaImagen, Escenas, EscenaVigente, EscenaVisual, EstadoImagen, PedidoEscenas } from "./tipos.ts";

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
    // Una escena puede usar la imagen de otra.
    for (const e of mapa.values()) if (e.clip) e.imagen ??= ctx.queue.get(e.clip.payload.imagenJobId) as EscenaVigente["imagen"];
    return [...mapa.values()].sort((a, b) => a.numero - b.numero);
  }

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
      const { groupId, prefijo, producto, aspecto, motor, dependsOn = [] } = p;
      const comun = (escena: EscenaVisual) => ({
        prefijo, version: 1, escena, producto, aspecto, motor, estiloVisual: p.estiloVisual,
        personas: (p.personas ?? []).filter((x) => escena.personas?.includes(x.label) ?? true),
      });
      const conImagen = p.escenas.filter((e) => e.imagenDe === undefined && !e.imagenJobId);
      const guia = producto.fotos.length || p.sinReferencia ? undefined : escenaDeReferencia(conImagen, producto.nombre);

      return atomico(() => {
        const imagen = (escena: EscenaVisual, referenciaJobId?: string) => encolarTrabajo(TIPO_IMAGEN, groupId, {
          ...comun({ ...escena, queSeVe: escena.fotograma ?? escena.queSeVe }), esReferencia: escena === guia, referenciaJobId,
          dependsOn: referenciaJobId ? [...dependsOn, referenciaJobId] : dependsOn,
        });
        const referencia = guia && imagen(guia);
        const propias = new Map(conImagen.map((e) => [e.numero, e === guia ? referencia! : imagen(e, referencia)]));
        const imagenes = p.escenas.map((e) => e.imagenJobId ?? propias.get(e.imagenDe ?? e.numero)!);
        const clips = p.escenas.map((escena, i) => encolarTrabajo(TIPO_CLIP, groupId, {
          ...comun(escena), imagenJobId: imagenes[i]!, referenciaJobId: referencia,
          dependsOn: [imagenes[i]!, ...(escena.vozJobId ? [escena.vozJobId] : [])],
        }));
        return { imagenes, clips };
      });
    },
    repetir({ groupId, numero, que, prefijo }) {
      const [actual, otra] = vigentes(groupId, prefijo).filter((e) => e.numero === numero);
      if (!actual) throw new Error(`No existe la escena ${numero}`);
      if (otra) throw new Error(`Hay varios videos con la escena ${numero}: indica el prefijo`);
      const { imagen, clip } = actual;

      return atomico(() => {
        if (imagen.status !== "listo" || (que === "clip" && clip.status !== "listo")) {
          revivir(clip.id);
          return { imagen: imagen.id, clip: clip.id };
        }
        let imagenId = imagen.id;
        if (que === "imagen") {
          const c = imagen.payload;
          // Las demás escenas copiaron el producto de esta: su nueva versión también debe copiarlo.
          const referenciaJobId = c.referenciaJobId ?? (c.esReferencia ? imagen.id : undefined);
          const rechazos = ((imagen.state as EstadoImagen | null)?.intentos ?? []).filter((i) => !i.aprobada && i.motivo).map((i) => i.motivo);
          imagenId = encolarTrabajo(TIPO_IMAGEN, groupId, {
            ...c, prefijo: clip.payload.prefijo, escena: { ...c.escena, numero }, version: c.version + 1, referenciaJobId, correcciones: [...new Set([...(c.correcciones ?? []), ...rechazos])],
          });
        }
        const c = clip.payload;
        const clipId = encolarTrabajo(TIPO_CLIP, groupId, {
          ...c, version: c.version + 1, imagenJobId: imagenId,
          dependsOn: c.dependsOn.map((d) => (d === c.imagenJobId ? imagenId : d)),
        });
        return { imagen: imagenId, clip: clipId };
      });
    },
  };
}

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
