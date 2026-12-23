// Trabajo que pide la canción, comprueba que sirva y la reparte entre las escenas.
import type { AudioVoz } from "../audio/module.ts";
import { analizar, type Onda } from "../audio/sonido.ts";
import { pesoTexto } from "../audio/texto.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx } from "../contracts.ts";
import { ArchivoNoEncontrado } from "../storage/claves.ts";
import type { Disponibilidad } from "./disponibilidad.ts";
import { estimarCanto } from "./estimar.ts";
import { comparar } from "./letra.ts";
import { pedidoMusica, type PedidoCancion } from "./pedido.ts";
import { ESCENA, repartir, TARJETA } from "./tramos.ts";

export interface ResultadoCancion {
  /** La canción completa. */
  key: string;
  /** Hasta dónde se oye. */
  seconds: number;
  /** Segundos finales en que se apaga, sin tocar el último verso. */
  fundido: number;
  /** Un tramo por sección, en orden y sin huecos. `key` es siempre la canción completa. */
  partes: (AudioVoz & { id: string })[];
  avisos: string[];
}

/** Sílabas aproximadas por segundo que nadie canta. */
const RITMO_IMPOSIBLE = 14;
const NO_ADMITE = /(?:^|:\s*)unsupported:\s*(.*)/is;

export const generarCancion = (ctx: Ctx, disponibilidad: Disponibilidad) => async (p: PedidoCancion, { job, save, signal, progress }: ContextoTrabajo): Promise<ResultadoCancion> => {
  const previo = job.state as { id: string; motor: string } | null;
  const { secciones } = p;
  const pedido = pedidoMusica(ctx, p);
  // Otro video pudo descubrir mientras tanto que este motor no canta.
  const motor = previo?.id ? previo.motor : disponibilidad.comprobar(p.motor);
  progress(0.1, "Creando la canción");
  const r = await ctx.engines.run(pedido, { motor, signal, resumeId: previo?.id, onStart: (id) => save({ id, motor }) }).catch((e: unknown) => {
    const no = e instanceof ErrorDefinitivo && NO_ADMITE.exec(e.message);
    if (!no) throw e;
    disponibilidad.anotar(motor);
    throw new ErrorDefinitivo(`${disponibilidad.explicar(motor)}${no[1] ? ` Su respuesta: ${no[1]}` : ""}`);
  });
  disponibilidad.olvidar(motor);
  progress(0.8, "Revisando la canción");

  const rechazar = async (motivo: string) => {
    save(null);
    if (r.key) await ctx.storage.delete(r.key).catch((e) => console.warn(`No se pudo borrar ${r.key}: ${(e as Error).message}`));
    return new Error(`La canción recibida no sirve: ${motivo}.`);
  };
  if (!r.key) throw await rechazar("no trae archivo");
  let ruta: string, onda: Onda;
  try { ruta = await ctx.storage.local(r.key); }
  catch (e) { throw e instanceof ArchivoNoEncontrado ? await rechazar("el archivo no está guardado") : e; }
  try { onda = await analizar(ruta, signal); }
  catch (e) { signal.throwIfAborted(); throw await rechazar((e as Error).message); }
  if (!onda.habla) throw await rechazar("no se oye nada");

  // El silencio del final no es canción.
  const fin = Math.min(onda.duracion, onda.habla.fin + 0.5), suena = fin - onda.habla.inicio;
  const escenas = secciones.length - 1;
  const minimo = Math.max(escenas * ESCENA.min + TARJETA.min, secciones.reduce((s, x) => s + pesoTexto(x.texto), 0) / RITMO_IMPOSIBLE);
  const maximo = escenas * ESCENA.max + TARJETA.max;
  if (suena < minimo || fin > maximo)
    throw await rechazar(`dura ${Math.round(suena)} s y se pidieron unos ${pedido.seconds} s`);

  const avisos: string[] = [];
  const letra = r.words?.length ? comparar(secciones, r.words, onda) : null;
  if (letra?.defecto) throw await rechazar(`no canta la letra pedida, ${letra.defecto}`);
  if (!letra) avisos.push("Canción: no se pudo comprobar si alguien canta ni si dice la letra. Escúchala antes de publicar el video.");
  else if (letra.similitud < 0.95) avisos.push(`Canción: se reconoce un ${Math.round(letra.similitud * 100)} % de la letra. Escúchala antes de publicar el video.`);
  if (!letra?.palabras) avisos.push("Canción: los tiempos de los subtítulos son aproximados. Revisa que vayan con la voz.");

  const palabras = letra?.palabras ?? await estimarCanto(ruta, secciones, onda, signal);
  const { tramos, total, finVoz } = repartir(palabras, secciones.length, fin);
  if (Math.abs(total - pedido.seconds) > pedido.seconds * 0.4) avisos.push(`Canción: dura ${Math.round(total)} s y se pidieron unos ${pedido.seconds} s; las escenas se ajustaron.`);
  return {
    key: r.key, seconds: fin, fundido: Math.min(1.5, Math.max(0.2, fin - finVoz)), avisos,
    partes: secciones.map(({ id }, i) => ({ id, key: r.key!, ...tramos[i]! })),
  };
};
