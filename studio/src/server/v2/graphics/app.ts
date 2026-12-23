// `app`: la persona habla a cámara y, entre medias, su grabación de pantalla se ve en un celular dibujado.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HTTPException } from "hono/http-exception";
import type { ContextoTrabajo, Ctx } from "../../contracts.ts";
import type { EscenaVisual } from "../../scenes/tipos.ts";
import { palabras } from "../../script/reparto.ts";
import { PALABRAS_POR_SEGUNDO, plano } from "../../script/revision.ts";
import { tipoPorClave } from "../../storage/claves.ts";
import type { PedidoProduccion, PlanProduccion, ProductorFormato } from "../production/tipos.ts";
import { clipDeCelular, leerGrabacion, repartirGrabacion } from "./celular.ts";
import { CIERRE, encolarMontaje, hechos, imagenDe, lienzo, narrar, repetirEscena, resultado, seDice, segundosMuda, type Narracion } from "./comun.ts";
import { FRANJA } from "./lienzo.ts";

const TIPO_PANTALLA = "grafico.pantalla";
const VOZ = "cercano";
const FALTA_GRABACION = "Falta la grabación de pantalla de tu app.";

type EscenaGuion = PedidoProduccion["guion"]["escenas"][number];
/** `escenas` son todas las que muestran la grabación, en orden; `indice` dice cuál es esta. */
interface CargaPantalla { video: string; indice: number; escenas: { vozId?: string; segundos: number }[] }

const PANTALLA = /(?<!\p{L})(?:app|aplicacion|pantallas?|celular|telefono|movil|interfaz|grabacion|tablet|laptop|computadora?|monitor|menu|panel)(?!\p{L})/u;
const muestraPantalla = (e: EscenaGuion) => PANTALLA.test(plano(e.queSeVe));

/** Persona y grabación se alternan siempre; empieza la que deja más escenas donde el guion las pide. */
export function conGrabacion(escenas: EscenaGuion[]): Set<number> {
  if (escenas.length === 1) return new Set([escenas[0]!.numero]);
  const encaje = (resto: number) => escenas.reduce((s, e, i) => s + (i % 2 === resto ? (e.objetivo === "producto" ? 2 : 0) + (muestraPantalla(e) ? 1 : 0) : 0), 0);
  const resto = encaje(0) > encaje(1) ? 0 : 1;
  return new Set(escenas.filter((_, i) => i % 2 === resto).map((e) => e.numero));
}

export function registrarApp(ctx: Ctx) {
  ctx.queue.register(TIPO_PANTALLA, async (c: CargaPantalla, { signal, progress }: ContextoTrabajo) => {
    const duraciones = c.escenas.map((e) => (e.vozId ? resultado<{ seconds: number }>(ctx, e.vozId, "la voz").seconds : e.segundos));
    const total = duraciones.reduce((a, b) => a + b, 0), seconds = duraciones[c.indice]!;
    const ruta = await ctx.storage.local(c.video), { duracion, forma } = await leerGrabacion(ruta, signal);
    progress(0.1, "Poniendo tu grabación en el celular");
    const dir = await mkdtemp(join(tmpdir(), "pantalla-"));
    try {
      const salida = join(dir, "escena.mp4");
      await clipDeCelular({ ruta, forma, trozo: repartirGrabacion(duracion, duraciones)[c.indice]!, segundos: seconds, lienzo: lienzo(ctx), salida, signal });
      const key = ctx.storage.nuevaClave("mp4");
      await ctx.storage.put(key, { path: salida }, "video/mp4");
      const avisos = duracion < total * 0.75
        ? [`Tu grabación dura ${duracion.toFixed(1)} s y el guion la muestra ${total.toFixed(1)} s: partes se ven más lentas o quietas.`] : [];
      return { key, seconds, avisos };
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, { concurrency: 2 });
}

const grabacionDe = ({ datos: { video } }: PedidoProduccion["proyecto"]) => (video && tipoPorClave(video).startsWith("video/") ? video : undefined);

export function productorApp(ctx: Ctx): ProductorFormato {
  const vozFija = (p: PedidoProduccion) => p.proyecto.datos.opciones.modoVoz === "fija";
  /** Con voz fija se narra todo; si no, solo lo que no dice la persona en su clip. */
  const narracionDe = (p: PedidoProduccion, enCelular: Set<number>) =>
    narrar(ctx, p, p.guion.escenas.filter((e) => vozFija(p) || enCelular.has(e.numero)), VOZ);

  function armar(p: PedidoProduccion, enCelular: Set<number>, voz: Narracion, escenas: PlanProduccion["escenas"]): PlanProduccion {
    const montar = (nombre: string, doblada: boolean) => encolarMontaje(ctx, p, {
      nombre, vozCierre: voz(CIERRE),
      escenas: p.guion.escenas.map((e) => {
        const clipId = escenas.find((x) => x.numero === e.numero)!.clipJobId!, base = { numero: e.numero, clipId, texto: e.voz };
        if (enCelular.has(e.numero)) return { ...base, vozId: voz(e.numero), segundos: segundosMuda(e), franja: FRANJA };
        const vozId = doblada ? voz(e.numero) : undefined;
        return { ...base, imagenId: imagenDe(ctx, clipId), vozId, usarAudioClip: !vozId && seDice(e.voz) };
      }),
    });
    return { versiones: [montar("Voz original", false), ...(vozFija(p) ? [montar("Voz fija", true)] : [])], escenas };
  }

  /** Las escenas en que la persona habla a cámara. */
  function filmar(p: PedidoProduccion, habladas: EscenaGuion[]) {
    const { proyecto } = p, { catalogo, avatares, escenas } = ctx.services, { opciones } = proyecto.datos;
    const { brief } = hechos(ctx, p);
    const [persona] = avatares.personas(p.avatares.slice(0, 1));
    const direccion = (["grabacion", "acabado"] as const).flatMap((g) => (opciones[g] ? [catalogo.opcion(g, opciones[g]).prompt] : [])).filter(Boolean).join(" ");
    return escenas.encolar({
      groupId: proyecto.id, prefijo: p.prefijo, motor: proyecto.motor, aspecto: "9:16", personas: [persona!],
      estiloVisual: direccion || "Video vertical realista grabado con un celular, luz natural",
      // Una app no se retrata: con este nombre y el objetivo neutro, ninguna escena se toma como referencia del producto.
      producto: { nombre: `Aplicación de ${brief.marca}, que se muestra aparte`, descripcion: `${brief.queVende}. No aparece en la imagen.`, fotos: [] },
      escenas: habladas.map((e): EscenaVisual => ({
        numero: e.numero, objetivo: "persona", personas: [persona!.label],
        queSeVe: `${muestraPantalla(e) ? "La persona habla a cámara en un lugar cotidiano, en plano medio, con gestos naturales y las manos libres" : e.queSeVe.replace(/[.\s]+$/, "")}. No se ve ninguna pantalla ni aparato electrónico.`,
        ...(seDice(e.voz)
          ? { segundos: palabras(e.voz).length / PALABRAS_POR_SEGUNDO + 0.5, speech: { text: e.voz, language: catalogo.pais(brief.pais).idioma, voice: VOZ, speaker: persona!.label } }
          : { segundos: segundosMuda(e) }),
      })),
    });
  }

  return {
    formatos: ["app"],
    faltan: (proyecto) => (grabacionDe(proyecto) ? [] : [FALTA_GRABACION]),
    producir(p) {
      const { guion } = p, video = grabacionDe(p.proyecto);
      if (!video) throw new HTTPException(409, { message: FALTA_GRABACION });
      const enCelular = conGrabacion(guion.escenas);
      const grabadas = guion.escenas.filter((e) => enCelular.has(e.numero)), habladas = guion.escenas.filter((e) => !enCelular.has(e.numero));
      if (habladas.length && !p.avatares.length) throw new HTTPException(409, { message: "Falta elegir a la persona del video." });

      const voz = narracionDe(p, enCelular), piezas = new Map<number, { imagenJobId?: string; clipJobId: string }>();
      const partes = grabadas.map((e) => ({ vozId: voz(e.numero), segundos: segundosMuda(e) }));
      grabadas.forEach((e, indice) => piezas.set(e.numero, { clipJobId: p.encolar({
        type: TIPO_PANTALLA, key: `${p.prefijo}:pantalla:${e.numero}`, dependsOn: partes.flatMap((x) => (x.vozId ? [x.vozId] : [])),
        payload: { video, indice, escenas: partes } satisfies CargaPantalla,
      }) }));
      if (habladas.length) {
        const { imagenes, clips } = filmar(p, habladas);
        habladas.forEach((e, i) => piezas.set(e.numero, { imagenJobId: imagenes[i]!, clipJobId: clips[i]! }));
      }
      return armar(p, enCelular, voz, guion.escenas.map((e) => ({ numero: e.numero, ...piezas.get(e.numero)! })));
    },
    rehacer(p, plan, escena) {
      const enCelular = conGrabacion(p.guion.escenas);
      return armar(p, enCelular, narracionDe(p, enCelular), repetirEscena(ctx, p, plan, escena));
    },
  };
}
