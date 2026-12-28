// `app`: la persona habla a cámara y, entre medias, su grabación de pantalla se ve en un celular dibujado.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HTTPException } from "hono/http-exception";
import { conCalidad, type Calidad, type Guion } from "../../../shared/schemas.ts";
import type { ContextoTrabajo, Ctx } from "../../contracts.ts";
import { lienzoDe } from "../../montage/lienzo.ts";
import type { EscenaVisual } from "../../scenes/tipos.ts";
import { palabras } from "../../script/reparto.ts";
import { PALABRAS_POR_SEGUNDO, plano } from "../../script/revision.ts";
import { tipoPorClave } from "../../storage/claves.ts";
import { personasDe } from "../production/avatar.ts";
import { maxHabla } from "../production/personas.ts";
import { partirLargas } from "../production/plan.ts";
import type { PedidoProduccion, PlanProduccion, ProductorFormato } from "../production/tipos.ts";
import { comprobarArchivos } from "./archivos.ts";
import { clipDeCelular, leerGrabacion, repartirGrabacion } from "./celular.ts";
import { CIERRE, encolarMontaje, estimacion, faltanMotores, filmar, hayVoz, hechos, narrar, repetirEscena, resultado, resumir, seDice, segundosMuda, type Voces } from "./comun.ts";
import { FRANJA } from "./lienzo.ts";

const TIPO_PANTALLA = "grafico.pantalla";
const FALTA_GRABACION = "Falta la grabación de pantalla de tu app.";

type EscenaGuion = PedidoProduccion["guion"]["escenas"][number];
/** `escenas` son todas las que muestran la grabación, en orden; `indice` dice cuál es esta. */
interface CargaPantalla { video: string; indice: number; calidad?: Calidad; escenas: { vozId?: string; segundos: number }[] }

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
      await clipDeCelular({ ruta, forma, trozo: repartirGrabacion(duracion, duraciones)[c.indice]!, segundos: seconds, lienzo: lienzoDe(ctx, c.calidad), salida, signal });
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
  const vozFija = ({ datos }: PedidoProduccion["proyecto"]) => datos.opciones.modoVoz === "fija";
  /** Con voz fija se narra todo; si no, solo lo que no dice la persona en su clip. */
  const narradas = (proyecto: PedidoProduccion["proyecto"], escenas: EscenaGuion[], enCelular: Set<number>) => escenas.filter((e) => vozFija(proyecto) || enCelular.has(e.numero));
  const vozDe = (p: PedidoProduccion) => ctx.services.catalogo.todo.voces.find((v) => v.id === p.proyecto.leer("avatar")!.personas[0]!.voz)!;
  const personaDe = (p: PedidoProduccion) => personasDe(ctx, p.proyecto, p.avatares.slice(0, 1))[0]!;
  /** Lo que no cabe en un clip hablado se reparte en dos escenas. */
  const partir = (guion: Guion) => partirLargas(guion, maxHabla(ctx.config.env.CLIP_MAX_SEGUNDOS));

  function armar(p: PedidoProduccion, enCelular: Set<number>, voces: Voces, escenas: PlanProduccion["escenas"]): PlanProduccion {
    const montar = (nombre: string, doblada: boolean) => encolarMontaje(ctx, p, {
      nombre, vozCierre: voces[CIERRE]?.jobId,
      escenas: p.guion.escenas.map((e) => {
        const pieza = escenas.find((x) => x.numero === e.numero)!, base = { numero: e.numero, clipId: pieza.clipJobId!, texto: e.voz };
        if (enCelular.has(e.numero)) return { ...base, vozId: voces[e.numero]?.jobId, segundos: segundosMuda(e), franja: FRANJA };
        const vozId = doblada ? voces[e.numero]?.jobId : undefined;
        return { ...base, imagenId: pieza.imagenJobId, vozId, usarAudioClip: !vozId && seDice(e.voz) };
      }),
    });
    // Si la persona no dice nada a cámara, todo es narración y las dos versiones serían iguales.
    if (!p.guion.escenas.some((e) => !enCelular.has(e.numero) && seDice(e.voz))) return { versiones: [montar("Narración", false)], escenas, voces };
    return { versiones: [montar("Voz original", false), ...(vozFija(p.proyecto) ? [montar("Voz fija", true)] : [])], escenas, voces };
  }

  /** Las escenas en que la persona habla a cámara. */
  function filmarPersona(p: PedidoProduccion, habladas: EscenaGuion[], dependsOn: string[]) {
    const { catalogo } = ctx.services, { opciones } = p.proyecto.datos;
    const { brief } = hechos(ctx, p);
    const persona = personaDe(p), voz = vozDe(p), { idioma, habla } = catalogo.pais(brief.pais);
    const direccion = (["grabacion", "acabado"] as const).flatMap((g) => (opciones[g] ? [catalogo.opcion(g, opciones[g]).prompt] : [])).filter(Boolean).join(" ");
    return filmar(ctx, p, {
      personas: [persona], dependsOn,
      estiloVisual: direccion || "Video vertical realista grabado con un celular, luz natural",
      // Una app no se retrata: con este nombre y el objetivo neutro, ninguna escena se toma como referencia del producto.
      producto: { nombre: `Aplicación de ${brief.marca}, que se muestra aparte`, descripcion: `${brief.queVende}. No aparece en la imagen.`, fotos: [] },
    }, habladas.map((e): EscenaVisual => ({
      numero: e.numero, objetivo: "persona", personas: [persona.label],
      queSeVe: `${muestraPantalla(e) ? "La persona habla a cámara en un lugar cotidiano, en plano medio, con gestos naturales y las manos libres" : e.queSeVe.replace(/[.\s]+$/, "")}. No se ve ninguna pantalla ni aparato electrónico.`,
      ...(seDice(e.voz)
        ? {
          segundos: palabras(e.voz).length / PALABRAS_POR_SEGUNDO + 0.5, tono: `${voz.prompt} Español ${habla}. Es siempre la misma voz, propia de su edad y aspecto.`,
          speech: { text: e.voz, language: idioma, voice: voz.id, speaker: persona.label },
        }
        : { segundos: segundosMuda(e) }),
    })));
  }

  return {
    formatos: ["app"], reutiliza: true,
    faltan: (proyecto) => {
      const filma = (proyecto.leer("guiones")?.guiones ?? []).some(({ guion }) => partir(guion).guion.escenas.length > 1);
      return [
        ...(grabacionDe(proyecto) ? [] : [FALTA_GRABACION]),
        ...(proyecto.datos.opciones.modoVoz === "clonada" ? ["Usar tu propia voz todavía no está disponible: elige otra opción de voz."] : []),
        ...faltanMotores(ctx, proyecto, [...(filma ? ["image", "video"] as const : []), ...(hayVoz(proyecto) ? ["voice"] as const : [])]),
      ];
    },
    estimar(proyecto, original) {
      const { guion } = partir(original);
      const enCelular = conGrabacion(guion.escenas);
      return estimacion(ctx, guion, { narradas: narradas(proyecto, guion.escenas, enCelular), filmadas: guion.escenas.length - enCelular.size, motor: proyecto.motor });
    },
    producir(pedido) {
      const { guion, nombres } = partir(pedido.guion), p = { ...pedido, guion }, video = grabacionDe(p.proyecto);
      if (!video) throw new HTTPException(409, { message: FALTA_GRABACION });
      const enCelular = conGrabacion(guion.escenas);
      const grabadas = guion.escenas.filter((e) => enCelular.has(e.numero)), habladas = guion.escenas.filter((e) => !enCelular.has(e.numero));

      const dependsOn = comprobarArchivos(p, { fotos: hechos(ctx, p).brief.fotosProducto, video });
      const voces = narrar(ctx, p, narradas(p.proyecto, guion.escenas, enCelular), { voz: vozDe(p).id, quien: personaDe(p).descripcion, dependsOn });
      const partes = grabadas.map((e) => ({ vozId: voces[e.numero]?.jobId, segundos: segundosMuda(e) }));
      const pantallas = grabadas.map((e, indice) => {
        const payload: CargaPantalla = { video, indice, escenas: partes, ...conCalidad(p.proyecto.datos.calidad) };
        return { numero: e.numero, clipJobId: p.encolar({
          type: TIPO_PANTALLA, key: `pantalla:${resumir(payload)}`, payload, dependsOn: [...dependsOn, ...partes.flatMap((x) => (x.vozId ? [x.vozId] : []))],
        }) };
      });
      const piezas = [...pantallas, ...(habladas.length ? filmarPersona(p, habladas, dependsOn) : [])];
      return armar(p, enCelular, voces, guion.escenas.map(({ numero }) => {
        const nombre = nombres.get(numero);
        return { ...piezas.find((x) => x.numero === numero)!, ...(nombre && { nombre }) };
      }));
    },
    rehacer(pedido, plan, escena) {
      const p = { ...pedido, guion: partir(pedido.guion).guion };
      return armar(p, conGrabacion(p.guion.escenas), plan.voces!, repetirEscena(ctx, p, plan, escena));
    },
  };
}
