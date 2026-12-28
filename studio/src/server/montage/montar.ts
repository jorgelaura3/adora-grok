import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Palabra } from "../../shared/schemas.ts";
import { ErrorDefinitivo, type Almacen } from "../contracts.ts";
import { mezclar, type PistaVoz } from "./audio.ts";
import { duracionReal, ffmpeg, sondear, type Lienzo } from "./ffmpeg.ts";
import { elegirFranja, type Zona } from "./franja.ts";
import { encuadre } from "./styles/comun.ts";
import { ESTILO_BASE, ESTILOS } from "./styles/index.ts";
import { agrupar, dibujarSubtitulos, repartirTexto, tiemposValidos } from "./subtitulos.ts";
import { dibujarDiseno, dibujarPantalla, type DisenoCierre } from "./diseno.ts";
import { dibujarTarjeta, type TextosTarjeta } from "./tarjeta.ts";

export interface EscenaMontaje {
  clipKey: string;
  /** `clipKey` es una imagen: se mueve despacio y dura lo que su voz o `seconds`. */
  fija?: true;
  /** Manda en la duración de la escena. */
  vozKey?: string;
  /** Tiempos desde el inicio de la voz (o del clip, si no hay voz). */
  words?: Palabra[];
  texto: string;
  /** Duración cuando no hay voz; sin ella, la del clip. */
  seconds?: number;
  /** Conserva el sonido del clip (personas que hablan). */
  usarAudioClip?: boolean;
  /** Mueve los subtítulos de esta escena, como fracción del alto. Sin ella, la franja del estilo. */
  franja?: { desde: number; hasta: number };
  /** Lo que los subtítulos no deberían tapar. No cuenta si hay `franja`. */
  zonas?: Zona[];
}
export interface TarjetaMontaje extends TextosTarjeta {
  fotoKey?: string; fondoKey?: string; vozKey?: string;
  /** Duración cuando no hay voz. */ seconds?: number;
  /** Imagen que ocupa toda la pantalla final, sin textos encima. */
  pantallaKey?: string;
  /** Composición propia, en lugar de la del estilo. */
  diseno?: DisenoCierre;
  /** Los textos que la persona pidió escribir tal cual en su diseño. */
  pedidos?: string[];
}
/** Es el sonido de todo el video: suena desde el inicio hasta `seconds` y se apaga en los últimos `fundido` segundos. */
export interface CancionMontaje { key: string; seconds: number; fundido: number }
/** Solo datos: se puede guardar como JSON y volver a montar con otro estilo. */
export interface EntradaMontaje {
  escenas: EscenaMontaje[];
  tarjeta: TarjetaMontaje;
  musicaKey?: string;
  /** Con ella no hay narrador ni música de fondo: cada escena lleva `seconds`, y sus `words` cuentan desde el inicio de la escena. */
  cancion?: CancionMontaje;
  /** false = sin subtítulos. */
  subtitulos?: boolean;
  /** Clave de ESTILOS. */
  estilo?: string;
  salida?: Lienzo;
}
export interface OpcionesMontaje {
  signal?: AbortSignal;
  /** `valor` va de 0 a 1. */
  onProgress?(valor: number, etapa: string): void;
}
export interface Montaje { montar(entrada: EntradaMontaje, opts?: OpcionesMontaje): Promise<{ key: string; seconds: number }> }

const FPS = 30;
const SEGUNDOS_TARJETA = 4;
const ACELERAR = 1.3, FRENAR = 0.85;
const EN_PARALELO = 3;
const BT709 = "setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709";
const VIDEO = [
  "-an", "-r", String(FPS), "-c:v", "libx264", "-profile:v", "high", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-g", String(FPS * 2),
  "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-video_track_timescale", "30000",
];

/** Ejecuta las tareas de `n` en `n`; si una falla, espera a las que ya empezaron. */
async function enParalelo(tareas: (() => Promise<void>)[], n: number) {
  const cola = [...tareas];
  const errores: unknown[] = [];
  await Promise.all(Array.from({ length: n }, async () => {
    while (cola.length && !errores.length) try { await cola.shift()!(); } catch (e) { errores.push(e); }
  }));
  if (errores.length) throw errores[0];
}

/** Nunca se entrega un video cuya imagen o sonido no llegue al final. */
export async function comprobar(ruta: string, total: number, signal?: AbortSignal) {
  const [video, audio] = await Promise.all([sondear(ruta, "video", signal), duracionReal(ruta, signal)]);
  if (Math.abs(video.duracion - audio) > 0.1 || Math.abs(video.duracion - total) > 0.1)
    throw new Error(`El video final quedó incompleto: imagen ${video.duracion.toFixed(2)} s, sonido ${audio.toFixed(2)} s, esperado ${total.toFixed(2)} s`);
}

export function crearMontaje(storage: () => Almacen): Montaje {
  return {
    async montar(entrada, { signal: externa, onProgress } = {}) {
      const { escenas, tarjeta } = entrada;
      const lienzo = entrada.salida ?? { ancho: 1080, alto: 1920 };
      const estilo = ESTILOS[entrada.estilo ?? ESTILO_BASE];
      if (entrada.cancion && (entrada.musicaKey || tarjeta.vozKey || escenas.some((e) => e.vozKey || e.usarAudioClip)))
        throw new ErrorDefinitivo("Un video cantado solo lleva el sonido de la canción");
      if (!escenas.length) throw new ErrorDefinitivo("El montaje necesita al menos una escena");
      if (!estilo) throw new ErrorDefinitivo(`Estilo desconocido: ${entrada.estilo}`);
      if (![lienzo.ancho, lienzo.alto].every((n) => Number.isInteger(n) && n > 0 && n % 2 === 0)) throw new ErrorDefinitivo("Las medidas del video deben ser pares");

      // Un fallo en una parte detiene a las demás.
      const fallo = new AbortController();
      const signal = externa ? AbortSignal.any([externa, fallo.signal]) : fallo.signal;
      signal.throwIfAborted();
      const dir = await mkdtemp(join(tmpdir(), "montaje-"));
      try {
        onProgress?.(0, "Preparando archivos");
        const alm = storage();
        const local = (key?: string) => (key ? alm.local(key) : undefined);
        const [partes, vozFinal, foto, fondo, pantalla, musica, cancion] = await Promise.all([
          Promise.all(escenas.map(async (e) => {
            const [clip, voz] = await Promise.all([alm.local(e.clipKey), local(e.vozKey)]);
            const [m, v] = await Promise.all([e.fija ? undefined : sondear(clip, "video", signal), voz ? sondear(voz, "audio", signal) : undefined]);
            const dura = v?.duracion ?? e.seconds ?? m?.duracion ?? 0;
            if (!(dura > 0)) throw new ErrorDefinitivo("Una escena no tiene duración");
            return { e, clip, voz, m, dura, velocidad: m ? Math.min(ACELERAR, Math.max(FRENAR, m.duracion / dura)) : 1 };
          })),
          (async () => { const r = await local(tarjeta.vozKey); return r ? { ruta: r, dura: (await sondear(r, "audio", signal)).duracion } : undefined; })(),
          local(tarjeta.fotoKey), local(tarjeta.fondoKey), local(tarjeta.pantallaKey), local(entrada.musicaKey), local(entrada.cancion?.key),
        ]);

        // Los cortes se redondean sobre el tiempo acumulado para que imagen y sonido no se separen.
        const duraciones = [...partes.map((p) => p.dura), vozFinal?.dura ?? tarjeta.seconds ?? SEGUNDOS_TARJETA];
        let t = 0;
        const cortes = [0, ...duraciones.map((d) => Math.round((t += d) * FPS))];
        const cuadros = duraciones.map((_, i) => Math.max(1, cortes[i + 1]! - cortes[i]!));
        const total = cuadros.reduce((a, b) => a + b, 0) / FPS;

        let hechas = 0;
        const pasos = partes.length + 3;
        const listo = (etapa: string) => onProgress?.(++hechas / pasos, etapa);

        const voces: PistaVoz[] = partes.flatMap((p, i) => {
          const inicio = cortes[i]! / FPS, duracion = cuadros[i]! / FPS;
          return [
            // La voz conserva su final aunque el redondeo haya quitado medio cuadro.
            ...(p.voz ? [{ ruta: p.voz, inicio, duracion: p.dura }] : []),
            ...(p.e.usarAudioClip && p.m?.audio ? [{ ruta: p.clip, inicio, duracion, velocidad: p.velocidad }] : []),
          ];
        });
        if (vozFinal) voces.push({ ruta: vozFinal.ruta, inicio: cortes[partes.length]! / FPS, duracion: vozFinal.dura });

        if (cancion) {
          const { seconds, fundido } = entrada.cancion!;
          voces.push({ ruta: cancion, inicio: 0, duracion: Math.min(seconds, total), fundido });
        }

        const tareas = partes.map((p, i) => async () => {
          const carpeta = join(dir, `e${i}`);
          await mkdir(carpeta);
          const dura = cuadros[i]! / FPS, ritmo = p.voz || cancion ? 1 : p.velocidad;
          // Los tiempos se refieren a la fuente completa, que puede durar más que la escena.
          const fuente = p.voz ? dura : Math.max(dura, p.e.usarAudioClip && p.m ? p.m.duracion / ritmo : dura);
          const words = p.e.words?.map((w) => ({ text: w.text, start: w.start / ritmo, end: w.end / ritmo })) ?? [];
          const palabras = (tiemposValidos(words, fuente) ? words : repartirTexto(p.e.texto || words.map((w) => w.text).join(" "), fuente))
            .filter((w) => w.start < dura);
          const subtitulos = { ...estilo.subtitulos, franja: p.e.franja ?? elegirFranja(estilo.subtitulos.franja, p.e.zonas) };
          const subs = entrada.subtitulos === false ? null : await dibujarSubtitulos({
            dir: carpeta, bloques: agrupar(palabras, dura, subtitulos), cuadros: cuadros[i]!, fps: FPS, lienzo, estilo: subtitulos, signal, escena: partes.length > 1 ? i / (partes.length - 1) : 0,
          });
          // Un clip sin matriz de color declarada se lee según la costumbre: 709 en HD, 601 por debajo.
          const { matriz, alto } = p.m?.video ?? { matriz: "imagen", alto: 0 };
          const color = !matriz || matriz === "unknown" ? `setparams=colorspace=${alto >= 720 ? "bt709" : "smpte170m"},` : "";
          // Una imagen se acerca en unas escenas y se aleja en otras, para que se noten los cortes.
          const parte = `min(1\\,on/${cuadros[i]})`;
          const base = `[0:v:0]setpts=(PTS-STARTPTS)/${p.velocidad},fps=${FPS},${color}scale=${lienzo.ancho}:${lienzo.alto}:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv,`
            + `crop=${lienzo.ancho}:${lienzo.alto},setsar=1,format=yuv420p,tpad=stop=-1:stop_mode=clone`
            + (p.e.fija ? `,${encuadre(`0.04*${i % 2 ? `(1-${parte})` : parte}`)},setsar=1` : "")
            + (estilo.imagen ? `,${estilo.imagen({ indice: i, cuadros: cuadros[i]!, fps: FPS })},setsar=1,format=yuv420p` : "");
          const grafo = subs
            ? `${base}[v];[1:v]scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[s];[v][s]overlay=0:${subs.y}:eof_action=pass,${BT709}[o]`
            : `${base},${BT709}[o]`;
          await ffmpeg(["-i", p.clip, ...(subs ? ["-framerate", String(FPS), "-i", subs.patron] : []),
            "-filter_complex", grafo, "-map", "[o]", "-frames:v", String(cuadros[i]), ...VIDEO, join(dir, `p${i}.mp4`)], signal);
          await rm(carpeta, { recursive: true });
          listo("Uniendo escenas");
        });

        const ultima = partes.length;
        tareas.push(async () => {
          const png = join(dir, "tarjeta.png"), n = cuadros[ultima]!;
          if (pantalla) await dibujarPantalla({ imagen: pantalla, lienzo, dir, salida: png, signal });
          else if (tarjeta.diseno) await dibujarDiseno({ diseno: tarjeta.diseno, pedidos: tarjeta.pedidos, textos: tarjeta, foto, fondo, lienzo, dir, salida: png, signal });
          else await dibujarTarjeta({ textos: tarjeta, foto, fondo, lienzo, estilo: estilo.tarjeta, dir, salida: png, signal });
          // `perspective` mueve fracciones de píxel; `zoompan` avanza a saltos y tiembla.
          // La imagen de la persona se queda quieta: el acercamiento le cortaría los bordes.
          const m = pantalla ? "0" : `0.025*min(on/${n}\\,1)`;
          const zoom = `perspective=x0=W*${m}:y0=H*${m}:x1=W*(1-${m}):y1=H*${m}:x2=W*${m}:y2=H*(1-${m}):x3=W*(1-${m}):y3=H*(1-${m}):interpolation=cubic:eval=frame`;
          await ffmpeg(["-i", png, "-filter_complex",
            `[0:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv444p,loop=loop=-1:size=1,setpts=N/${FPS}/TB,fps=${FPS},${zoom},setsar=1,format=yuv420p,${BT709}[o]`,
            "-map", "[o]", "-frames:v", String(n), ...VIDEO, join(dir, `p${ultima}.mp4`)], signal);
          listo("Uniendo escenas");
        });

        let audio = "";
        const parar = (e: unknown) => { fallo.abort(e); throw e; };
        const fin = await Promise.allSettled([
          enParalelo(tareas, EN_PARALELO).catch(parar),
          mezclar(dir, voces, musica, total, signal).then((r) => { audio = r; listo("Mezclando sonido"); }).catch(parar),
        ]);
        externa?.throwIfAborted();
        if (fallo.signal.aborted) throw fallo.signal.reason;
        const roto = fin.find((r) => r.status === "rejected");
        if (roto) throw roto.reason;

        await writeFile(join(dir, "lista.txt"), cuadros.map((_, i) => `file 'p${i}.mp4'`).join("\n"));
        const salida = join(dir, "final.mp4");
        await ffmpeg(["-f", "concat", "-safe", "0", "-i", "lista.txt", "-i", audio, "-map", "0:v", "-map", "1:a", "-c", "copy", "-movflags", "+faststart", salida], signal, dir);
        await comprobar(salida, total, signal);
        const key = alm.nuevaClave("mp4");
        await alm.put(key, { path: salida }, "video/mp4");
        onProgress?.(1, "Listo");
        return { key, seconds: total };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
