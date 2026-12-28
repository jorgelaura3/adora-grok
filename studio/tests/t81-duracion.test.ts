import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { cortesPorSilencio } from "../src/server/audio/cortes.ts";
import type { Onda } from "../src/server/audio/sonido.ts";
import { pesoTexto } from "../src/server/audio/texto.ts";
import { MODELOS, type ModeloMusica } from "../src/server/engines/runware/modelos.ts";
import { avisosDeDuracion, escenasPara, medidaPropia, palabrasPorEscena, rangoDe } from "../src/server/script/duracion.ts";
import { promptGuion } from "../src/server/script/prompts.ts";
import { dividirTexto, repartirMomentos } from "../src/server/script/reparto.ts";
import type { EstimacionPedido, VistaVideo } from "../src/server/v1/tipos.ts";
import { grupoDe } from "../src/server/v2/avatar/servicio.ts";
import { medidas } from "../src/server/v2/projects/medidas.ts";
import { medidasDe } from "../src/server/v2/trend/referencia.ts";
import type { Formato } from "../src/shared/catalog.ts";
import type { PedidoMotor } from "../src/shared/engine.ts";
import { Brief, DURACION, Guion, MAX_ESCENAS, MAX_GUION_PROPIO } from "../src/shared/schemas.ts";
import { appDePrueba } from "./helpers.ts";

const brief = { marca: "Licuamás", queVende: "Licuadora portátil", publico: "Personas apuradas", dolor: "Salen sin desayunar", oferta: "Envío gratis", pais: "PE" as const };
const RAPIDO = { ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320" };
const dura = (ruta: string) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", ruta], { encoding: "utf8" }));
const segundos = Array.from({ length: DURACION.max - DURACION.min + 1 }, (_, i) => i + DURACION.min);

describe("cuántas escenas salen", () => {
  it.each(["narrador", "dialogo", "cancion"] as const)("%s: cualquier duración admitida se llena sin escenas eternas", (tipo) => {
    for (const s of segundos.filter((x) => x >= rangoDe(tipo).min)) {
      const { clips, segundosPorEscena } = medidaPropia(s, tipo), { min, max } = palabrasPorEscena(segundosPorEscena, tipo);
      expect(clips).toBeLessThanOrEqual(35);
      expect(clips).toBeGreaterThanOrEqual(2);
      expect(segundosPorEscena).toBeLessThanOrEqual(5);
      expect(min).toBeGreaterThan(3);
      // Lo que se le pide al guionista ya no se debe marcar como corto ni largo.
      for (const n of [min, max]) {
        const voz = Array(n).fill("hola").join(" "), cierre = Array(tipo === "cancion" ? 9 : 12).fill("hola").join(" ");
        const g = Guion.parse({ titulo: "t", escenas: Array.from({ length: clips }, (_, i) => ({ numero: i + 1, objetivo: "producto", tipo, voz, queSeVe: "x" })), cierre: { titular: "t", llamado: "l", voz: cierre }, copy: { titulo: "", textoPrincipal: "" } });
        expect(avisosDeDuracion(g, s)).toEqual([]);
      }
    }
  });

  it("«Paso a paso»: dentro de lo sugerido, las mismas medidas de siempre; fuera, las que hagan falta", async () => {
    const { formatos } = (await appDePrueba()).ctx.services.catalogo.todo;
    const deAntes = ({ segundosPorEscena: [min, max] }: Formato, d: number) => {
      const clips = Math.min(15, Math.max(3, Math.round((d - 5) / ((min + max) / 2))));
      return { clips, segundosPorEscena: Math.min(max, Math.max(min, Math.round(((d - 5) / clips) * 10) / 10)) };
    };
    for (const f of formatos) for (const d of segundos) {
      const m = medidas(f, d);
      if (d >= f.duracion[0] && d <= f.duracion[1]) { expect(m).toEqual(deAntes(f, d)); continue; }
      expect(m.clips).toBeLessThanOrEqual(MAX_ESCENAS);
      expect(m.segundosPorEscena).toBeLessThanOrEqual(f.segundosPorEscena[1]);
      expect(Math.abs(m.clips * (m.segundosPorEscena + 0.5) + 5 - d) / d).toBeLessThan(0.15);
    }
    const trend = formatos.find((f) => f.id === "trend")!;
    expect(medidasDe(4, trend, 180)).toEqual({ clips: 35, segundosPorEscena: 5 });
    expect(medidasDe(4, trend, 20)).toEqual({ clips: 4, segundosPorEscena: 3.8 });
  });

  it("un texto propio de 3 minutos se reparte en más escenas; uno corto, como siempre", () => {
    expect([8, 40, 60, 75].map((s) => escenasPara(s, Math.ceil))).toEqual([2, 10, 15, 15]);
    const texto = Array.from({ length: 72 }, (_, i) => `Esta frase número ${i} tiene seis palabras.`).join(" ");
    const partes = dividirTexto(texto, escenasPara(180, Math.ceil));
    expect(partes).toHaveLength(35);
    expect(partes.join(" ")).toBe(texto);
    expect(dividirTexto(Array(20).fill("Un párrafo.").join("\n\n"), 6)).toHaveLength(15);
  });

  it("el rango de lo cantado cabe en lo que hace el modelo de música", () => {
    const { segundos: s, maxLetra } = MODELOS.find((m): m is ModeloMusica => m.kind === "music")!, { min, max } = rangoDe("cancion");
    expect([s.min <= min, s.max >= max, maxLetra >= MAX_GUION_PROPIO]).toEqual([true, true, true]);
    expect(MODELOS.filter((m) => m.kind === "voice").every((m) => m.maxPrompt >= MAX_GUION_PROPIO + 200)).toBe(true);
  });

  it("al guionista se le pide un mínimo solo si la persona eligió la duración", async () => {
    const { catalogo } = (await appDePrueba()).ctx.services, tematica = catalogo.tematica("mecanismo-3d");
    const pedir = (escenas: number, duracion?: number) => promptGuion({ brief: Brief.parse(brief), pais: catalogo.pais("PE"), llamado: "Escríbenos" },
      { tematica, momentos: repartirMomentos(tematica.estructura, escenas), segundos: 5, duracion });
    expect(pedir(6)).toContain("como MÁXIMO 12 palabras. `cierre.voz` tiene como máximo 12. Cuenta");
    expect(pedir(6)).not.toContain("Varias escenas seguidas");
    expect(pedir(35, 180)).toContain("entre 11 y 12 palabras");
    expect(pedir(35, 180)).toContain("de 385 a 420 palabras");
    expect(pedir(35, 180)).toContain("Varias escenas seguidas comparten momento");
  });

  it("una narración de 36 partes se corta por sus pausas, sin pedir cada parte aparte", () => {
    const partes = Array.from({ length: 36 }, (_, i) => `Esta es la parte ${i % 7} de una narración ${i % 3 ? "bastante larga y pausada" : "larga"} para tu negocio.`);
    let t = 0.2;
    const silencios = [{ inicio: 0, fin: 0.2 }], reales: number[] = [];
    partes.forEach((p, i) => {
      t += pesoTexto(p) / (i % 2 ? 12 : 14);
      if (i < partes.length - 1) { silencios.push({ inicio: t, fin: t + 0.9 }); reales.push(t + 0.45); t += 0.9; }
    });
    const onda: Onda = { duracion: t + 0.2, habla: { inicio: 0.2, fin: t }, silencios };
    cortesPorSilencio(partes, onda)!.forEach((c, i) => expect(c).toBeCloseTo(reales[i]!, 3));
  });
});

describe("«Crear video» con una duración escrita", () => {
  it.each([
    ["mecanismo-3d", 10], ["mecanismo-3d", 180], ["entrevista-callejera", 10], ["entrevista-callejera", 180], ["musical", 30], ["musical", 180],
  ] as const)("%s de %i s dura eso, con 15 %% de margen", async (tematica, pedidos) => {
    const s = await appDePrueba(RAPIDO);
    s.start();
    const { videos, error } = await (await s.json("/api/videos", { brief, carrito: [{ tematica, segundos: pedidos }] })).json() as any;
    expect(error).toBeUndefined();
    await s.ctx.queue.idle(videos[0].id, 200_000);
    const v = await (await s.app.request(`/api/videos/${videos[0].id}`)).json() as VistaVideo;
    expect([v.estado, v.avisos]).toEqual(["completado", []]);
    expect(v.guion!.escenas).toHaveLength(medidaPropia(pedidos, v.guion!.escenas[0]!.tipo).clips);
    const real = dura(await s.ctx.storage.local(v.videoKey!));
    expect(Math.abs(real - pedidos) / pedidos).toBeLessThan(0.15);
  }, 240_000);

  it("con borrador animado, 180 s se monta, se aprueba y termina en lo mismo", async () => {
    const s = await appDePrueba(RAPIDO);
    s.start();
    const { videos: [{ id }] } = await (await s.json("/api/videos", { brief, carrito: [{ tematica: "mecanismo-3d", segundos: 180 }], boceto: true })).json() as any;
    const ver = async () => await (await s.app.request(`/api/videos/${id}`)).json() as VistaVideo;
    await expect.poll(async () => { const v = await ver(); return v.error ?? v.estado; }, { timeout: 100_000 }).toBe("por_aprobar");
    const { boceto } = await ver();
    const dibujado = dura(await s.ctx.storage.local(boceto!.key));
    expect(Math.abs(dibujado - 180) / 180).toBeLessThan(0.15);
    expect((await s.json(`/api/videos/${id}/aprobar`, {})).status).toBe(200);
    await s.ctx.queue.idle(id, 200_000);
    const v = await ver(), real = dura(await s.ctx.storage.local(v.videoKey!));
    expect(v.estado).toBe("completado");
    expect(Math.abs(real - dibujado)).toBeLessThan(1);
  }, 300_000);

  it("rechaza antes de gastar lo que no puede salir, y lo explica", async () => {
    const s = await appDePrueba(), largo = Array(440).fill("hola").join(" ");
    const crear = async (item: object) => { const r = await s.json("/api/videos", { brief, carrito: [item] }); return [r.status, ((await r.json()) as any).error] as const; };
    for (const segundos of [9, 181, 12.5]) expect((await crear({ tematica: "mecanismo-3d", segundos }))[0]).toBe(400);
    expect(await crear({ tematica: "musical", segundos: 20 })).toEqual([400, "«Anuncio con coro» puede durar entre 30 y 180 segundos, porque una canción más corta no se puede crear."]);
    expect(await crear({ tematica: "mecanismo-3d", guionPropio: largo })).toEqual([400, expect.stringContaining("tu texto dura unos 183 segundos y un video llega a 180")]);
    expect((await crear({ tematica: "mecanismo-3d", guionPropio: "Hola a todos.", segundos: 30 }))[1]).toContain("la duración sale de lo que escribiste");
    expect((await crear({ tematica: "clonar", segundos: 30, referencia: "x.json" }))[1]).toContain("no se puede elegir otra duración");
    expect(s.ctx.db.prepare("SELECT COUNT(*) AS n FROM videos").get()).toEqual({ n: 0 });
  });

  it("si el motor no canta tanto, lo dice antes de escribir el guion", async () => {
    const s = await appDePrueba({ MOTOR: "corto" }), mock = s.ctx.engines.list().find((m) => m.id === "mock")!;
    s.ctx.engines.register({ ...mock, id: "corto", nombre: "Corto", segundosAudio: 60 });
    const pedir = async (segundos: number) => (await s.json("/api/videos", { brief, carrito: [{ tematica: "musical", segundos }] }));
    expect((await pedir(40)).status).toBe(201);
    const r = await pedir(180);
    expect([r.status, ((await r.json()) as any).error]).toEqual([400, expect.stringContaining("canciones de hasta 60 segundos")]);
  });

  it("un guion corto se pide corregir una vez y, si sigue corto, sale con su aviso", async () => {
    const s = await appDePrueba({ ...RAPIDO, MOTOR: "breve" }), mock = s.ctx.engines.list().find((m) => m.id === "mock")!, pedidos: PedidoMotor[] = [];
    // Sin la indicación del largo, el simulado escribe frases de siete palabras.
    const breve = (p: PedidoMotor) => (p.kind === "text" ? { ...p, prompt: p.prompt.replace(/tiene entre \d+ y \d+ palabras/, "") } : p);
    s.ctx.engines.register({ ...mock, id: "breve", start: (p, signal) => { pedidos.push(p); return mock.start(breve(p), signal); } });
    const { guion, avisos } = await s.ctx.services.guion.escribirGuion({ brief: Brief.parse(brief), tematica: "mecanismo-3d", ...medidaPropia(60, "narrador"), duracion: 60 }, { motor: "breve" });
    expect(guion.escenas).toHaveLength(14);
    expect(pedidos).toHaveLength(2);
    expect(pedidos[1]!.prompt).toContain("- Duración: con este texto el video dura");
    expect(avisos).toContainEqual(expect.stringMatching(/^Duración: .* pediste 60 s\.$/));
  });

  it("el precio sigue a la duración, también en los textos y la voz", async () => {
    const s = await appDePrueba({ MOTOR: "modelos", RUNWARE_API_KEY: "clave-de-prueba" });
    const cotizar = async (item: object, extra: object = {}) => {
      const r = await s.json("/api/costos/videos", { brief: { ...brief, ...extra }, carrito: [{ tematica: "mecanismo-3d", ...item }] });
      expect(r.status).toBe(200);
      return await r.json() as EstimacionPedido;
    };
    const de = (e: EstimacionPedido, tipo: string) => e.desglose.filter((f) => f.tipo === tipo).reduce((n, f) => n + f.usd!.minimo, 0);
    const [corto, largo] = [await cotizar({ segundos: 10 }), await cotizar({ segundos: 180 })];
    expect(de(largo, "video") / de(corto, "video")).toBeGreaterThan(20);
    // 180 s a 0,02184 USD, sin contar la tarjeta final.
    expect(de(largo, "video")).toBeCloseTo(175 * 0.02184, 2);
    expect(de(largo, "voice") / de(corto, "voice")).toBeGreaterThan(8);
    expect(de(largo, "text")).toBeGreaterThan(de(corto, "text"));
    // Una duración de siempre, escrita a mano, cuesta lo mismo que elegida.
    expect((await cotizar({ segundos: 29 })).calidades).toEqual((await cotizar({ clips: 6 })).calidades);
    // El diseño del cierre se paga una sola vez, dure lo que dure.
    const cierre = { instrucciones: "Fondo verde con el botón grande" }, pedidos = (e: EstimacionPedido) => e.desglose.filter((f) => f.tipo === "text").reduce((n, f) => n + f.pedidos.minimo, 0);
    const [cortoCierre, largoCierre] = [await cotizar({ segundos: 10 }, { cierre }), await cotizar({ segundos: 180 }, { cierre })];
    expect([pedidos(cortoCierre) - pedidos(corto), pedidos(largoCierre) - pedidos(largo)]).toEqual([1, 1]);
    expect(de(largoCierre, "text") - de(largo, "text")).toBeCloseTo(de(cortoCierre, "text") - de(corto, "text"), 5);
    // Cada calidad del mismo pedido sigue teniendo su precio.
    expect(largo.calidades.find((c) => c.id === "1080p")!.usd!.minimo).toBeGreaterThan(largo.calidades.find((c) => c.id === "720p")!.usd!.minimo * 1.2);
  });
});

it.each([["producto-solo", 180], ["ugc-sin-producto", 10], ["ugc-sin-producto", 180], ["explicado", 180]] as const)("«Paso a paso»: %s de %i s dura eso", async (formato, duracion) => {
  const s = await appDePrueba(RAPIDO), { proyectos, avatares, catalogo } = s.ctx.services;
  s.start();
  const f = catalogo.formato(formato);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=green:s=64x64", "-frames:v", "1", `${s.dir}/foto.png`]);
  await s.ctx.storage.put("foto.png", { path: `${s.dir}/foto.png` }, "image/png");
  const { id } = proyectos.crear({ datos: { formato, duracion, brief: { ...brief, fotosProducto: f.archivo?.min ? ["foto.png"] : [] } } });
  const ver = (paso: string) => proyectos.ver(id).pasos.find((x) => x.id === paso)!;
  for (const { id: paso } of proyectos.ver(id).pasos) {
    if (paso === "avatar") {
      const p = await avatares.crear({ descripcion: "Mujer de 30 años", motor: "mock" });
      await s.ctx.queue.idle(grupoDe(p.id));
      avatares.elegir(p.id, avatares.obtener(p.id).recomendada!);
      await s.ctx.queue.idle(grupoDe(p.id));
      proyectos.editar(id, "avatar", { version: ver(paso).version, cambio: { personas: [{ etiqueta: "A", avatarId: p.id }] } });
    } else if (paso !== "datos") {
      proyectos.ejecutar(id, paso, { parametros: {} });
      await s.ctx.queue.idle(id, 200_000);
      expect(ver(paso).error).toBeNull();
    }
    if (paso === "angulos") proyectos.editar(id, paso, { version: ver(paso).version, cambio: { elegidos: [proyectos.leer(id, "angulos")!.propuestos[0]!.id] } });
    if (paso !== "produccion") await proyectos.aprobar(id, paso, { version: ver(paso).version, aceptarAvisos: true });
  }
  expect(proyectos.leer(id, "guiones")!.guiones[0]!.avisos).toEqual([]);
  const real = dura(await s.ctx.storage.local(proyectos.leer(id, "produccion")!.videos[0]!.versiones[0]!.key));
  expect(Math.abs(real - duracion) / duracion).toBeLessThan(0.15);
}, 240_000);
