// Lo que hace cada trabajo: generar la imagen clave (con revisión) y animarla.
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx } from "../contracts.ts";
import type { PedidoMotor, ResultadoMotor } from "../../shared/engine.ts";
import { CALIDAD_NORMAL } from "../../shared/schemas.ts";
import { NOMBRE_CALIDAD } from "../engines/registry.ts";
import { revisaClips } from "../review/clip.ts";
import { conCalidadPosible } from "./calidad.ts";
import { ArchivoInvalido, validarClip, validarHabla, validarImagen } from "./medios.ts";
import { muestraProducto, pedidoClip, pedidoImagen } from "./pedidos.ts";
import type { CargaClip, CargaImagen, EstadoClip, EstadoImagen, IntentoImagen, ResultadoClipEscena, ResultadoImagenEscena } from "./tipos.ts";

const MAX_CORRECCIONES = 2;

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function crearTrabajos(ctx: Ctx) {
  function resultado<T>(id: string, que: string): T {
    const r = ctx.queue.get(id)?.result;
    if (!r) throw new ErrorDefinitivo(`Falta el resultado de ${que}`);
    return r as T;
  }
  const fotosDe = (c: CargaImagen | CargaClip) =>
    !muestraProducto(c) ? [] : c.producto.fotos.length || !c.referenciaJobId ? c.producto.fotos
      : [resultado<ResultadoImagenEscena>(c.referenciaJobId, "la imagen de referencia").key];

  const conCara = (c: CargaImagen) => c.personas.map((p) => (p.keys.length || !p.imagenJobId ? p
    : { ...p, keys: [resultado<ResultadoImagenEscena>(p.imagenJobId, `la imagen de ${p.label}`).key] }));

  /** `guardar(undefined)` olvida el pedido externo: si su entrega no sirve, el reintento debe pedir otra. */
  async function generar<T>(pedido: PedidoMotor, motor: string | undefined, signal: AbortSignal, resumeId: string | undefined,
    guardar: (externalId?: string) => void, validar: (key: string, r: ResultadoMotor) => Promise<T>) {
    const r = await ctx.engines.run(pedido, { motor, signal, resumeId, onStart: guardar });
    const { key } = r;
    try {
      if (!key) throw new ArchivoInvalido("El motor terminó sin entregar un archivo");
      return { key, valor: await validar(key, r) };
    } catch (e) {
      // Solo si el archivo es malo; si falló el almacén, el reintento retoma lo ya generado.
      if (e instanceof ArchivoInvalido) guardar(undefined);
      throw e;
    }
  }

  async function imagen(carga: CargaImagen, { job, signal, progress, save }: ContextoTrabajo): Promise<ResultadoImagenEscena> {
    let estado = (job.state as EstadoImagen | null) ?? { intentos: [] };
    const guardar = (e: EstadoImagen) => { estado = e; save(e); };
    const c = { ...carga, personas: conCara(carga) };
    const fotos = fotosDe(c);
    const avisos: string[] = [];
    const maximo = 1 + (ctx.services.maxCorreccionesImagen ?? MAX_CORRECCIONES);
    const avance = (parte: number) => 0.1 + (0.9 * (estado.intentos.length + parte)) / maximo;

    while (!estado.intentos.at(-1)?.aprobada && estado.intentos.length < maximo) {
      const { intentos } = estado;
      if (!estado.porRevisar) {
        progress(avance(0), intentos.length ? "Corrigiendo imagen" : "Creando imagen");
        try {
          const pedido = pedidoImagen(c, fotos, [...new Set([...(c.correcciones ?? []), ...intentos.map((i) => i.motivo)].filter(Boolean))]);
          const { key } = await generar(pedido, c.motor, signal, estado.externalId,
            (externalId) => guardar({ externalId, intentos }), (k) => validarImagen(ctx.storage, k, c.aspecto, signal));
          guardar({ porRevisar: key, intentos });
        } catch (e) {
          // Con una imagen utilizable ya hecha, no vale la pena perderla por una corrección fallida.
          if (signal.aborted || !intentos.length) throw e;
          avisos.push(`Escena ${c.escena.numero}: no se pudo corregir la imagen (${mensaje(e)})`);
          break;
        }
      }
      const key = estado.porRevisar!;
      const revisor = ctx.services.revisorImagen;
      if (!revisor) return { key, avisos };
      progress(avance(0.7), "Revisando imagen");
      try {
        const revisar = () => revisor({
          key, escena: c.escena, estiloVisual: c.estiloVisual, producto: { ...c.producto, fotos }, personas: c.personas,
          motor: c.motor, signal, resumeId: estado.revisionId,
          onStart: (revisionId) => guardar({ porRevisar: key, revisionId, intentos }),
        });
        // Un fallo pasajero se intenta una vez más; retoma el pedido anterior si aún sirve.
        const r = await revisar().catch((e) => {
          if (signal.aborted || e instanceof ErrorDefinitivo) throw e;
          return revisar();
        });
        signal.throwIfAborted();
        guardar({ intentos: [...intentos, { key, aprobada: r.aprobada, puntaje: r.puntaje, motivo: r.motivo, ...(r.zonas?.length && { zonas: r.zonas }) }] });
      } catch (e) {
        if (signal.aborted) throw e;
        avisos.push(`Escena ${c.escena.numero}: no se pudo revisar la imagen${intentos.length ? " corregida y se usa sin revisar" : ""} (${mensaje(e)})`);
        guardar({ intentos: [...intentos, { key, aprobada: false, puntaje: null, motivo: "" }] });
        break;
      }
    }

    const entregar = ({ key, zonas }: IntentoImagen) => ({ key, avisos, ...(zonas && { zonas }) });
    const ultimo = estado.intentos.at(-1)!;
    // Sin revisar, la corrección sigue siendo mejor apuesta que una imagen ya rechazada.
    if (ultimo.aprobada || ultimo.puntaje === null) return entregar(ultimo);
    // A igual puntaje gana la más reciente, que ya lleva las correcciones.
    const mejor = estado.intentos.reduce((a, b) => (b.puntaje! >= a.puntaje! ? b : a));
    avisos.push(`Escena ${c.escena.numero}: la imagen no pasó la revisión: ${mejor.motivo}`);
    return entregar(mejor);
  }

  async function clip(c: CargaClip, { job, signal, progress, save }: ContextoTrabajo): Promise<ResultadoClipEscena> {
    const reemplazado = ctx.services.escenas.vigentes(job.groupId, c.prefijo).some((e) => e.numero === c.escena.numero && e.clip.id !== job.id);
    if (reemplazado) throw new ErrorDefinitivo(`Este clip de la escena ${c.escena.numero} ya fue reemplazado por otro`);
    const { key: keyImagen, zonas } = resultado<ResultadoImagenEscena>(c.imagenJobId, "la imagen de la escena");
    const { vozJobId } = c.escena;
    const segundos = vozJobId ? resultado<{ seconds?: number }>(vozJobId, "la voz").seconds : c.escena.segundos;
    if (!segundos || !(segundos > 0)) throw new ErrorDefinitivo(`La escena ${c.escena.numero} no tiene una duración válida`);
    const { externalId: previo, rechazos = [] } = (job.state as EstadoClip | null) ?? {};
    const pedido = conCalidadPosible(ctx, c.motor, pedidoClip(c, keyImagen, fotosDe(c), segundos, [...(c.correcciones ?? []), ...rechazos]));
    const { calidad = CALIDAD_NORMAL } = pedido, pedida = c.calidad ?? CALIDAD_NORMAL;
    const avisoCalidad = calidad === pedida ? [] : [`Escena ${c.escena.numero}: este clip salió en ${NOMBRE_CALIDAD[calidad]} y no en ${NOMBRE_CALIDAD[pedida]}, porque ${pedido.audio ? "los clips con personas que hablan" : "los clips sin voz"} no se hacen en esa calidad`];
    // Un clip hablado se recorta a su voz, que ya se comprobó.
    const avisosDe = (seconds: number) => (!pedido.speech && seconds < segundos - 0.5
      ? [`Escena ${c.escena.numero}: el clip dura ${seconds.toFixed(1)} s y hacían falta ${segundos.toFixed(1)} s; el final quedará congelado`] : []);
    const anterior = c.anteriorJobId ? ctx.queue.get(c.anteriorJobId)?.result as ResultadoClipEscena | null | undefined : undefined;
    if (anterior && Math.abs(anterior.seconds - pedido.seconds) < 0.5) return { ...anterior, avisos: [...avisosDe(anterior.seconds), ...avisoCalidad] };
    progress(0.1, "Animando escena");
    const guardar = (e: EstadoClip) => save({ rechazos, ...e });
    const { key, valor: seconds } = await generar(pedido, c.motor, signal, previo, (externalId) => guardar({ externalId }), async (k, r) => {
      progress(0.9, "Comprobando clip");
      const dura = await validarClip(ctx.storage, k, c.aspecto, pedido.audio, pedido.seconds, signal);
      if (pedido.speech) await validarHabla(ctx.storage, k, pedido.speech.text, segundos, r.words, signal);
      return dura;
    }).catch((e) => {
      // El siguiente intento le cuenta al motor qué salió mal.
      if (e instanceof ArchivoInvalido) guardar({ rechazos: [...new Set([...rechazos, e.message])] });
      throw e;
    });
    let defectos: string[] = [];
    if (revisaClips(ctx, c.motor)) {
      progress(0.95, "Revisando clip");
      // El clip ya está hecho y pagado: si la revisión no sale, se entrega igual.
      defectos = await ctx.services.revisorClip!({ key, imagen: keyImagen, seconds, escena: c.escena, producto: c.producto, motor: c.motor, signal }).catch((e) => {
        signal.throwIfAborted();
        console.warn(`No se pudo revisar el clip de la escena ${c.escena.numero}: ${mensaje(e)}`);
        return [];
      });
    }
    return {
      key, seconds, keyImagen, ...(zonas && { zonas }), ...(defectos.length && { defectos }),
      avisos: [...avisosDe(seconds), ...avisoCalidad, ...(defectos.length ? [`Escena ${c.escena.numero}: mira el clip antes de publicar: ${defectos.join("; ")}. Puedes rehacer solo ese clip.`] : [])],
    };
  }

  return { imagen, clip };
}
