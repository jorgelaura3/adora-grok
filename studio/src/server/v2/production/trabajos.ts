// Los pasos propios de estos formatos: sacar la voz de cada escena, componer cada toma y montar el video.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CierreEncargado } from "../../cierre/module.ts";
import { cortesPorSilencio } from "../../audio/cortes.ts";
import type { AudioVoz, ResultadoNarracion } from "../../audio/module.ts";
import { analizar, recortar, type Onda, type Tramo } from "../../audio/sonido.ts";
import { pesoTexto } from "../../audio/texto.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx } from "../../contracts.ts";
import { ffmpeg, sondear, type Lienzo } from "../../montage/ffmpeg.ts";
import type { EntradaMontaje, EscenaMontaje } from "../../montage/montar.ts";
import type { ResultadoClipEscena, ResultadoImagenEscena } from "../../scenes/tipos.ts";
import type { VideoTerminado } from "./tipos.ts";

export const TIPO_VOZ = "produccion.voz", TIPO_TOMA = "produccion.toma", TIPO_MONTAJE = "produccion.montaje";

export interface CargaVoz { narracionId: string; parte: string }
/** El trozo de un clip hablado que toca: el `parte` de los `textos` que se dicen en él, en orden. */
export interface VozDeClip { clip: string; textos: string[]; parte: number }
export interface CargaToma {
  /** Trabajos de los clips que se ven, de arriba abajo. Sin ninguno sale solo el sonido. */
  cuadros: string[];
  voz?: VozDeClip;
  /** Duración si no hay voz. */
  segundos?: number;
}
export interface ResultadoToma { key: string; seconds: number; avisos: string[]; /** Si se ve un solo clip, las suyas. */ zonas?: EscenaMontaje["zonas"] }
export interface CargaMontaje {
  escenas: { texto: string; /** Trabajo que da la imagen: un clip o una toma. */ clip: string; /** Voz del catálogo; sin ella suena la toma. */ voz?: string; muda?: boolean }[];
  /** Trabajo con el sonido de la tarjeta final. */
  vozCierre?: string;
  tarjeta: Omit<EntradaMontaje["tarjeta"], "fondoKey" | "vozKey">;
  /** Clip cuya imagen va de fondo en la tarjeta si no hay foto. */
  fondo: string;
  musica: boolean; estilo?: string;
  /** Trabajos cuyos avisos se entregan con el video. */
  piezas: string[];
  cierre?: CierreEncargado;
}

const FPS = 30;
const AIRE = { antes: 0.12, despues: 0.25 };

/** `VIDEO_SALIDA=180x320` achica el resultado para pruebas. */
function lienzo(ctx: Ctx): Lienzo | undefined {
  const m = /^(\d+)x(\d+)$/.exec(ctx.config.env.VIDEO_SALIDA ?? "");
  return m ? { ancho: Number(m[1]), alto: Number(m[2]) } : undefined;
}

/** Lleva cada corte a su pausa más cercana. Una pausa sirve para un solo corte y los cortes no cambian de orden. */
function enPausas(estimados: number[], onda: Onda, habla: Tramo): number[] {
  const pares = estimados.flatMap((t, i) => onda.silencios.map((s, j) => ({ i, j, pausa: (s.inicio + s.fin) / 2, lejos: Math.abs((s.inicio + s.fin) / 2 - t) })))
    .filter((p) => p.lejos < 0.6).sort((a, b) => a.lejos - b.lejos);
  const puestos = new Map<number, (typeof pares)[number]>();
  for (const p of pares)
    if (!puestos.has(p.i) && [...puestos.values()].every((x) => x.j !== p.j && x.i < p.i === x.j < p.j)) puestos.set(p.i, p);
  const cortes: number[] = [];
  for (const [i, t] of estimados.entries()) {
    const antes = cortes[i - 1] ?? habla.inicio;
    const despues = [...puestos.values()].filter((x) => x.i > i).reduce((m, x) => Math.min(m, x.pausa), habla.fin);
    cortes.push(puestos.get(i)?.pausa ?? (t > antes && t < despues ? t : (antes + despues) / 2));
  }
  return cortes;
}

/** Reparte el sonido de un clip entre sus frases. Los trozos son contiguos: un corte algo corrido no pierde palabras. */
export function repartirVoz(textos: string[], onda: Onda): Tramo[] {
  const habla = onda.habla ?? { inicio: 0, fin: onda.duracion };
  const pesos = textos.map(pesoTexto);
  const total = pesos.reduce((a, b) => a + b, 0);
  let suma = 0;
  const estimados = pesos.slice(0, -1).map((p) => habla.inicio + ((suma += p) / total) * (habla.fin - habla.inicio));
  const cortes = (textos.length > 1 ? cortesPorSilencio(textos, onda) : null) ?? enPausas(estimados, onda, habla);
  const bordes = [Math.max(0, habla.inicio - AIRE.antes), ...cortes, Math.min(onda.duracion, habla.fin + AIRE.despues)];
  return textos.map((_, i) => ({ inicio: bordes[i]!, fin: Math.max(bordes[i]! + 0.2, bordes[i + 1]!) }));
}

export function registrarTrabajos(ctx: Ctx) {
  function resultado<T>(id: string, que: string): T {
    const r = ctx.queue.get(id)?.result;
    if (!r) throw new ErrorDefinitivo(`Falta ${que}`);
    return r as T;
  }

  ctx.queue.register(TIPO_VOZ, async ({ narracionId, parte }: CargaVoz): Promise<AudioVoz> => {
    const voz = resultado<ResultadoNarracion>(narracionId, "la narración").partes.find((p) => p.id === parte);
    if (!voz) throw new ErrorDefinitivo(`La narración no trae la parte «${parte}»`);
    return { key: voz.key, seconds: voz.seconds, words: voz.words };
  }, { concurrency: 8 });

  ctx.queue.register(TIPO_TOMA, async (c: CargaToma, { signal }: ContextoTrabajo): Promise<ResultadoToma> => {
    const local = async (id: string) => ctx.storage.local(resultado<ResultadoClipEscena>(id, "un clip").key);
    let voz: (Tramo & { ruta: string }) | undefined;
    if (c.voz) {
      const ruta = await local(c.voz.clip);
      const onda = await analizar(ruta, signal);
      voz = { ruta, ...repartirVoz(c.voz.textos, onda)[c.voz.parte]! };
    }
    const dir = await mkdtemp(join(tmpdir(), "toma-"));
    try {
      const guardar = async (ext: string, tipo: string, ruta: string, seconds: number) => {
        const key = ctx.storage.nuevaClave(ext);
        await ctx.storage.put(key, { path: ruta }, tipo);
        return { key, seconds, avisos: [] };
      };
      if (!c.cuadros.length) {
        const salida = join(dir, "voz.wav");
        return await guardar("wav", "audio/wav", salida, await recortar(voz!.ruta, salida, voz!, signal));
      }
      const cuadros = Math.max(1, Math.round((voz ? voz.fin - voz.inicio : c.segundos!) * FPS));
      const dura = cuadros / FPS;
      const trozo = (v: Tramo & { ruta: string }) => ["-ss", v.inicio.toFixed(3), "-i", v.ruta];
      const { ancho, alto } = lienzo(ctx) ?? { ancho: 1080, alto: 1920 };
      const arriba = 2 * Math.round(alto / 4);
      const entradas: string[] = [], filtros: string[] = [];
      for (const [i, id] of c.cuadros.entries()) {
        const ruta = await local(id);
        // Quien habla se ve en el mismo trozo en que se oye; lo demás empieza por su principio y, si es corto, se repite.
        entradas.push(...(voz && id === c.voz!.clip ? trozo(voz) : ["-stream_loop", "-1", "-i", ruta]));
        let f = `[${i}:v:0]setpts=PTS-STARTPTS,fps=${FPS}`;
        if (c.cuadros.length > 1) {
          const { matriz, alto: original } = (await sondear(ruta, "video", signal)).video!;
          const h = i ? alto - arriba : arriba;
          if (!matriz || matriz === "unknown") f += `,setparams=colorspace=${original >= 720 ? "bt709" : "smpte170m"}`;
          // Las caras están en la parte de arriba de un clip vertical.
          f += `,scale=${ancho}:${h}:force_original_aspect_ratio=increase:out_color_matrix=bt709:out_range=tv,crop=${ancho}:${h}:(iw-ow)/2:(ih-oh)*0.25,setsar=1,format=yuv420p`;
        }
        filtros.push(`${f},tpad=stop=-1:stop_mode=clone[v${i}]`);
      }
      filtros.push(c.cuadros.length > 1
        ? `[v0][v1]vstack,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709[v]` : "[v0]null[v]");
      if (voz) {
        entradas.push(...trozo(voz));
        filtros.push(`[${c.cuadros.length}:a:0]asetpts=PTS-STARTPTS,aresample=48000,apad=whole_dur=${dura}[a]`);
      }
      const salida = join(dir, "toma.mp4");
      await ffmpeg([...entradas, "-filter_complex", filtros.join(";"), "-map", "[v]", ...(voz ? ["-map", "[a]", "-c:a", "aac", "-b:a", "192k"] : []),
        "-frames:v", String(cuadros), "-t", dura.toFixed(4), "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", salida], signal);
      const { zonas } = c.cuadros.length === 1 ? resultado<ResultadoClipEscena>(c.cuadros[0]!, "un clip") : {};
      return { ...await guardar("mp4", "video/mp4", salida, dura), ...(zonas && { zonas }) };
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, { concurrency: 3 });

  ctx.queue.register(TIPO_MONTAJE, async (c: CargaMontaje, { signal, progress }: ContextoTrabajo): Promise<VideoTerminado> => {
    const { audio, montaje } = ctx.services;
    const pista = c.musica ? audio.listarMusica().find((m) => m.origen === "carpeta") : undefined;
    const entrada: EntradaMontaje = {
      escenas: c.escenas.map((e) => {
        const { key: clipKey, zonas } = resultado<Pick<ResultadoClipEscena, "key" | "zonas">>(e.clip, "un clip");
        const base = { clipKey, zonas, texto: e.texto };
        if (!e.voz) return { ...base, usarAudioClip: !e.muda };
        const voz = resultado<AudioVoz>(e.voz, "una voz");
        return { ...base, vozKey: voz.key, words: voz.words };
      }),
      tarjeta: {
        ...c.tarjeta,
        ...(!c.tarjeta.fotoKey && { fondoKey: resultado<ResultadoClipEscena>(c.fondo, "un clip").keyImagen }),
        ...ctx.services.cierres.tarjeta(c.cierre, resultado<ResultadoClipEscena>(c.fondo, "un clip").keyImagen),
        ...(c.vozCierre && { vozKey: resultado<{ key: string }>(c.vozCierre, "la voz del cierre").key }),
      },
      musicaKey: (await audio.musicaDeFondo(pista?.id)) ?? undefined, estilo: c.estilo, salida: lienzo(ctx),
    };
    const r = await montaje.montar(entrada, { signal, onProgress: progress });
    const avisos = c.piezas.flatMap((id) => (ctx.queue.get(id)?.result as Partial<ResultadoImagenEscena> | null)?.avisos ?? []);
    return { ...r, avisos: [...new Set(avisos)], entrada };
  }, { concurrency: 2 });
}
