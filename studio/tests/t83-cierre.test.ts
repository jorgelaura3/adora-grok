import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TAREA_CIERRE } from "../src/server/cierre/prompt.ts";
import { componer, dibujarDiseno, dibujarPantalla, DisenoCierre, textosPedidos } from "../src/server/montage/diseno.ts";
import { TAREA_REVISION } from "../src/server/review/imagen.ts";
import type { VistaVideo } from "../src/server/v1/tipos.ts";
import { grupoDe } from "../src/server/v2/avatar/servicio.ts";
import type { VistaProduccion } from "../src/server/v2/production/tipos.ts";
import type { Motor, PedidoMotor } from "../src/shared/engine.ts";
import { Guion } from "../src/shared/schemas.ts";
import { combinar } from "../src/web/v1/borrador.ts";
import { appDePrueba } from "./helpers.ts";

const carpetas: string[] = [];
afterEach(() => { for (const d of carpetas.splice(0)) rmSync(d, { recursive: true, force: true }); });
const carpeta = () => { const d = mkdtempSync(join(tmpdir(), "t83-")); carpetas.push(d); return d; };
const ff = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
/** Color de un punto (en % del cuadro) de una imagen o del último instante de un video. */
function punto(ruta: string, x: number, y: number): number[] {
  const fin = ruta.endsWith(".png") ? [] : ["-sseof", "-0.2"];
  return [...execFileSync("ffmpeg", ["-v", "error", ...fin, "-i", ruta, "-frames:v", "1", "-vf", `crop=2:2:iw*${x / 100}:ih*${y / 100},scale=1:1,format=rgb24`, "-f", "rawvideo", "-"])];
}
const parecido = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 30);

const bloque = (que: string, x: number, y: number, ancho: number, alto: number, color: string, extra: object = {}) =>
  ({ que, texto: "", x, y, ancho, alto, alinear: "centro", tamano: 7, peso: "fuerte", mayusculas: false, color, giro: 0, icono: "ninguno", placa: null, ...extra });
const disenar = (bloques: object[], colores = ["#ffffff"]) => DisenoCierre.parse({
  fondo: { tipo: "liso", colores, angulo: 0, escena: "", velo: { color: "#000000", opacidad: 0 }, patron: "ninguno", colorPatron: "#ffffff" }, formas: [], bloques,
});
const textos = {
  marca: "Panadería y Pastelería Artesanal La Espiga de Oro", titular: "Electroencefalografistas y desayunos para toda la familia",
  oferta: "Lleva tres cajas de galletas surtidas y te regalamos una más, con envío gratis en toda la ciudad de lunes a sábado, pagando con cualquier tarjeta o billetera digital hasta agotar existencias",
  detalle: "Horneado cada mañana con mantequilla de verdad", llamado: "Reserva tu caja por WhatsApp antes del sábado", precio: "Desde S/ 1,299.90", destino: "whatsapp" as const,
};

describe("el diseño", () => {
  const malo = disenar([
    bloque("titular", -20, 0, 130, 20, "#fafafa"), bloque("oferta", 30, 10, 50, 5, "#eeeeee"), bloque("foto", 0, 5, 100, 60, "#000000"),
    bloque("detalle", 0, 90, 20, 1, "#ffff00"), bloque("extra", 10, 10, 50, 5, "#000000", { texto: "50 % de descuento" }), bloque("extra", 10, 40, 50, 5, "#000000", { texto: "Solo hoy" }),
  ]);

  it("queda en la zona que se ve, sin encimarse, con botón y sin textos que nadie pidió", () => {
    const W = 1080, puestos = componer(malo, textos, { W, foto: true, pedidos: ["Solo hoy"] });
    expect(puestos.map((p) => p.b.que).sort()).toEqual(["boton", "detalle", "extra", "foto", "oferta", "titular"]);
    expect(puestos.find((p) => p.b.que === "extra")!.texto).toBe("Solo hoy");
    for (const [i, p] of puestos.entries()) {
      expect(p.x).toBeGreaterThanOrEqual(W * 0.08 - 1);
      expect(p.x + p.w).toBeLessThanOrEqual(W * 0.92 + 1);
      expect(p.y).toBeGreaterThanOrEqual(191);
      expect(p.y + p.h).toBeLessThanOrEqual(1537);
      for (const q of puestos.slice(i + 1)) {
        const x = Math.min(p.x + p.w, q.x + q.w) - Math.max(p.x, q.x), y = Math.min(p.y + p.h, q.y + q.h) - Math.max(p.y, q.y);
        expect(x > 1 && y > 1, `${p.b.que} sobre ${q.b.que}`).toBe(false);
      }
    }
  });

  it("un texto blanco sobre blanco se corrige para que se lea", async () => {
    const dir = carpeta(), salida = join(dir, "s.png");
    await dibujarDiseno({ diseno: disenar([bloque("titular", 8, 20, 84, 20, "#ffffff")]), textos, lienzo: { ancho: 270, alto: 480 }, dir, salida });
    const gris = execFileSync("ffmpeg", ["-v", "error", "-i", salida, "-vf", "crop=iw:ih*0.2:0:ih*0.2,format=gray", "-f", "rawvideo", "-"]);
    expect(Math.min(...gris)).toBeLessThan(60);
  });

  it("la imagen tal cual sale entera y sin deformar, también si es apaisada", async () => {
    const dir = carpeta(), imagen = join(dir, "a.png"), salida = join(dir, "s.png");
    ff("-f", "lavfi", "-i", "color=red:s=200x100", "-f", "lavfi", "-i", "color=blue:s=200x100", "-filter_complex", "hstack", "-frames:v", "1", imagen);
    await dibujarPantalla({ imagen, lienzo: { ancho: 360, alto: 640 }, dir, salida });
    // 4:1 a lo ancho: 90 de alto, centrada.
    expect(parecido(punto(salida, 2, 50), [254, 0, 0])).toBe(true);
    expect(parecido(punto(salida, 97, 50), [0, 0, 254])).toBe(true);
    expect(parecido(punto(salida, 2, 44), [254, 0, 0])).toBe(true);
  });

  it("lee lo que se pidió entre comillas", () => expect(textosPedidos("Arriba «Solo hoy» y abajo \"Envío gratis\"")).toEqual(["Solo hoy", "Envío gratis"]));
  it("un borrador de antes se abre sin cierre", () => expect(combinar({ marca: "A" }).cierre).toEqual({ boton: "", instrucciones: "", imagen: null, usoImagen: "referencia" }));
});

const env = { ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5", VIDEO_SALIDA: "180x320", MOTOR: "espia" };
const esDiseno = (p: PedidoMotor) => p.kind === "text" && p.prompt.startsWith(TAREA_CIERRE);
const ROJO = [179, 0, 27], VERDE = [0, 128, 0];

async function abrir() {
  const s = await appDePrueba(env), mock = s.ctx.engines.list().find((m) => m.id === "mock")!;
  const espia = { pedidos: [] as PedidoMotor[], fallar: (_: PedidoMotor) => false };
  s.ctx.engines.register({
    ...mock, id: "espia", nombre: "Espía",
    async start(p, signal) { espia.pedidos.push(p); return espia.fallar(p) ? { externalId: "roto" } : mock.start(p, signal); },
    async poll(id, p) { return id === "roto" ? { status: "failed", error: "fallo de prueba", retryable: false } : mock.poll(id, p); },
  } satisfies Motor);
  const ruta = join(carpeta(), "foto.png");
  ff("-f", "lavfi", "-i", "color=c=green:s=90x160", "-frames:v", "1", ruta);
  await s.ctx.storage.put("cierre.png", { path: ruta }, "image/png");
  s.start();
  const pedir = async (camino: string, body?: unknown, method = "POST") => {
    const r = body === undefined ? await s.app.request(`/api/${camino}`) : await s.json(`/api/${camino}`, body, method);
    return { status: r.status, cuerpo: await r.json() as any };
  };
  /** Lo pedido sin contar las revisiones de imagen. */
  const tipos = () => espia.pedidos.filter((p) => !(p.kind === "text" && p.prompt.startsWith(TAREA_REVISION))).map((p) => (esDiseno(p) ? "diseno" : p.kind));
  return { ...s, espia, pedir, tipos };
}
type S = Awaited<ReturnType<typeof abrir>>;
const cierre = (extra: object) => ({ boton: "", instrucciones: "", usoImagen: "referencia", ...extra });
const brief = { marca: "Licuamás", queVende: "Licuadora portátil", publico: "Personas apuradas", dolor: "Salen sin desayunar", oferta: "Envío gratis", pais: "PE" };
const pedido = (c?: object, item: object = {}) => ({ brief: { ...brief, ...(c && { cierre: c }) }, carrito: [{ tematica: "mecanismo-3d", clips: 3, ...item }] });

describe("Crear video", () => {
  const crear = async (s: S, c?: object, item?: object) => {
    const r = await s.pedir("videos", pedido(c, item));
    expect([r.status, r.cuerpo.error]).toEqual([201, undefined]);
    return Promise.all(r.cuerpo.videos.map((v: { id: string }) => terminar(s, v.id))) as Promise<VistaVideo[]>;
  };
  const terminar = async (s: S, id: string) => {
    await s.ctx.queue.idle(id);
    const v = (await s.pedir(`videos/${id}`)).cuerpo as VistaVideo;
    expect([v.estado, v.error]).toEqual(["completado", undefined]);
    return v;
  };
  const final = async (s: S, v: VistaVideo, x = 3, y = 97) => punto(await s.ctx.storage.local(v.videoKey!), x, y);
  const estimar = async (s: S, c?: object, item?: object) => {
    const r = await s.pedir("costos/videos", pedido(c, item));
    expect(r.status).toBe(200);
    return r.cuerpo.costo.motores[0].pedidos.maximo as number;
  };

  it("con palabras: un solo diseño para todo el pedido, y el botón se dice y se lee", async () => {
    const s = await abrir();
    const videos = await crear(s, cierre({ boton: "Aparta el tuyo", instrucciones: "Fondo rojo" }), { cantidad: 2 });
    expect(s.tipos().filter((t) => t === "diseno")).toHaveLength(1);
    for (const v of videos) {
      expect(v.guion!.cierre.llamado).toBe("Aparta el tuyo");
      expect(v.guion!.cierre.voz).toContain("Aparta el tuyo");
      expect(await final(s, v)).toSatisfy((c: number[]) => parecido(c, ROJO));
    }
  });

  it("la imagen tal cual llena la pantalla sin pedir nada a la IA", async () => {
    const s = await abrir();
    const [v] = await crear(s, cierre({ imagen: "cierre.png", usoImagen: "tal_cual" }));
    expect(s.tipos()).not.toContain("diseno");
    for (const [x, y] of [[3, 97], [50, 50], [50, 72]] as const) expect(await final(s, v!, x, y)).toSatisfy((c: number[]) => parecido(c, VERDE));
  });

  it("la imagen de referencia llega a la IA junto con las instrucciones", async () => {
    const s = await abrir();
    const [v] = await crear(s, cierre({ imagen: "cierre.png", instrucciones: "Pero en rojo" }));
    expect(s.espia.pedidos.find(esDiseno)).toMatchObject({ inputs: [{ role: "style", key: "cierre.png" }] });
    expect(await final(s, v!)).toSatisfy((c: number[]) => parecido(c, ROJO));
  });

  it("el precio cuenta el diseño y su imagen una vez por pedido, y solo si se piden", async () => {
    const s = await abrir();
    const [uno, dos] = [await estimar(s), await estimar(s, undefined, { cantidad: 2 })];
    expect(await estimar(s, cierre({ boton: "Pide ya" }))).toBe(uno);
    expect(await estimar(s, cierre({ imagen: "cierre.png", usoImagen: "tal_cual" }))).toBe(uno);
    const extra = await estimar(s, cierre({ instrucciones: "En una playa" })) - uno;
    expect(extra).toBeGreaterThanOrEqual(2);
    expect(await estimar(s, cierre({ instrucciones: "En una playa" }), { cantidad: 2 }) - dos).toBe(extra);
    // Y no se pide más de lo dicho.
    await crear(s, cierre({ instrucciones: "En una playa" }));
    const imagenes = s.espia.pedidos.filter((p) => p.kind === "image");
    expect(imagenes).toHaveLength(4);
    expect(s.espia.pedidos.length).toBeLessThanOrEqual(uno + extra);
  });

  it("si el diseño no sale, el video lleva el cierre de siempre y lo avisa", async () => {
    const s = await abrir();
    s.espia.fallar = esDiseno;
    const [v] = await crear(s, cierre({ instrucciones: "Fondo rojo" }));
    expect(v!.avisos.join()).toContain("No se pudo diseñar la llamada a la acción");
  });

  it("una imagen que no existe se rechaza antes de gastar", async () => {
    const s = await abrir();
    const r = await s.pedir("videos", pedido(cierre({ imagen: "otra.png" })));
    expect([r.status, r.cuerpo.error]).toEqual([400, expect.stringContaining("imagen de tu llamada a la acción")]);
    expect(s.espia.pedidos).toEqual([]);
  });

  it("después de hecho se cambia sin rehacer clips, y la voz solo si cambia", async () => {
    const s = await abrir();
    const [v] = await crear(s), ruta = `videos/${v!.id}/cierre`;
    const cambiar = async (cuerpo: object, esperado: string[]) => {
      const antes = await s.pedir(`${ruta}?estimar=1`, cuerpo, "PATCH");
      expect(antes.status).toBe(200);
      s.espia.pedidos.length = 0;
      const r = await s.pedir(ruta, cuerpo, "PATCH");
      expect([r.status, r.cuerpo.error]).toEqual([200, undefined]);
      const nuevo = await terminar(s, v!.id);
      expect(s.tipos()).toEqual(esperado);
      expect(nuevo.escenas).toEqual(v!.escenas);
      return nuevo;
    };
    const rojo = await cambiar({ cierre: cierre({ boton: "Aparta el tuyo", instrucciones: "Fondo rojo" }) }, ["diseno"]);
    expect(rojo.videoKey).not.toBe(v!.videoKey);
    expect(await final(s, rojo)).toSatisfy((c: number[]) => parecido(c, ROJO));
    const verde = await cambiar({ cierre: cierre({ boton: "Aparta el tuyo", imagen: "cierre.png", usoImagen: "tal_cual" }), voz: "Aparta el tuyo hoy mismo." }, ["voice"]);
    expect(await final(s, verde)).toSatisfy((c: number[]) => parecido(c, VERDE));
    expect(verde.guion!.cierre.voz).toBe("Aparta el tuyo hoy mismo.");
    // Volver al de siempre no cuesta nada.
    const igual = await cambiar({ voz: "Aparta el tuyo hoy mismo." }, []);
    expect(igual.pedido.brief.cierre).toBeUndefined();
  });
});

describe("Paso a paso", () => {
  const guion = Guion.parse({
    titulo: "Desayuno", angulo: "", escenas: (["gancho", "producto"] as const).map((objetivo, i) => ({
      numero: i + 1, objetivo, tipo: "dialogo", hablante: "Ana", voz: ["¿Sales sin desayunar?", "Hasta que probé Licuamás."][i], queSeVe: `Ana en la cocina ${i + 1}`, inicio: i * 3, fin: i * 3 + 3,
    })),
    cierre: { titular: "Licuamás", oferta: "Envío gratis", llamado: "Compra", voz: "Licuamás te espera." }, copy: { titulo: "t", textoPrincipal: "x" },
  });
  const idea = (id: string) => ({ id, texto: "Algo", supuestos: [] });

  it.each(["ugc-sin-producto", "historia-simple"])("%s: lleva el cierre pedido y se cambia después sin repetir las escenas", async (formato) => {
    const s = await abrir(), { proyectos, avatares } = s.ctx.services;
    const { id } = proyectos.crear({ datos: { formato, brief: { ...brief, cierre: cierre({ instrucciones: "Fondo rojo" }) } } } as Parameters<typeof proyectos.crear>[0]);
    const version = (paso: string) => proyectos.ver(id).pasos.find((p) => p.id === paso)!.version;
    const aprobar = (paso: string) => proyectos.aprobar(id, paso, { version: version(paso), aceptarAvisos: true });
    await aprobar("datos");
    proyectos.guardar(id, "estrategia", () => ({ dolores: [idea("d")], deseos: [idea("e")], objeciones: [idea("o")], mecanismo: { problema: idea("p"), solucion: idea("s") }, supuestos: [], escrito: [] }));
    await aprobar("estrategia");
    proyectos.guardar(id, "angulos", () => ({ propuestos: [{ id: "g1", nombre: "g1", motivacion: "", gancho: "Hola", situacion: "", escrito: [] }], elegidos: ["g1"] }));
    await aprobar("angulos");
    proyectos.guardar(id, "guiones", (_, v) => ({ guiones: [{ id: "g1", version: v, guion: structuredClone(guion), avisos: [], escrito: [], huella: "" }] }));
    await aprobar("guiones");
    const pasos = ["datos", "estrategia", "angulos", "guiones"];
    if (formato === "ugc-sin-producto") {
      const { id: avatar } = await avatares.crear({ descripcion: "Mujer de 30 años", motor: "mock" });

      await s.ctx.queue.idle(grupoDe(avatar));
      avatares.elegir(avatar, avatares.obtener(avatar).recomendada!);
      await s.ctx.queue.idle(grupoDe(avatar));
      proyectos.editar(id, "avatar", { version: version("avatar"), cambio: { personas: [{ etiqueta: "A", avatarId: avatar }] } });
      await aprobar("avatar");
      pasos.push("avatar");
    }
    const producir = async () => {
      s.espia.pedidos.length = 0;
      expect((await s.pedir(`proyectos/${id}/pasos/produccion/ejecutar`, {})).cuerpo.error).toBeUndefined();
      await s.ctx.queue.idle(id, 60_000);
      const v = ((await s.pedir(`proyectos/${id}/produccion`)).cuerpo as VistaProduccion).videos[0]!;
      expect([v.estado, v.error]).toEqual(["listo", null]);
      return punto(await s.ctx.storage.local(v.versiones[0]!.key), 3, 97);
    };
    expect(await producir()).toSatisfy((c: number[]) => parecido(c, ROJO));
    expect(s.tipos().filter((t) => t === "diseno")).toHaveLength(1);

    const cambiar = async (c: object) => {
      proyectos.editar(id, "datos", { version: version("datos"), cambio: { ...proyectos.proyecto(id).datos, brief: { ...proyectos.proyecto(id).datos.brief, cierre: c } } });
      for (const p of pasos) await aprobar(p);
    };
    await cambiar(cierre({ instrucciones: "Fondo rojo", imagen: "cierre.png", usoImagen: "tal_cual" }));
    expect(await producir()).toSatisfy((c: number[]) => parecido(c, VERDE));
    expect(s.tipos()).toEqual([]);
  }, 90_000);
});
