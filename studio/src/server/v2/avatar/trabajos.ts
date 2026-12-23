// Lo que hace cada trabajo: crear y puntuar una ronda, y preparar las referencias de la persona elegida.
import type { z } from "zod";
import type { PedidoImagen } from "../../../shared/engine.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx } from "../../contracts.ts";
import { validarImagen } from "../../scenes/medios.ts";
import { pedirJson, type PedidoJson } from "../../script/pedir.ts";
import { SOLO_ADULTOS } from "./adultos.ts";
import { pedidoComprobar, pedidoOpcion, pedidoPuntaje, pedidoVista, POR_RONDA, VISTAS, type Comprobacion, type Puntajes } from "./prompts.ts";
import type { CargaReferencias, CargaRonda, Opcion, ResultadoReferencias, ResultadoRonda } from "./tipos.ts";

/** `error` solo se llena cuando ya no se va a intentar otra vez. */
interface Imagen { externalId?: string; key?: string; error?: string }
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
const DESCARTE = { menor: "parece menor de edad", persona_real: "se parece demasiado a una persona real", inservible: "tiene un defecto grave" };

export function crearTrabajos(ctx: Ctx) {
  /**
   * Crea a la vez las imágenes que faltan. Un fallo pasajero repite el trabajo, que conserva las terminadas;
   * en el último intento queda anotado y se sigue con las demás.
   */
  async function completar(imagenes: Imagen[], pedidoDe: (i: number) => PedidoImagen, motor: string | undefined,
    { job, signal }: ContextoTrabajo, guardar: () => void) {
    const ultimo = job.attempts >= job.maxAttempts;
    const pasajeros: unknown[] = [];
    await Promise.all(imagenes.map(async (im, i) => {
      if (im.key || im.error) return;
      const anotar = (externalId?: string) => { im.externalId = externalId; guardar(); };
      try {
        const { key } = await ctx.engines.run(pedidoDe(i), { motor, signal, resumeId: im.externalId, onStart: anotar });
        try {
          if (!key) throw new Error("El motor terminó sin entregar un archivo");
          await validarImagen(ctx.storage, key, "9:16", signal);
        } catch (e) {
          // La entrega no sirve: el siguiente intento debe pedir otra.
          if (!signal.aborted) anotar();
          throw e;
        }
        im.key = key;
      } catch (e) {
        if (signal.aborted) return;
        if (ultimo || e instanceof ErrorDefinitivo) im.error = mensaje(e);
        else pasajeros.push(e);
      }
      guardar();
    }));
    signal.throwIfAborted();
    if (pasajeros.length) throw pasajeros[0];
  }

  /** El motor elegido para las imágenes puede no saber leerlas: entonces mira el de por defecto. */
  function mirar<S extends z.ZodType>(motor: string | undefined, pedido: PedidoJson<S>) {
    const lee = ctx.engines.list().some((m) => m.id === motor && m.kinds.includes("text"));
    return pedirJson(ctx, { ...pedido, motor: lee ? motor : undefined });
  }

  async function ronda(c: CargaRonda, t: ContextoTrabajo): Promise<ResultadoRonda> {
    const { signal, progress, save } = t;
    const estado = (t.job.state as EstadoRonda | null) ?? { imagenes: vacias(POR_RONDA) };
    const { imagenes } = estado;
    const guardar = () => {
      save(estado);
      progress(0.05 + (0.7 * imagenes.filter((i) => i.key || i.error).length) / POR_RONDA, "Creando opciones");
    };
    progress(0.05, "Creando opciones");
    await completar(imagenes, (i) => pedidoOpcion(c, i), c.pedido.motor, t, guardar);

    const creadas = imagenes.flatMap(({ key }, i) => (key ? [{ numero: c.primera + i, key }] : []));
    if (!creadas.length) throw new ErrorDefinitivo(`No se pudo crear ninguna opción: ${imagenes[0]!.error}`);
    const avisos = imagenes.flatMap(({ error }, i) => (error ? [`La opción ${c.primera + i} no se pudo crear: ${error}`] : []));

    progress(0.8, "Comparando opciones");
    let r: Puntajes | undefined;
    try {
      r = await mirar(c.pedido.motor, {
        ...pedidoPuntaje(c, creadas), signal, resumeId: estado.puntajeId,
        onStart: (id) => { estado.puntajeId = id; save(estado); },
      });
    } catch (e) {
      if (signal.aborted) throw e;
      if (t.job.attempts < t.job.maxAttempts && !(e instanceof ErrorDefinitivo)) throw e;
      avisos.push(`No se pudieron puntuar las opciones: ${mensaje(e)}`);
    }

    const opciones: Opcion[] = [];
    for (const { numero, key } of creadas) {
      const p = r?.opciones.find((o) => o.opcion === numero);
      if (p && p.descarte !== "ninguno") { avisos.push(`La opción ${numero} se descartó porque ${DESCARTE[p.descarte]}`); continue; }
      if (r && !p) avisos.push(`La opción ${numero} quedó sin puntaje`);
      opciones.push({
        numero, key, puntaje: p?.puntaje ?? null, motivo: p?.motivo ?? "Sin puntaje: revísala antes de elegir",
        descripcion: p?.descripcion ?? c.pedido.descripcion, recomendada: false,
      });
    }
    if (!opciones.length)
      throw new ErrorDefinitivo(r!.opciones.some((o) => o.descarte === "menor") ? `Las imágenes parecen de una persona menor de edad. ${SOLO_ADULTOS}` : `Ninguna opción sirvió. ${avisos.join(". ")}`);
    // Gana el puntaje más alto; la elección de la IA solo desempata.
    const orden = (o: Opcion) => (o.puntaje ?? -1) + (o.numero === r?.recomendada ? 0.001 : 0);
    opciones.reduce((a, b) => (orden(b) > orden(a) ? b : a)).recomendada = true;
    return { opciones, avisos };
  }

  async function referencias(c: CargaReferencias, t: ContextoTrabajo): Promise<ResultadoReferencias> {
    const { signal, progress, save } = t;
    const estado = (t.job.state as EstadoReferencias | null) ?? { imagenes: vacias(VISTAS.length), correcciones: [], corregido: false };
    const { imagenes } = estado;
    const guardar = () => save(estado);
    const avisos: string[] = [];
    let r: Comprobacion | undefined;

    for (;;) {
      progress(estado.corregido ? 0.6 : 0.1, estado.corregido ? "Corrigiendo referencias" : "Creando referencias");
      await completar(imagenes, (i) => pedidoVista(c, i, estado.correcciones[i] ?? undefined), c.pedido.motor, t, guardar);
      const creadas = VISTAS.flatMap(({ id }, i) => (imagenes[i]!.key ? [{ id, key: imagenes[i]!.key }] : []));
      if (!creadas.length) throw new ErrorDefinitivo(`No se pudieron crear las referencias: ${imagenes[0]!.error}`);

      progress(estado.corregido ? 0.85 : 0.5, "Comprobando que es la misma persona");
      try {
        r = await mirar(c.pedido.motor, {
          ...pedidoComprobar(c, creadas), signal, resumeId: estado.comprobacionId,
          onStart: (id) => { estado.comprobacionId = id; guardar(); },
        });
      } catch (e) {
        if (signal.aborted) throw e;
        if (t.job.attempts < t.job.maxAttempts && !(e instanceof ErrorDefinitivo)) throw e;
        // Lo que dijo la primera comprobación ya no vale para las vistas rehechas.
        r = undefined;
        avisos.push(`No se pudo comprobar que las referencias son la misma persona: ${mensaje(e)}`);
        break;
      }
      if (!r.adulta) throw new ErrorDefinitivo(`La persona parece menor de edad. ${SOLO_ADULTOS}`);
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
      const mala = r?.vistas.find((v) => v.vista === id && !v.sirve);
      if (!key) avisos.push(`Falta la referencia ${nombre}: ${error}`);
      else if (mala) avisos.push(`Se quitó la referencia ${nombre} porque no coincidía: ${mala.problemas || "no era la misma persona"}`);
      else keys.push(key);
    });
    return { keys, descripcion: r?.descripcion ?? c.opcion.descripcion, avisos };
  }

  return { ronda, referencias };
}
