// Mezcla: voces en su sitio, música por debajo y volumen final para redes.
import { join } from "node:path";
import { ffmpeg } from "./ffmpeg.ts";

const HZ = 48_000;
const OBJETIVO = -14; // LUFS
const PICO = -1; // dBFS, pico real
const VOZ = -16;
const MUSICA = -24;
const SILENCIO = -60;

export interface PistaVoz { ruta: string; inicio: number; duracion: number; velocidad?: number; /** Segundos en que se apaga al final. */ fundido?: number }

export async function medir(ruta: string, signal?: AbortSignal) {
  const { stderr } = await ffmpeg(["-i", ruta, "-map", "0:a:0", "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"], signal);
  const resumen = stderr.slice(stderr.lastIndexOf("Summary:"));
  const dato = (re: RegExp) => { const n = Number.parseFloat(re.exec(resumen)?.[1] ?? ""); return Number.isFinite(n) ? n : -Infinity; };
  return { lufs: dato(/\bI:\s*(\S+) LUFS/), pico: dato(/Peak:\s*(\S+) dBFS/) };
}

async function ganancia(ruta: string, objetivo: number, signal?: AbortSignal) {
  const { lufs } = await medir(ruta, signal);
  return lufs < SILENCIO ? 0 : Math.max(-20, Math.min(20, objetivo - lufs));
}

/** Devuelve la ruta de un .m4a que dura exactamente `total` segundos. */
export async function mezclar(dir: string, voces: PistaVoz[], musica: string | undefined, total: number, signal?: AbortSignal) {
  const [gVoces, gMusica] = await Promise.all([
    Promise.all(voces.map((v) => ganancia(v.ruta, VOZ, signal))),
    musica ? ganancia(musica, MUSICA, signal) : 0,
  ]);
  const comun = `aresample=${HZ},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  // `amix` puede emitir cuadros sin tiempo cuando termina su primera entrada, y `atrim` cortaría ahí el sonido.
  const largo = `asetpts=N/SR/TB,apad=whole_dur=${total},atrim=duration=${total}`;
  const entradas = voces.flatMap((v) => ["-i", v.ruta]);
  const grafo = voces.map((v, i) => [
    `[${i}:a:0]asetpts=PTS-STARTPTS`, `atempo=${v.velocidad ?? 1}`, comun, `volume=${gVoces[i]!.toFixed(2)}dB`,
    `atrim=duration=${v.duracion}`, `afade=t=out:st=${Math.max(0, v.duracion - (v.fundido ?? 0.02))}:d=${v.fundido ?? 0.02}`,
    `adelay=${Math.round(v.inicio * HZ)}S:all=1[v${i}]`,
  ].join(","));
  grafo.push(voces.length
    ? `${voces.map((_, i) => `[v${i}]`).join("")}amix=inputs=${voces.length}:normalize=0:duration=longest,${largo}[voz]`
    : `anullsrc=r=${HZ}:cl=stereo,atrim=duration=${total},aformat=sample_fmts=fltp[voz]`);
  if (musica) {
    entradas.push("-stream_loop", "-1", "-i", musica);
    const cola = Math.min(1.5, total / 4);
    grafo.push(
      "[voz]asplit[voz1][guia]",
      `[${voces.length}:a:0]${comun},volume=${gMusica.toFixed(2)}dB,atrim=duration=${total},${largo}[mus]`,
      `[mus][guia]sidechaincompress=threshold=0.04:ratio=8:attack=20:release=400,afade=t=out:st=${total - cola}:d=${cola}[baja]`,
      `[voz1][baja]amix=inputs=2:normalize=0:duration=first,${largo}[mezcla]`,
    );
  } else grafo.push("[voz]anull[mezcla]");
  const crudo = join(dir, "mezcla.wav"), salida = join(dir, "mezcla.m4a");
  await ffmpeg([...entradas, "-filter_complex", grafo.join(";"), "-map", "[mezcla]", "-c:a", "pcm_f32le", "-ar", String(HZ), crudo], signal);

  // El limitador y el AAC mueven un poco el nivel: se mide el resultado y se corrige.
  const { lufs } = await medir(crudo, signal);
  const mudo = lufs < SILENCIO;
  let db = mudo ? 0 : OBJETIVO - lufs, tope = PICO - 0.6;
  for (let intento = 0; intento < 5; intento++) {
    const af = `volume=${db.toFixed(2)}dB,aresample=${4 * HZ},alimiter=limit=${(10 ** (tope / 20)).toFixed(4)}:attack=5:release=60:level=false,aresample=${HZ}`;
    await ffmpeg(["-i", crudo, "-af", af, "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", String(HZ), salida], signal);
    if (mudo) break;
    const m = await medir(salida, signal);
    if (m.pico <= PICO && Math.abs(m.lufs - OBJETIVO) <= 0.4) break;
    if (m.pico > PICO) tope -= m.pico - PICO + 0.2;
    db += OBJETIVO - m.lufs;
  }
  return salida;
}
