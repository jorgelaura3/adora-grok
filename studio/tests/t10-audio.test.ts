import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AudioVoz, ResultadoNarracion } from "../src/server/audio/module.ts";
import { crearMusica } from "../src/server/audio/musica.ts";
import { analizar, medirDuracion, normalizarArchivo, volumen } from "../src/server/audio/sonido.ts";
import { ajustar, alinear, estimarTiempos, palabrasDe } from "../src/server/audio/texto.ts";
import { contradice } from "../src/server/audio/fidelidad.ts";
import type { Ctx } from "../src/server/contracts.ts";
import type { EstadoMotor, Motor, PedidoVoz } from "../src/shared/engine.ts";
import type { Palabra } from "../src/shared/schemas.ts";
import { cortesPorSilencio } from "../src/server/audio/cortes.ts";
import type { Onda } from "../src/server/audio/sonido.ts";
import { appDePrueba } from "./helpers.ts";

const correr = promisify(execFile);
const ffmpeg = (...args: string[]) => correr("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args]);
const env = { ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5" };
const dir = mkdtempSync(join(tmpdir(), "studio-t10-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Tonos (positivos) y silencios (negativos), en segundos. */
async function sonido(ruta: string, tramos: number[], amplitud = 0.3) {
  const partes = tramos.map((t, i) => `aevalsrc=${t > 0 ? `${amplitud}*sin(2*PI*330*t)` : "0"}:s=44100:d=${Math.abs(t)}[p${i}]`);
  await ffmpeg("-filter_complex", `${partes.join(";")};${tramos.map((_, i) => `[p${i}]`).join("")}concat=n=${tramos.length}:v=0:a=1[a]`, "-map", "[a]", ruta);
  return ruta;
}

interface Dicho { tramos: number[] | null; words?: Palabra[] }
/** Motor de voz cuyo audio decide la prueba. `null` entrega un archivo que no es audio. */
function locutor(ctx: Ctx, decir: (p: PedidoVoz, vez: number) => Dicho | { error: string } | "espera", segundosAudio?: number) {
  const pedidos: PedidoVoz[] = [];
  const consultados: string[] = [];
  const motor: Motor = {
    id: "locutor", nombre: "Locutor", kinds: ["voice"], segundosAudio, falta: () => null,
    async start(p) { pedidos.push(p as PedidoVoz); return { externalId: `v${pedidos.length}` }; },
    async poll(id, p): Promise<EstadoMotor> {
      consultados.push(id);
      const d = decir(p as PedidoVoz, Number(id.slice(1)));
      if (d === "espera") return { status: "running" };
      if ("error" in d) return { status: "failed", error: d.error };
      const ruta = join(dir, `${crypto.randomUUID()}.wav`);
      if (d.tramos) await sonido(ruta, d.tramos); else writeFileSync(ruta, "esto no es audio");
      const key = ctx.storage.nuevaClave("wav");
      await ctx.storage.put(key, { path: ruta }, "audio/wav");
      return { status: "done", result: { key, words: d.words } };
    },
  };
  ctx.engines.register(motor);
  return { pedidos, consultados };
}

function exigirTiempos(texto: string, a: AudioVoz) {
  expect(a.words.map((w) => w.text).join(" ")).toBe(texto.trim().split(/\s+/).join(" "));
  a.words.forEach((w, i) => {
    expect(w.end).toBeGreaterThan(w.start);
    expect(w.start).toBeGreaterThanOrEqual(i ? a.words[i - 1]!.end : 0);
  });
  expect(a.words.at(-1)!.end).toBeLessThanOrEqual(a.seconds);
}
const base = { groupId: "g", clave: "1", voz: "cercano", pais: "PE", motor: "locutor" };
const uno = async <T>(ctx: Ctx) => { const [t] = await ctx.queue.idle("g"); expect(t.error).toBeNull(); return t.result as T; };

describe("tiempos por palabra", () => {
  it("no pierde ninguna palabra ni signo", () => {
    expect(palabrasDe("¡Hola! — ¿ Qué   tal, 50 % menos?")).toEqual(["¡Hola! —", "¿ Qué", "tal,", "50 %", "menos?"]);
  });

  it("estima más para las palabras largas y deja una pausa tras cada signo", () => {
    const w = estimarTiempos("Sol extraordinariamente. Fin", 1, 4);
    expect(w[0]!.start).toBe(1);
    expect(w[2]!.end).toBe(4);
    expect(w[1]!.end - w[1]!.start).toBeGreaterThan(2 * (w[0]!.end - w[0]!.start));
    expect(w[1]!.start).toBe(w[0]!.end);
    expect(w[2]!.start - w[1]!.end).toBeGreaterThan(0.3);
  });

  const habla = { inicio: 0, fin: 2 };
  it("usa los tiempos del motor con la ortografía del texto, aunque parta las palabras de otra forma", () => {
    const dichas = [{ text: "solo", start: 0, end: 0.5 }, { text: "50", start: 0.6, end: 1 }, { text: "%", start: 1, end: 1.1 }, { text: "mas facil", start: 1.2, end: 2 }];
    const w = alinear("¡Sólo 50% más fácil!", dichas, habla)!;
    expect(w.map((x) => x.text)).toEqual(["¡Sólo", "50%", "más", "fácil!"]);
    expect(w[1]).toMatchObject({ start: 0.6, end: 1 });
    expect(w[2]!.start).toBeCloseTo(1.2);
    expect(w[2]!.end).toBeCloseTo(1.5);
    expect(w[3]!.end).toBeCloseTo(2);
  });

  it("repara una palabra sin duración en vez de descartar todas", () => {
    const w = alinear("hola a todos", [{ text: "hola", start: 0, end: 0.9 }, { text: "a", start: 1, end: 1 }, { text: "todos", start: 1.2, end: 2 }], habla)!;
    expect(w[1]).toEqual({ text: "a", start: 1, end: 1.2 });
    const juntas = ajustar(alinear("hola a todos", [{ text: "hola", start: 0, end: 1 }, { text: "a", start: 1, end: 1 }, { text: "todos", start: 1, end: 2 }], habla)!, 0, 2);
    expect(juntas[1]!.end).toBeGreaterThan(juntas[1]!.start);
    expect(juntas[2]!.start).toBeGreaterThanOrEqual(juntas[1]!.end);
  });

  it("descarta tiempos de otro texto, desordenados o que no calzan con el sonido", () => {
    const en = (...t: [string, number, number][]) => t.map(([text, start, end]) => ({ text, start, end }));
    expect(alinear("hola a todos", en(["hola", 0, 1], ["mundo", 1, 2]), habla)).toBeNull();
    expect(alinear("hola mundo", en(["hola", 1, 2], ["mundo", 0, 1]), habla)).toBeNull();
    expect(alinear("hola mundo", en(["hola", 0, 1], ["mundo", 1, 2]), { inicio: 0, fin: 6 })).toBeNull();
    expect(alinear("hola mundo", undefined, habla)).toBeNull();
  });

  it("al ajustar, los tiempos siguen creciendo y dentro del audio", () => {
    const w = ajustar([{ text: "a", start: 0.4, end: 1.2 }, { text: "b", start: 1, end: 1.1 }, { text: "c", start: 1.9, end: 2.6 }], 0.5, 1.5);
    expect(w[0]!.start).toBe(0);
    expect(w[2]!.end).toBe(1.5);
    w.forEach((x, i) => { expect(x.end).toBeGreaterThan(x.start); if (i) expect(x.start).toBeGreaterThanOrEqual(w[i - 1]!.end); });
  });
});

describe("voz por escena", () => {
  it("con el motor simulado entrega audio, duración real y tiempos", async () => {
    const s = await appDePrueba(env);
    const texto = "Prepara tu batido donde quieras, sin cables ni complicaciones.";
    const id = s.ctx.services.audio.encolarVoz({ ...base, texto, motor: undefined });
    expect(s.ctx.services.audio.encolarVoz({ ...base, texto, motor: undefined })).toBe(id);
    s.start();
    const r = await uno<AudioVoz>(s.ctx);
    expect(r.seconds).toBeCloseTo(await medirDuracion(await s.ctx.storage.local(r.key)), 2);
    exigirTiempos(texto, r);
  });

  it("la duración sale del audio, sin el silencio de los extremos", async () => {
    const s = await appDePrueba(env);
    const { pedidos } = locutor(s.ctx, () => ({ tramos: [-0.8, 2, -1.2] }));
    s.ctx.services.audio.encolarVoz({ ...base, texto: "Uno dos tres" });
    s.start();
    const r = await uno<AudioVoz>(s.ctx);
    expect(r.seconds).toBeCloseTo(2.2, 1);
    expect(r.words[0]!.start).toBeCloseTo(0.1, 1);
    expect(r.words.at(-1)!.end).toBeCloseTo(2.1, 1);
    exigirTiempos("Uno dos tres", r);
    // Lo que se lee en voz alta es solo el texto; el acento va aparte.
    expect(pedidos).toEqual([expect.objectContaining({ prompt: "Uno dos tres", voice: "cercano", language: "es-MX", style: expect.stringContaining("peruano") })]);
  });

  it("pide otra voz si la entregada no sirve", async () => {
    const s = await appDePrueba(env);
    const { pedidos } = locutor(s.ctx, (_, vez) => ({ tramos: [null, [-1], [1]][vez - 1] as number[] | null }));
    s.ctx.services.audio.encolarVoz({ ...base, texto: "Hola a todos" });
    s.start();
    await uno(s.ctx);
    expect(pedidos).toHaveLength(3);
  });

  it("tras reiniciar retoma el pedido externo en su motor", async () => {
    const datos = join(dir, "reinicio");
    const a = await appDePrueba(env, datos);
    locutor(a.ctx, () => "espera");
    const id = a.ctx.services.audio.encolarVoz({ ...base, texto: "Hola a todos" });
    a.start();
    await expect.poll(() => a.ctx.queue.get(id)!.state).toEqual({ id: "v1", motor: "locutor" });
    await a.cerrar();
    const b = await appDePrueba(env, datos);
    const { pedidos, consultados } = locutor(b.ctx, () => ({ tramos: [1] }));
    b.start();
    await uno(b.ctx);
    expect(pedidos).toHaveLength(0);
    expect(consultados).toEqual(["v1"]);
  });

  it("avisa al encolar si falta el texto o la voz no existe", async () => {
    const { ctx } = await appDePrueba(env);
    expect(() => ctx.services.audio.encolarVoz({ ...base, texto: " … " })).toThrow("Falta el texto");
    expect(() => ctx.services.audio.encolarVoz({ ...base, texto: "Hola", voz: "robot" })).toThrow("robot");
  });
});

describe("narración completa", () => {
  const partes = [
    { id: "e1", texto: "Tu mañana empieza tarde." }, { id: "e2", texto: "Prepara tu batido en un minuto." }, { id: "e3", texto: "Pídelo hoy por WhatsApp." },
  ];
  const narrar = async (decir: Parameters<typeof locutor>[1]) => {
    const s = await appDePrueba(env);
    const l = locutor(s.ctx, decir);
    s.ctx.services.audio.encolarNarracion({ ...base, partes });
    s.start();
    const r = await uno<ResultadoNarracion>(s.ctx);
    expect(r.partes.map((p) => p.id)).toEqual(["e1", "e2", "e3"]);
    r.partes.forEach((p, i) => exigirTiempos(partes[i]!.texto, p));
    return { ...l, r, s };
  };

  it("con el motor simulado corta un solo audio por los tiempos de sus palabras", async () => {
    const s = await appDePrueba(env);
    s.ctx.services.audio.encolarNarracion({ ...base, partes, motor: undefined });
    s.start();
    const r = await uno<ResultadoNarracion>(s.ctx);
    expect(r.modo).toBe("unica");
    r.partes.forEach((p, i) => exigirTiempos(partes[i]!.texto, p));
    // 14 palabras a 2,4 por segundo: nada se pierde ni se repite.
    expect(r.partes.reduce((n, p) => n + p.seconds, 0)).toBeCloseTo(14 / 2.4, 1);
  });

  it("sin tiempos, corta en las pausas claras", async () => {
    const { r, pedidos } = await narrar(() => ({ tramos: [-0.5, 1.5, -0.9, 1, -0.2, 1, -0.9, 1.8, -0.5] }));
    expect(pedidos).toHaveLength(1);
    expect(r.modo).toBe("unica");
    [1.7, 2.4, 2].forEach((d, i) => expect(r.partes[i]!.seconds).toBeCloseTo(d, 1));
  });

  it("si una escena tiene su propia pausa larga, corta donde el ritmo encaja", () => {
    // Medido en una narración real de Gemini 3.8 Flash TTS: la pausa tras «bolivianos.» dura casi lo mismo que las que separan escenas.
    const textos = ["¿Sales con frío y tu mate se enfría antes de llegar?", "Con SUMAQ, pones tus hierbas y agua caliente en casa.", "La infusión se hace sola mientras caminas.",
      "Su doble pared de acero mantiene el calor doce horas, y la tapa no derrama.", "Llévatelo a ciento ochenta y nueve bolivianos. Escríbenos por WhatsApp."];
    const casos: [habla: number, fin: number, silencios: [number, number][], cortes: number[]][] = [
      [0.2, 16.6, [[2.56, 3.08], [3.71, 3.81], [5.87, 6.32], [7.89, 8.4], [11.06, 11.28], [12.2, 12.8], [14.92, 15.39]], [2.82, 6.1, 8.15, 12.5]],
      // La coma de la cuarta escena también encaja por ritmo, pero su pausa es mucho más corta.
      [0.1, 18.4, [[1.26, 1.39], [3.21, 4.05], [4.58, 4.87], [6.6, 7.14], [9.25, 9.72], [12.44, 12.82], [13.86, 14.73], [17, 17.32]], [3.63, 6.87, 9.49, 14.3]],
      // Un chasquido parte en dos la pausa que sigue a la tercera.
      [0.22, 17.7, [[3.21, 3.8], [4.68, 4.88], [6.88, 7.32], [9.3, 9.5], [9.6, 9.74], [11.73, 11.85], [12.69, 12.97], [14.09, 14.6], [16.25, 16.64]], [3.51, 7.1, 9.52, 14.35]],
    ];
    for (const [inicio, fin, silencios, cortes] of casos) {
      const r = cortesPorSilencio(textos, { duracion: fin + 0.1, habla: { inicio, fin }, silencios: silencios.map(([a, b]) => ({ inicio: a, fin: b })) } as Onda);
      expect(r).toHaveLength(4);
      cortes.forEach((t, i) => expect(r![i]).toBeCloseTo(t, 1));
    }
  });

  // El trozo corto puede ser el final de la primera parte o el principio de la segunda.
  it("con pausas ambiguas pide una voz por parte", async () => {
    const { r, pedidos } = await narrar((p) => (p.prompt.includes("\n") ? { tramos: [1.5, -0.5, 0.3, -0.5, 1.9, -0.5, 1.5] } : { tramos: [1.5] }));
    expect(r.modo).toBe("partes");
    expect(pedidos.map((p) => p.prompt).slice(1).sort()).toEqual(partes.map((p) => p.texto).sort());
  });

  it("si el motor no llega a decirla entera, pide cada parte desde el principio, y eso es lo que se estima", async () => {
    const s = await appDePrueba(env);
    const { pedidos } = locutor(s.ctx, () => ({ tramos: [1.5] }), 7);
    const id = s.ctx.services.audio.encolarNarracion({ ...base, partes });
    expect(s.ctx.services.costos.prever([s.ctx.queue.get(id)!])).toMatchObject([{ minimo: 3, maximo: 3 }]);
    s.start();
    expect((await uno<ResultadoNarracion>(s.ctx)).modo).toBe("partes");
    expect(pedidos.map((p) => p.prompt).sort()).toEqual(partes.map((p) => p.texto).sort());
  });

  it("si cabe en lo que da el motor, sigue siendo un solo audio", async () => {
    const s = await appDePrueba(env);
    const { pedidos } = locutor(s.ctx, () => ({ tramos: [-0.5, 1.5, -0.9, 1, -0.2, 1, -0.9, 1.8, -0.5] }), 15);
    s.ctx.services.audio.encolarNarracion({ ...base, partes });
    s.start();
    expect((await uno<ResultadoNarracion>(s.ctx)).modo).toBe("unica");
    expect(pedidos).toHaveLength(1);
  });

  it("corta en la pausa entre las dos escenas, no en otra más larga que esté cerca", async () => {
    const w = (text: string, start: number, end: number) => ({ text, start, end });
    const s = await appDePrueba(env);
    // «fácil, [0,7 s] ya. [0,5 s] Pruébala»
    locutor(s.ctx, () => ({ tramos: [1, -0.7, 0.25, -0.5, 1], words: [w("Es", 0, 0.4), w("fácil,", 0.4, 1), w("ya.", 1.7, 1.95), w("Pruébala", 2.45, 3), w("hoy.", 3, 3.45)] }));
    s.ctx.services.audio.encolarNarracion({ ...base, partes: [{ id: "a", texto: "Es fácil, ya." }, { id: "b", texto: "Pruébala hoy." }] });
    s.start();
    const { partes: [a, b] } = await uno<ResultadoNarracion>(s.ctx);
    expect(a!.seconds).toBeCloseTo(2.05, 1);
    expect(b!.seconds).toBeCloseTo(1.1, 1);
    expect(b!.words[0]!.start).toBeCloseTo(0.1, 1);
  });

  it("tras un fallo final, Reintentar pide solo la parte que falta", async () => {
    const s = await appDePrueba(env);
    let falla = true;
    const { pedidos } = locutor(s.ctx, (p) =>
      p.prompt.includes("\n") ? { tramos: [5] } : p.prompt.startsWith("Pídelo") && falla ? { error: "sin cupo" } : { tramos: [1.5] });
    const { audio } = s.ctx.services;
    const id = audio.encolarNarracion({ ...base, partes });
    s.start();
    expect((await s.ctx.queue.idle("g"))[0]).toMatchObject({ status: "fallido", state: null });
    falla = false;
    const antes = pedidos.length;
    s.ctx.queue.retry(id);
    const r = await uno<ResultadoNarracion>(s.ctx);
    expect(r.partes.map((p) => p.id)).toEqual(["e1", "e2", "e3"]);
    expect(pedidos.slice(antes).map((p) => p.prompt)).toEqual([partes[2]!.texto]);

    // Con otro texto no se reutiliza nada, aunque la clave sea la misma.
    expect(audio.encolarNarracion({ ...base, partes })).toBe(id);
    const otro = audio.encolarNarracion({ ...base, partes: [{ id: "e1", texto: "Texto nuevo." }, ...partes.slice(1)] });
    expect(otro).not.toBe(id);
    await s.ctx.queue.idle("g");
    expect(pedidos.map((p) => p.prompt)).toContain("Texto nuevo.");
  });

  it("no se fía de tiempos que cortarían en medio de una frase", async () => {
    // Cada palabra dura lo mismo según el motor, pero las pausas reales están en otro sitio.
    const words = partes.flatMap((p) => p.texto.split(" ")).map((text, i) => ({ text, start: i * 0.4, end: (i + 1) * 0.4 }));
    const { r, pedidos } = await narrar((p) => (p.prompt.includes("\n") ? { tramos: [0.6, -0.4, 3.6, -0.4, 0.6], words } : { tramos: [1.5] }));
    expect(r.modo).toBe("partes");
    expect(pedidos).toHaveLength(4);
  });

  it("al reintentar solo repite la parte que falló", async () => {
    const { r, pedidos } = await narrar((p, vez) => {
      if (p.prompt.includes("\n")) return { tramos: [5] };
      if (vez === 3) return { error: "sin cupo" };
      return { tramos: [1.5] };
    });
    expect(r.modo).toBe("partes");
    expect(pedidos).toHaveLength(5);
  });
});

describe("fidelidad al guion", () => {
  const texto = "¿Cansado de batir a mano? Con Licuamás preparas tu batido por S/ 89.50 y carga por USB. Pide la tuya hoy.";
  const dicho = (t: string) => t.split(" ").map((text) => ({ text }));
  it.each([
    ["igual", "cansado de batir a mano con licuamas preparas tu batido por s/ 89.50 y carga por usb pide la tuya hoy"],
    ["cifras, moneda y siglas leídas", "Cansado de batir a mano con licúa más preparas tu batido por ochenta y nueve soles con cincuenta céntimos y carga por u ese be pide la tuya hoy"],
    ["deslices", "Cansados de batir a mano con lico más prepara tu batido por 89.50 soles y carga por USB. Pide la suya hoy"],
    ["sin palabras", ""],
  ])("tolera: %s", (_, d) => expect(contradice(texto, d ? dicho(d) : [])).toBe(false));
  it("tolera cifras escritas en letras y transcritas en números", () =>
    expect(contradice("Llévatela por ciento veintinueve soles hoy", dicho("Llévatela por 129 soles hoy"))).toBe(false));
  it.each([
    ["una introducción", `Claro, aquí tienes el audio que me pediste. ${texto}`],
    ["una introducción corta", `Claro, aquí tienes: ${texto}`],
    ["una escena cambiada por una negativa", "¿Cansado de batir a mano? Lo siento, no puedo ayudar con esa parte de la petición. Pide la tuya hoy."],
    ["una frase que falta al final", "¿Cansado de batir a mano? Con Licuamás preparas tu batido por S/ 89.50 y carga por USB."],
    ["una frase que falta al principio", "Con Licuamás preparas tu batido por S/ 89.50 y carga por USB. Pide la tuya hoy."],
    ["otro texto", "Hoy hablaremos de la historia de los trenes en la región"],
  ])("rechaza %s", (_, d) => expect(contradice(texto, dicho(d))).toBe(true));

  it("pide de nuevo la voz que dice otra cosa", async () => {
    const s = await appDePrueba(env);
    const { pedidos } = locutor(s.ctx, (p, vez) => {
      const t = (vez === 1 ? "Claro, aquí tienes el audio que pediste. " : "") + p.prompt;
      return { tramos: [3], words: estimarTiempos(t, 0, 3) };
    });
    s.ctx.services.audio.encolarVoz({ ...base, texto: "Prepara tu batido donde quieras." });
    s.start();
    exigirTiempos("Prepara tu batido donde quieras.", await uno<AudioVoz>(s.ctx));
    expect(pedidos).toHaveLength(2);
  });
});

describe("volumen", () => {
  it.each([
    ["una voz baja", 0.02, [1, -0.3, 1.5, -0.4, 2]], ["un audio corto", 0.9, [0.8]],
  ])("deja %s a ±1 LUFS del objetivo", async (_, amplitud, tramos) => {
    const ruta = await sonido(join(dir, `vol-${amplitud}.wav`), tramos, amplitud);
    for (const lufs of [-14, -20]) {
      const salida = join(dir, `vol-${amplitud}${lufs}.m4a`);
      expect(await normalizarArchivo(ruta, salida, { lufs })).toBe(true);
      expect(Math.abs((await volumen(salida)) - lufs)).toBeLessThanOrEqual(1);
    }
  });

  it("también con picos altos, y conserva la imagen de un video", async () => {
    const ruta = join(dir, "picos.mp4");
    await ffmpeg("-f", "lavfi", "-i", "color=s=64x64:r=10:d=4", "-f", "lavfi", "-i", "aevalsrc='0.95*sin(2*PI*200*t)*lt(mod(t,0.5),0.02)+0.02*sin(2*PI*400*t)':s=48000:d=4", ruta);
    const { ctx } = await appDePrueba(env);
    const key = ctx.storage.nuevaClave("mp4");
    await ctx.storage.put(key, { path: ruta }, "video/mp4");
    const nueva = await ctx.services.audio.normalizar(key);
    const local = await ctx.storage.local(nueva);
    expect(Math.abs((await volumen(local)) + 14)).toBeLessThanOrEqual(1);
    const { stdout } = await correr("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", local]);
    expect(stdout.trim().split("\n")).toEqual(["video", "audio"]);
  });

  it("no toca un archivo en silencio", async () => {
    expect(await normalizarArchivo(await sonido(join(dir, "mudo.wav"), [-1]), join(dir, "mudo.m4a"))).toBe(false);
  });
});

describe("música", () => {
  beforeAll(() => { mkdirSync(join(dir, "musica")); });

  it("funciona sin ninguna pista", async () => {
    const s = await appDePrueba(env);
    expect(await (await s.app.request("/api/musica")).json()).toEqual([]);
    expect(await s.ctx.services.audio.musicaDeFondo(undefined)).toBeNull();
    await expect(s.ctx.services.audio.musicaDeFondo("no-existe")).rejects.toThrow("no-existe");
  });

  it("ofrece los archivos de la carpeta y los subidos", async () => {
    const s = await appDePrueba(env);
    const carpeta = join(dir, "musica");
    await sonido(join(carpeta, "Canción_alegre.wav"), [0.3]);
    writeFileSync(join(carpeta, "README.md"), "x");
    const m = crearMusica(s.ctx, carpeta);
    expect(m.listar()).toEqual([{ id: "cancion-alegre", nombre: "Canción alegre", origen: "carpeta" }]);
    const key = (await m.deFondo("cancion-alegre"))!;
    expect(await m.deFondo("cancion-alegre")).toBe(key);
    expect((await analizar(await s.ctx.storage.local(key))).duracion).toBeCloseTo(0.3, 1);

    expect((await s.json("/api/musica", { key: "nada.mp3", nombre: "Nada" })).status).toBe(400);
    await s.ctx.storage.put("falso.mp3", Buffer.from("esto no es audio"), "audio/mpeg");
    expect((await s.json("/api/musica", { key: "falso.mp3", nombre: "Falso" })).status).toBe(400);
    await expect(s.ctx.services.audio.musicaDeFondo("falso.mp3")).rejects.toThrow("falso.mp3");
    expect((await s.json("/api/musica", { key, nombre: "Mi fondo" })).status).toBe(201);
    expect(await (await s.app.request("/api/musica")).json()).toEqual([{ id: key, nombre: "Mi fondo", origen: "subida" }]);
    expect(await s.ctx.services.audio.musicaDeFondo(key)).toBe(key);
  });

  it("la crea el motor si sabe; si falla, el video sigue sin música", async () => {
    const s = await appDePrueba(env);
    locutor(s.ctx, () => "espera");
    const { audio } = s.ctx.services;
    const pedido = { groupId: "g", segundos: 2 };
    // Con un motor sin música la hace el de por defecto; sin nadie que sepa, no se encola.
    const solo = await appDePrueba({ ...env, MOTOR: "locutor" });
    locutor(solo.ctx, () => "espera");
    expect(solo.ctx.services.audio.encolarMusica({ ...pedido, clave: "x", descripcion: "Alegre" })).toBeNull();
    audio.encolarMusica({ ...pedido, clave: "a", descripcion: "Alegre" });
    audio.encolarMusica({ ...pedido, clave: "b", descripcion: "Alegre [[fallo]]" });
    s.start();
    const [a, b] = await s.ctx.queue.idle("g");
    expect(a.result).toMatchObject({ key: expect.stringMatching(/\.mp3$/), seconds: expect.closeTo(2, 0) });
    expect(b).toMatchObject({ status: "listo", result: null });
  });
});
