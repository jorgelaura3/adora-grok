// Trabajo que pide la canción, comprueba que sirva y la reparte entre las escenas.
import type { AudioVoz } from "../audio/module.ts";
import { analizar, type Onda } from "../audio/sonido.ts";
import { pesoTexto } from "../audio/texto.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx } from "../contracts.ts";
import { ArchivoNoEncontrado } from "../storage/claves.ts";
import type { Disponibilidad } from "./disponibilidad.ts";
import { revisaPiezas } from "../review/clip.ts";
import { escucharLetra } from "./escuchar.ts";
import { estimarCanto } from "./estimar.ts";
import { comparar, type Cantada } from "./letra.ts";
import { clasificar } from "./motivo.ts";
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
/** Música que se conserva tras el último verso; lo demás de una canción larga sobra. */
const SALIDA_MAX = 5;
/** Lo que dice FFmpeg cuando el problema es el archivo. Cualquier otro fallo puede ser pasajero y no justifica pedir otra canción. */
const ILEGIBLE = /invalid data found|matches no streams|does not contain any stream|output file does not contain|header missing|could not find codec|invalid argument/i;
const NO_ADMITE = /(?:^|:\s*)unsupported:\s*(.*)/is;

/** Si la letra ya se cantó entera, las vueltas que alargan demasiado la canción se quitan. */
function sinVueltasFinales(palabras: Cantada[], dichas: { start: number }[], fin: number, voz: number) {
  const ultima = palabras.findLastIndex((p) => !p.repetida), acaba = palabras[ultima]!.end;
  const sigue = Math.min(fin, ...dichas.map((w) => w.start).filter((t) => t >= acaba - 0.01));
  return ultima < palabras.length - 1
    ? { palabras: palabras.slice(0, ultima + 1), fin: Math.min(sigue, acaba + SALIDA_MAX), voz: acaba } : { palabras, fin, voz };
}

export const generarCancion = (ctx: Ctx, disponibilidad: Disponibilidad) => async (p: PedidoCancion, { job, save, signal, progress }: ContextoTrabajo): Promise<ResultadoCancion> => {
  const previo = job.state as { id?: string; motor?: string; fallo?: string } | null;
  const { secciones } = p;
  const pedido = pedidoMusica(ctx, p, previo?.fallo);
  // Otro video pudo descubrir mientras tanto que este motor no canta.
  const motor = previo?.id && previo.motor ? previo.motor : disponibilidad.comprobar(p.motor, pedido.seconds);
  progress(0.1, "Creando la canción");
  const r = await ctx.engines.run(pedido, { motor, signal, resumeId: previo?.id, onStart: (id) => save({ id, motor, fallo: previo?.fallo }) }).catch((e: unknown) => {
    const no = e instanceof ErrorDefinitivo && NO_ADMITE.exec(e.message);
    if (!no) throw e;
    const fallo = no[1]!.trim(), clase = clasificar(fallo);
    if (clase === "requisito") {
      save({ fallo });
      throw new Error(`El motor no pudo cumplir el pedido: ${fallo}`);
    }
    if (clase === "dudoso") throw new ErrorDefinitivo(`El motor no hizo esta canción: ${fallo}`);
    disponibilidad.anotar(motor);
    throw new ErrorDefinitivo(`${disponibilidad.explicar(motor)}${fallo ? ` Su respuesta: ${fallo}` : ""}`);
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
  catch (e) {
    signal.throwIfAborted();
    throw ILEGIBLE.test((e as Error).message) ? await rechazar("el archivo no se puede leer") : e;
  }
  if (!onda.habla) throw await rechazar("no se oye nada");

  const letra = r.words?.length ? comparar(secciones, r.words, onda) : null;
  if (letra?.defecto) throw await rechazar(`no canta la letra pedida, ${letra.defecto}`);
  // Es una transcripción, no una medida: sirve para probar con otra canción, que cuesta muy poco, pero no para quedarse sin video.
  const oida = letra?.palabras || !revisaPiezas(ctx, p.motor) ? undefined : await escucharLetra(ctx, r.key, secciones, onda, { motor: p.motor, signal });
  if (oida?.defecto && job.attempts < job.maxAttempts) throw await rechazar(`no canta la letra pedida, ${oida.defecto}`);

  const escenas = secciones.length - 1;
  const minimo = Math.max(escenas * ESCENA.min + TARJETA.min, secciones.reduce((s, x) => s + pesoTexto(x.texto), 0) / RITMO_IMPOSIBLE);
  const maximo = escenas * ESCENA.max + TARJETA.max;
  // El silencio del final no es canción.
  let fin = Math.min(onda.duracion, onda.habla.fin + 0.5), palabras = letra?.palabras ?? null;
  // Hasta dónde se canta, contando los adornos que no son letra.
  let voz = Math.max(0, ...(palabras ?? []).map((w) => w.end), ...(palabras ? r.words!.map((w) => w.end) : []));
  if (palabras) {
    fin = Math.min(fin, voz + SALIDA_MAX);
    if (fin > maximo) ({ palabras, fin, voz } = sinVueltasFinales(palabras, r.words!, fin, voz));
  }
  const suena = fin - onda.habla.inicio;
  if (suena < minimo || fin > maximo)
    throw await rechazar(`dura ${Math.round(suena)} s y se pidieron unos ${pedido.seconds} s`);

  const avisos: string[] = [];
  // Unas palabras sin tiempos creíbles pueden ser la letra copiada, no lo que se oye.
  if (oida?.defecto) avisos.push(`Canción: al escucharla, ${oida.defecto}. Escúchala antes de publicar el video.`);
  else if (!letra?.palabras && !oida) avisos.push("Canción: no se pudo comprobar que cante la letra. Escúchala antes de publicar el video.");
  else if (letra && letra.similitud < 0.95) avisos.push(`Canción: se reconoce un ${Math.round(letra.similitud * 100)} % de la letra. Escúchala antes de publicar el video.`);
  if (!letra?.palabras) avisos.push("Canción: los tiempos de los subtítulos son aproximados. Revisa que vayan con la voz.");

  const { tramos, total } = repartir(palabras ?? await estimarCanto(ruta, secciones, onda, signal), secciones.length, fin);
  if (Math.abs(total - pedido.seconds) > pedido.seconds * 0.4) avisos.push(`Canción: dura ${Math.round(total)} s y se pidieron unos ${pedido.seconds} s; las escenas se ajustaron.`);
  return {
    key: r.key, seconds: fin,
    // Sin tiempos seguros la voz puede llegar hasta el final: se apaga en un instante.
    fundido: palabras ? Math.min(1.5, Math.max(0.2, fin - voz)) : 0.3, avisos,
    partes: secciones.map(({ id }, i) => ({ id, key: r.key!, ...tramos[i]! })),
  };
};
