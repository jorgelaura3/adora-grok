// Lo que hace cada trabajo: crear y puntuar una ronda, y preparar las referencias de la persona elegida.
import type { z } from "zod";
import type { PedidoImagen } from "../../../shared/engine.ts";
import { ErrorDefinitivo, sigueEnMarcha, type ContextoTrabajo, type Ctx } from "../../contracts.ts";
import { ArchivoInvalido, validarImagen } from "../../scenes/medios.ts";
import { pedirJson, type PedidoJson } from "../../script/pedir.ts";
import { SOLO_ADULTOS } from "./adultos.ts";
import { pedidoComprobar, pedidoOpcion, pedidoPuntaje, pedidoVista, POR_RONDA, VISTAS, type Comprobacion } from "./prompts.ts";
import type { CargaReferencias, CargaRonda, Opcion, ResultadoReferencias, ResultadoRonda } from "./tipos.ts";

/** `error` solo se llena cuando ya no se va a intentar otra vez. */
interface Imagen {
  externalId?: string;
  /** Ya entregada, pero falta comprobar el archivo. */
  porValidar?: string;
  key?: string; error?: string;
}
interface EstadoRonda { imagenes: Imagen[]; puntajeId?: string }
interface EstadoReferencias {
  imagenes: Imagen[];
  /** Qué corregir en cada vista rehecha, por posición. */
  correcciones: (string | null)[];
  corregido: boolean;
  comprobacionId?: string;
}

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));
const vacias = (n: number): Imagen[] => Array.from({ length: n }, () => ({}));
const SIN_REVISION = "No se pudieron revisar las imágenes, y sin revisión no se pueden usar. Están guardadas: reintenta para repetir solo la revisión";
const DESCARTE = { menor: "parece menor de edad", persona_real: "se parece demasiado a una persona real", otra_persona: "no es la misma persona de las fotos", inservible: "tiene un defecto grave" };

export function crearTrabajos(ctx: Ctx) {
  const q = {
    conservar: ctx.db.prepare("INSERT OR REPLACE INTO avatar_imagenes (trabajo_id, estado) VALUES (?, ?)"),
    conservado: ctx.db.prepare("SELECT estado FROM avatar_imagenes WHERE trabajo_id = ?"),
  };
  /** La cola borra el estado de un trabajo fallido; con esta copia, reintentarlo no repite las imágenes. */
  const conservar = (t: ContextoTrabajo, estado: unknown) => q.conservar.run(t.job.id, JSON.stringify(estado));
  function recuperar<T>({ job }: ContextoTrabajo): T | null {
    if (job.state) return job.state as T;
    const f = q.conservado.get(job.id);
    return f ? (JSON.parse(f.estado as string) as T) : null;
  }

  /**
   * Crea a la vez las imágenes que faltan. Un fallo pasajero repite el trabajo, que conserva las terminadas;
   * en el último intento queda anotado y se sigue con las demás. Si lo que falla es leer un archivo ya entregado
   * (red, almacén), el trabajo falla sin perder ninguna imagen.
   */
  async function completar(estado: { imagenes: Imagen[] }, pedidoDe: (i: number) => PedidoImagen, motor: string | undefined,
    t: ContextoTrabajo, guardar: () => void) {
    const { job, signal } = t;
    const { imagenes } = estado;
    const ultimo = job.attempts >= job.maxAttempts;
    const pasajeros: unknown[] = [];
    const enMarcha: { im: Imagen; e: unknown }[] = [];
    let sinLeer: unknown;
    await Promise.all(imagenes.map(async (im, i) => {
      if (im.key || im.error) return;
      const anotar = (externalId?: string) => { im.externalId = externalId; guardar(); };
      try {
        if (!im.porValidar) {
          const { key } = await ctx.engines.run(pedidoDe(i), { motor, signal, resumeId: im.externalId, onStart: anotar });
          if (!key) { anotar(); throw new Error("El motor terminó sin entregar un archivo"); }
          im.porValidar = key;
          guardar();
        }
        await validarImagen(ctx.storage, im.porValidar, "9:16", signal);
        im.key = im.porValidar;
        im.porValidar = undefined;
      } catch (e) {
        if (signal.aborted) return;
        if (im.porValidar) {
          if (!(e instanceof ArchivoInvalido)) { sinLeer = e; return; }
          im.porValidar = undefined;
          anotar();
        }
        if (sigueEnMarcha(e) && (ultimo || e instanceof ErrorDefinitivo)) enMarcha.push({ im, e });
        if (ultimo || e instanceof ErrorDefinitivo) im.error = mensaje(e);
        else pasajeros.push(e);
      }
      guardar();
    }));
    signal.throwIfAborted();
    if (sinLeer) { conservar(t, estado); throw sinLeer; }
    if (pasajeros.length) throw pasajeros[0];
    // Sin ninguna terminada el trabajo falla: lo que sigue en marcha se podrá recoger al reintentar.
    if (enMarcha.length && !imagenes.some((im) => im.key)) {
      for (const { im } of enMarcha) im.error = undefined;
      guardar();
      throw enMarcha[0]!.e;
    }
  }

  /** El motor elegido para las imágenes puede no saber leerlas: entonces mira el de por defecto. */
  async function mirar<S extends z.ZodType>(motor: string | undefined, pedido: PedidoJson<S>): Promise<z.output<S>> {
    const lee = ctx.engines.list().some((m) => m.id === motor && m.kinds.includes("text"));
    try {
      return await pedirJson(ctx, { ...pedido, motor: lee ? motor : undefined });
    } catch (e) {
      if (pedido.signal?.aborted) throw e;
      const texto = `${SIN_REVISION}: ${mensaje(e)}`;
      throw e instanceof ErrorDefinitivo ? new ErrorDefinitivo(texto) : new Error(texto);
    }
  }

  async function ronda(c: CargaRonda, t: ContextoTrabajo): Promise<ResultadoRonda> {
    const { signal, progress, save } = t;
    const estado = recuperar<EstadoRonda>(t) ?? { imagenes: vacias(POR_RONDA) };
    const { imagenes } = estado;
    const guardar = () => {
      save(estado);
      progress(0.05 + (0.7 * imagenes.filter((i) => i.key || i.error).length) / POR_RONDA, "Creando opciones");
    };
    progress(0.05, "Creando opciones");
    await completar(estado, (i) => pedidoOpcion(c, i), c.pedido.motor, t, guardar);

    const creadas = imagenes.flatMap(({ key }, i) => (key ? [{ numero: c.primera + i, key }] : []));
    if (!creadas.length) throw new ErrorDefinitivo(`No se pudo crear ninguna opción: ${imagenes[0]!.error}`);
    const avisos = imagenes.flatMap(({ error }, i) => (error ? [`La opción ${c.primera + i} no se pudo crear: ${error}`] : []));

    conservar(t, { imagenes });

    progress(0.8, "Comparando opciones");
    const r = await mirar(c.pedido.motor, {
      ...pedidoPuntaje(c, creadas), signal, resumeId: estado.puntajeId,
      onStart: (id) => { estado.puntajeId = id; save(estado); },
    });

    const opciones: Opcion[] = [];
    const descartadas: ResultadoRonda["descartadas"] = [];
    for (const { numero, key } of creadas) {
      const [p, repetida] = r.opciones.filter((o) => o.opcion === numero);
      if (!p || repetida) descartadas.push({ numero, motivo: "no se pudo revisar" });
      else if (p.descarte !== "ninguno") descartadas.push({ numero, motivo: DESCARTE[p.descarte] });
      else opciones.push({ numero, key, puntaje: p.puntaje, motivo: p.motivo, descripcion: p.descripcion, recomendada: false });
    }
    if (!creadas.some(({ numero }) => r.opciones.some((o) => o.opcion === numero))) throw new ErrorDefinitivo(SIN_REVISION);
    avisos.push(...descartadas.map((d) => `La opción ${d.numero} se descartó porque ${d.motivo}`));
    if (!opciones.length) {
      const menor = descartadas.some((d) => d.motivo === DESCARTE.menor);
      return { opciones, descartadas, avisos, error: `Ninguna opción pasó la revisión. ${menor ? SOLO_ADULTOS : "Pide otras"}` };
    }
    // Gana el puntaje más alto; la elección de la IA solo desempata.
    const orden = (o: Opcion) => o.puntaje + (o.numero === r.recomendada ? 0.001 : 0);
    opciones.reduce((a, b) => (orden(b) > orden(a) ? b : a)).recomendada = true;
    return { opciones, descartadas, avisos };
  }

  async function referencias(c: CargaReferencias, t: ContextoTrabajo): Promise<ResultadoReferencias> {
    const { signal, progress, save } = t;
    const estado = recuperar<EstadoReferencias>(t) ?? { imagenes: vacias(VISTAS.length), correcciones: [], corregido: false };
    const { imagenes } = estado;
    const guardar = () => save(estado);
    const avisos: string[] = [];
    let r: Comprobacion;

    for (;;) {
      progress(estado.corregido ? 0.6 : 0.1, estado.corregido ? "Corrigiendo referencias" : "Creando referencias");
      await completar(estado, (i) => pedidoVista(c, i, estado.correcciones[i] ?? undefined), c.pedido.motor, t, guardar);
      const creadas = VISTAS.flatMap(({ id }, i) => (imagenes[i]!.key ? [{ id, key: imagenes[i]!.key }] : []));
      if (!creadas.length) throw new ErrorDefinitivo(`No se pudieron crear las referencias: ${imagenes[0]!.error}`);

      progress(estado.corregido ? 0.85 : 0.5, "Comprobando que es la misma persona");
      conservar(t, { ...estado, comprobacionId: undefined });
      r = await mirar(c.pedido.motor, {
        ...pedidoComprobar(c, creadas), signal, resumeId: estado.comprobacionId,
        onStart: (id) => { estado.comprobacionId = id; guardar(); },
      });
      if (!r.adulta) return { keys: [], descripcion: r.descripcion, avisos, error: `La persona parece menor de edad. ${SOLO_ADULTOS}` };
      if (!creadas.some(({ id }) => r.vistas.some((v) => v.vista === id))) throw new ErrorDefinitivo(SIN_REVISION);
      const malas = r.vistas.filter((v) => !v.sirve);
      if (!malas.length || estado.corregido) break;
      // Una sola corrección, y solo de las que fallaron: cada imagen es un pedido más.
      for (const { vista, problemas } of malas) {
        const i = VISTAS.findIndex((v) => v.id === vista);
        if (!imagenes[i]!.key) continue;
        imagenes[i] = {};
        estado.correcciones[i] = problemas || "No era la misma persona";
      }
      estado.corregido = true;
      estado.comprobacionId = undefined;
      guardar();
    }

    const keys = [c.opcion.key];
    VISTAS.forEach(({ id, nombre }, i) => {
      const { key, error } = imagenes[i]!;
      const [v, repetida] = r.vistas.filter((x) => x.vista === id);
      if (!key) avisos.push(`Falta la referencia ${nombre}: ${error}`);
      else if (!v || repetida) avisos.push(`Se quitó la referencia ${nombre} porque no se pudo revisar`);
      else if (!v.sirve) avisos.push(`Se quitó la referencia ${nombre} porque no coincidía: ${v.problemas || "no era la misma persona"}`);
      else keys.push(key);
    });
    return { keys, descripcion: r.descripcion, avisos };
  }

  return { ronda, referencias };
}
