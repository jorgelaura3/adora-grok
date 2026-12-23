import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { medir, mezclar } from "../src/server/montage/audio.ts";
import { ajustar, guardarPng, limpiar, medirTexto, texto } from "../src/server/montage/dibujo.ts";
import { duracionReal } from "../src/server/montage/ffmpeg.ts";
import { comprobar, type EntradaMontaje, type EscenaMontaje } from "../src/server/montage/montar.ts";
import { clasico } from "../src/server/montage/styles/base.ts";
import { agrupar, colocar, repartirTexto, tiemposValidos } from "../src/server/montage/subtitulos.ts";
import { dibujarTarjeta } from "../src/server/montage/tarjeta.ts";
import { Guion } from "../src/shared/schemas.ts";
import { appDePrueba } from "./helpers.ts";

const guion = Guion.parse(JSON.parse(readFileSync(join(import.meta.dirname, "fixtures/guion-licuamas.json"), "utf8")));
const subs = clasico.subtitulos;
const lienzo = { ancho: 180, alto: 320 };
const dir = mkdtempSync(join(tmpdir(), "t13-"));
// Carpeta temporal propia: otros archivos de prueba también montan videos a la vez.
process.env.TMPDIR = dir;
const en = (n: string) => join(dir, n);
const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
const tono = (hz: number, seg: number, vol = 0.3) => ["-f", "lavfi", "-i", `sine=f=${hz}:d=${seg}:r=48000,volume=${vol}`];
const sondear = (ruta: string) => JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", ruta], { encoding: "utf8" }));
/** Un cuadro del video como bytes RGB. */
const cuadro = (ruta: string, seg: number) =>
  execFileSync("ffmpeg", ["-v", "error", "-ss", String(seg), "-i", ruta, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1e8 });
const pixel = (b: Buffer, x: number, y: number) => [...b.subarray((y * lienzo.ancho + x) * 3, (y * lienzo.ancho + x) * 3 + 3)];
const parecido = (a: number[], b: number[], margen = 14) => a.every((v, i) => Math.abs(v - b[i]!) <= margen);
/** Nivel medio en una banda y un tramo. */
function nivel(ruta: string, hz: number, desde: number, seg: number) {
  const r = execFileSync("sh", ["-c", `ffmpeg -hide_banner -nostats -ss ${desde} -t ${seg} -i '${ruta}' -af "bandpass=f=${hz}:width_type=h:w=30,bandpass=f=${hz}:width_type=h:w=30,volumedetect" -f null - 2>&1`], { encoding: "utf8" });
  return Number(/mean_volume: (\S+)/.exec(r)![1]);
}

beforeAll(() => {
  // Un color por escena y tamaños distintos del vertical, para comprobar cortes y recorte.
  ff("-f", "lavfi", "-i", "color=0xc02020:s=320x180:r=24:d=2", "-pix_fmt", "yuv420p", en("rojo.mp4"));
  ff("-f", "lavfi", "-i", "color=0x2020c0:s=240x240:r=30:d=1", ...tono(700, 1), "-pix_fmt", "yuv420p", en("azul.mp4"));
  ff("-f", "lavfi", "-i", "color=0x20a020:s=180x320:r=25:d=1.5", "-pix_fmt", "yuv420p", en("verde.mp4"));
  ff(...tono(1000, 1.37, 1.5), en("voz1.wav"));
  ff(...tono(1000, 2.61, 0.15), en("voz2.wav"));
  ff(...tono(1000, 1.22, 1), en("voz3.mp3"));
  ff(...tono(150, 1, 0.9), en("musica.wav"));
  ff("-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono:d=1", en("mudo.wav"));
  ff("-f", "lavfi", "-i", "color=0xff8800:s=200x200", "-frames:v", "1", en("foto.jpg"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function preparar(...archivos: string[]) {
  const app = await appDePrueba();
  for (const a of archivos) await app.ctx.storage.put(a, { path: en(a) }, "application/octet-stream");
  return { ...app, montar: app.ctx.services.montaje.montar, ruta: (key: string) => app.ctx.storage.local(key) };
}
const tarjeta = { ...guion.cierre, marca: "Licuamás", destino: "whatsapp" as const };
const temporales = () => readdirSync(tmpdir()).filter((n) => n.startsWith("montaje-"));

describe("subtítulos", () => {
  test("bloques de 2 a 4 palabras, en orden y sin perder ninguna", () => {
    for (const e of guion.escenas) {
      const bloques = agrupar(repartirTexto(e.voz, 5), 5, subs);
      expect(bloques.flatMap((b) => b.palabras.map((p) => p.text)).join(" ")).toBe(e.voz);
      for (const b of bloques) {
        expect(b.palabras.length).toBeGreaterThanOrEqual(2);
        expect(b.palabras.length).toBeLessThanOrEqual(4);
      }
      bloques.slice(1).forEach((b, i) => expect(b.desde).toBeGreaterThanOrEqual(bloques[i]!.hasta - 1e-9));
      expect(bloques.at(-1)!.hasta).toBeCloseTo(5);
    }
  });

  test("usa los tiempos reales y desaparece en las pausas largas", () => {
    const words = [
      { text: "Hola", start: 0.4, end: 0.7 }, { text: "Perú.", start: 0.7, end: 1 }, { text: "🚀", start: 1, end: 1.1 },
      { text: "¿", start: 3, end: 3 }, { text: "Vas", start: 3, end: 3.3 }, { text: "ya", start: 3.3, end: 3.5 }, { text: "?", start: 3.5, end: 9 },
    ];
    const b = agrupar(words, 4, subs);
    expect(b.map((x) => x.palabras.map((p) => p.text).join(" "))).toEqual(["Hola Perú.", "¿Vas ya?"]);
    expect(b[0]).toMatchObject({ desde: 0.4, hasta: 1.25 });
    expect(b[1]).toMatchObject({ desde: 3, hasta: 4 });
    expect(agrupar([], 4, subs)).toEqual([]);
    expect(agrupar(repartirTexto("¡Compra!", 2), 2, subs)).toHaveLength(1);
  });

  test("detecta tiempos inservibles", () => {
    const ps = "Hola Perú hoy tienes envío gratis en Lima".split(" ");
    const con = (f: (i: number) => [number, number]) => ps.map((text, i) => { const [start, end] = f(i); return { text, start, end }; });
    expect(tiemposValidos(con((i) => [i * 0.5, i * 0.5 + 0.4]), 4)).toBe(true);
    expect(tiemposValidos([{ text: "Hola", start: 0.1, end: 0.5 }], 4)).toBe(true);
    for (const f of [
      () => [0, 0], (i: number) => [i === 3 ? NaN : i * 0.5, i * 0.5 + 0.4], (i: number) => [i === 4 ? 0.1 : i * 0.5, i * 0.5 + 0.4],
      (i: number) => [i * 0.5, i === 2 ? 99 : i * 0.5 + 0.4], (i: number) => [i ? 3.2 + i * 0.05 : 0, 3.2 + i * 0.05], (i: number) => [i, i + 0.9],
    ] as ((i: number) => [number, number])[]) expect(tiemposValidos(con(f), 4)).toBe(false);
  });

  test("nunca se salen de la zona segura, ni con palabras larguísimas", () => {
    const L = { ancho: 1080, alto: 1920 };
    for (const ts of [["Hola", "tú"], ["electroencefalografistas", "internacionalización"], ["Supercalifragilisticoespialidosamenteinolvidable"], ["¿Trabajas", "fuera", "de", "Huancavelica?"]]) {
      const b = colocar(ts, subs, L);
      for (const p of b.palabras) {
        expect(p.x).toBeGreaterThan(1080 * 0.14);
        expect(p.x + p.ancho).toBeLessThan(1080 * 0.86);
        expect(p.y - b.tam).toBeGreaterThan(1920 * 0.56);
        expect(p.y + b.tam * 0.3).toBeLessThan(1920 * 0.8);
      }
    }
  });
});

describe("textos", () => {
  test("conserva tildes, ñ y signos; quita emojis", () => {
    expect(limpiar("⏰ ¿Mañana, así? ¡Pingüino! 👩🏽‍🍳 50 % “off” — S/ 99 €5 ✅ 1️⃣")).toBe("¿Mañana, así? ¡Pingüino! 50 % “off” — S/ 99 €5 1");
    expect(limpiar("man\u0303ana")).toBe("mañana");
    expect(limpiar("\u221220% USB\u2011C sú\u00adper")).toBe("\u221220% USB-C súper");
    const oferta = "−20% €5 S/ 9 ₡900 $3 £2 ₲5 2×1 25° ½ ¼ ¾ ⅓ “a” ‘b’ l’u «c» … – — · • 1ª 2º m² ± ≈ ≤ → ™ ® № 5′ 6″";
    expect(limpiar(oferta)).toBe(oferta);
    expect(limpiar("５０％ ﬁn ㎏ ①")).toBe("50% fin kg 1");
  });

  test("cada signo del español tiene su propio dibujo en las dos tipografías", async () => {
    for (const peso of [500, 800] as const) {
      const imagenes = new Set<string>();
      const letras = [..."aáeéiíoóuúünñAÁEÉIÍOÓUÚÜNÑ¿¡?!“”‘’«»—–−…€₡₲£%$/&×°ºª½¼¾⅓²±≈≤→™®№′″•·"];
      for (const [i, c] of letras.entries()) {
        const f = en(`letra-${peso}-${i}.png`);
        await guardarPng(f, 60, 60, "0 0 60 60", texto(c, 8, 45, 40, peso));
        imagenes.add(readFileSync(f).toString("base64"));
      }
      expect(imagenes.size).toBe(letras.length);
    }
  });

  test("ajusta el texto a su caja y solo corta si ni el mínimo cabe", () => {
    const caja = { ancho: 820, alto: 230, max: 62, min: 28, peso: 800 as const };
    const oferta = "Lleva dos y paga una con envío gratis a todo el Perú. ".repeat(6).slice(0, 300).trim();
    for (const t of ["Envío gratis", oferta, "palabra".repeat(20), "x ".repeat(900)]) {
      const a = ajustar(t, caja);
      expect(a.alto).toBeLessThanOrEqual(caja.alto);
      for (const l of a.lineas) expect(medirTexto(l, a.tam, 800)).toBeLessThanOrEqual(caja.ancho + 1);
    }
    expect(ajustar(oferta, caja).lineas.join(" ")).toBe(oferta);
    expect(ajustar("x ".repeat(900), caja).lineas.at(-1)).toMatch(/…$/);
  });

  test("la tarjeta se dibuja con y sin foto, y escapa el texto", async () => {
    const base = { lienzo, estilo: clasico.tarjeta, dir };
    const textos = { ...tarjeta, titular: `Tú & yo <b>"ñ"</b>` };
    await dibujarTarjeta({ ...base, textos, salida: en("sin.png") });
    await dibujarTarjeta({ ...base, textos, foto: en("foto.jpg"), salida: en("con.png") });
    expect(readFileSync(en("sin.png")).equals(readFileSync(en("con.png")))).toBe(false);
  });
});

describe("montaje", () => {
  test("une escenas, voz, música y tarjeta en un MP4 para Reels", async () => {
    const m = await preparar("rojo.mp4", "azul.mp4", "verde.mp4", "voz1.wav", "voz2.wav", "voz3.mp3", "musica.wav", "foto.jpg");
    const antes = temporales();
    const avances: number[] = [];
    const entrada: EntradaMontaje = {
      escenas: [
        { clipKey: "rojo.mp4", vozKey: "voz1.wav", texto: "¿Mañana sin desayunar?" }, // clip más largo que la voz
        { clipKey: "azul.mp4", vozKey: "voz2.wav", texto: "" }, // más corto: se congela el final
        { clipKey: "verde.mp4", texto: "" }, // sin voz
      ],
      tarjeta: { ...tarjeta, fotoKey: "foto.jpg", vozKey: "voz3.mp3" }, musicaKey: "musica.wav", salida: lienzo,
    };
    const r = await m.montar(entrada, { onProgress: (v) => avances.push(v) });
    const f = await m.ruta(r.key), info = sondear(f);
    const [v, a] = ["video", "audio"].map((t) => info.streams.find((s: any) => s.codec_type === t));
    expect(v).toMatchObject({ codec_name: "h264", profile: "High", width: 180, height: 320, pix_fmt: "yuv420p", r_frame_rate: "30/1", color_space: "bt709" });
    expect(a).toMatchObject({ codec_name: "aac", sample_rate: "48000", channels: 2 });
    const suma = 1.37 + 2.61 + 1.5 + 1.22;
    for (const d of [r.seconds, Number(info.format.duration), Number(v.duration), Number(a.duration)]) expect(Math.abs(d - suma)).toBeLessThan(0.2);
    expect(Math.abs(Number(v.duration) - Number(a.duration))).toBeLessThan(0.05);
    const datos = readFileSync(f);
    expect(datos.indexOf("moov")).toBeLessThan(datos.indexOf("mdat"));

    // Cortes secos en su sitio y clip corto sostenido hasta el final.
    const esquina = (seg: number) => pixel(cuadro(f, seg), 5, 5);
    expect(parecido(esquina(1.3), [192, 32, 32])).toBe(true);
    expect(parecido(esquina(1.45), [32, 32, 192])).toBe(true);
    expect(parecido(esquina(3.9), [32, 32, 192])).toBe(true);
    expect(parecido(esquina(4.1), [32, 160, 32])).toBe(true);
    // Subtítulo dentro de su franja, con amarillo y blanco; nada en la escena sin texto.
    const colores = (seg: number, prueba: (p: number[]) => boolean) => {
      const c = cuadro(f, seg), ys: number[] = [];
      for (let y = 0; y < lienzo.alto; y++) for (let x = 0; x < lienzo.ancho; x++) if (prueba(pixel(c, x, y))) ys.push(y);
      return ys;
    };
    const amarillo = ([R, G, B]: number[]) => R! > 200 && G! > 160 && B! < 90, blanco = (p: number[]) => p.every((n) => n > 215);
    for (const prueba of [amarillo, blanco]) {
      const ys = colores(0.3, prueba);
      expect(ys.length).toBeGreaterThan(10);
      expect(Math.min(...ys)).toBeGreaterThan(320 * 0.58);
      expect(Math.max(...ys)).toBeLessThan(320 * 0.78);
      expect(colores(2.5, prueba)).toEqual([]);
    }

    const { lufs, pico } = await medir(f);
    expect(Math.abs(lufs + 14)).toBeLessThanOrEqual(1);
    expect(pico).toBeLessThanOrEqual(-1);
    // Voces parejas aunque una llegó 20 dB más baja; música muy por debajo y con fundido final.
    expect(Math.abs(nivel(f, 1000, 0.3, 0.8) - nivel(f, 1000, 2, 1.5))).toBeLessThan(3);
    expect(nivel(f, 1000, 2, 1.5) - nivel(f, 150, 2, 1.5)).toBeGreaterThan(12);
    expect(nivel(f, 150, 4.7, 0.6)).toBeGreaterThan(nivel(f, 150, 2, 1.5) + 4);
    expect(nivel(f, 150, 6.4, 0.25)).toBeLessThan(nivel(f, 150, 2, 1.5) - 3);

    expect(avances[0]).toBe(0);
    expect(avances.at(-1)).toBe(1);
    expect(avances).toEqual([...avances].sort((x, y) => x - y));
    expect(temporales().filter((n) => !antes.includes(n))).toEqual([]);
  });

  test("el sonido del clip solo se conserva si se pide; `seconds` y `subtitulos: false`", async () => {
    const m = await preparar("azul.mp4");
    const escena: EscenaMontaje = { clipKey: "azul.mp4", texto: "Hola, ¿qué tal?", seconds: 1.1 };
    const con = await m.montar({ escenas: [{ ...escena, usarAudioClip: true }], tarjeta, salida: lienzo });
    const sin = await m.montar({ escenas: [escena], tarjeta, subtitulos: false, salida: lienzo });
    expect(con.seconds).toBeCloseTo(5.1, 1);
    expect(nivel(await m.ruta(con.key), 700, 0.1, 0.8)).toBeGreaterThan(-30);
    // Sin ninguna fuente queda una pista en silencio, no un error.
    const mudo = await m.ruta(sin.key);
    expect((await medir(mudo)).lufs).toBeLessThan(-60);
    const c = cuadro(mudo, 0.5);
    for (let y = 180; y < 260; y += 2) expect(parecido(pixel(c, 90, y), [32, 32, 192])).toBe(true);
  });

  test("acepta voz y música en silencio", async () => {
    const m = await preparar("rojo.mp4", "mudo.wav");
    const r = await m.montar({ escenas: [{ clipKey: "rojo.mp4", vozKey: "mudo.wav", texto: "" }], tarjeta: { ...tarjeta, vozKey: "mudo.wav" }, musicaKey: "mudo.wav", salida: lienzo });
    expect(r.seconds).toBeCloseTo(2, 1);
    expect(sondear(await m.ruta(r.key)).streams).toHaveLength(2);
  });

  test("con tiempos rotos los subtítulos avanzan igual, repartidos por el texto", async () => {
    const m = await preparar("rojo.mp4");
    const rotos = "Hola Perú, hoy tienes envío gratis".split(" ").map((text) => ({ text, start: 0, end: 0 }));
    const r = await m.montar({ escenas: [{ clipKey: "rojo.mp4", texto: "Hola Perú, hoy tienes envío gratis", words: rotos }], tarjeta, salida: lienzo });
    const f = await m.ruta(r.key), franja = (seg: number) => cuadro(f, seg).subarray(180 * 180 * 3, 260 * 180 * 3).toString("base64");
    expect(new Set([franja(0.1), franja(0.8), franja(1.8)]).size).toBe(3);
  });

  test("el sonido llega hasta el final aunque `amix` pierda los tiempos", async () => {
    // Con estas duraciones FFmpeg entrega casi siempre cuadros sin tiempo al acabar la primera voz.
    ff("-f", "lavfi", "-i", "sine=f=150:d=8:r=48000", "-ac", "2", en("fondo.mp3"));
    for (const primera of [3.6786, 3.7441]) {
      const largos = [primera, 2.3];
      largos.forEach((d, i) => ff("-f", "lavfi", "-i", `sine=f=${500 + i * 200}:r=44100:d=${d}`, "-b:a", "128k", en(`voz-${i}.mp3`)));
      const inicio = Math.round(primera * 30) / 30, total = Math.round((primera + 2.3) * 30) / 30;
      const mezcla = await mezclar(dir, [{ ruta: en("voz-0.mp3"), inicio: 0, duracion: primera }, { ruta: en("voz-1.mp3"), inicio, duracion: 2.3 }], en("fondo.mp3"), total);
      expect(await duracionReal(mezcla)).toBeCloseTo(total, 1);
      // La segunda voz sigue en su sitio.
      expect(nivel(mezcla, 700, inicio + 0.05, 0.3) - nivel(mezcla, 700, inicio - 0.4, 0.3)).toBeGreaterThan(20);
      expect(nivel(mezcla, 700, total - 0.4, 0.3)).toBeGreaterThan(-25);
    }
  });

  test("rechaza un video final con el sonido cortado", async () => {
    ff("-i", en("rojo.mp4"), ...tono(500, 0.8), "-map", "0:v", "-map", "1:a", "-c:v", "copy", en("cortado.mp4"));
    await expect(comprobar(en("cortado.mp4"), 2)).rejects.toThrow("incompleto");
    ff("-i", en("rojo.mp4"), ...tono(500, 2), "-map", "0:v", "-map", "1:a", "-c:v", "copy", en("entero.mp4"));
    await comprobar(en("entero.mp4"), 2);
  });

  test("mide de verdad un MP3 variable sin cabecera de duración", async () => {
    ff("-f", "lavfi", "-i", "anoisesrc=d=2:a=0.5:r=44100", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono:d=2", "-filter_complex", "[0][1]concat=v=0:a=1", "-q:a", "2", "-write_xing", "0", en("vbr.mp3"));
    const declarada = Number(sondear(en("vbr.mp3")).format.duration);
    expect(Math.abs(declarada - 4)).toBeGreaterThan(0.3);
    const m = await preparar("rojo.mp4", "vbr.mp3");
    const r = await m.montar({ escenas: [{ clipKey: "rojo.mp4", vozKey: "vbr.mp3", texto: "" }], tarjeta, salida: lienzo });
    expect(Math.abs(r.seconds - 8)).toBeLessThan(0.15);
  });

  test("al cancelar o fallar no deja temporales ni archivos", async () => {
    const m = await preparar("rojo.mp4", "foto.jpg");
    const antes = temporales(), archivos = readdirSync(join(m.dir, "files"));
    const escenas: EscenaMontaje[] = Array.from({ length: 6 }, () => ({ clipKey: "rojo.mp4", texto: "Uno dos tres", seconds: 6 }));
    const corte = new AbortController();
    const p = m.montar({ escenas, tarjeta }, { signal: corte.signal, onProgress: () => setTimeout(() => corte.abort(), 150) });
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    await expect(m.montar({ escenas: [{ clipKey: "no-existe.mp4", texto: "" }], tarjeta, salida: lienzo })).rejects.toThrow("No existe");
    await expect(m.montar({ escenas, tarjeta, salida: lienzo, estilo: "otro" })).rejects.toThrow("Estilo");
    expect(temporales().filter((n) => !antes.includes(n))).toEqual([]);
    expect(readdirSync(join(m.dir, "files"))).toEqual(archivos);
    expect(existsSync(m.dir)).toBe(true);
  });
});
