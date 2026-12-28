// `historia-simple` y `explicado`: el motor solo pone la voz y elige figuras; las imágenes salen de este código.
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx } from "../../contracts.ts";
import { lienzoDe } from "../../montage/lienzo.ts";
import { opcionesDeTrabajo, pedirJson } from "../../script/pedir.ts";
import type { PlanProduccion, ProductorFormato } from "../production/tipos.ts";
import { comprobarArchivos } from "./archivos.ts";
import { CIERRE, encolarMontaje, estimacion, faltanMotores, hayVoz, hechos, narrar, resultado, resumir, segundosMuda } from "./comun.ts";
import { dibujarExplicado } from "./explicado.ts";
import { prepararFoto } from "./foto.ts";
import { dibujarHistoria } from "./historia.ts";
import { animar, FRANJA } from "./lienzo.ts";
import { completar, conservar, promptPlan, RespuestaPlan, TEMAS, type EntradaPlan, type FormatoDibujado, type PlanDibujo, type Tema } from "./plan.ts";

const TIPO_PLAN = "grafico.plan", TIPO_DIBUJO = "grafico.dibujo";
const VOZ: Record<FormatoDibujado, string> = { "historia-simple": "calida", explicado: "cercano" };

interface CargaPlan extends EntradaPlan {
  motor?: string; semilla: number;
  /** Posiciones de las escenas que no cambiaron: conservan el dibujo de ese plan. */
  previo?: { planId: string; iguales: number[] };
}
type ResultadoPlan = PlanDibujo & { avisos: string[] };
interface CargaDibujo { planId: string; formato: FormatoDibujado; tema: Tema; indice: number; fotos: string[]; vozId?: string; segundos: number }

const semillaDe = (t: string) => createHash("sha256").update(t).digest().readUInt32BE(0);

export function registrarDibujados(ctx: Ctx) {
  ctx.queue.register(TIPO_PLAN, async ({ motor, semilla, previo, ...e }: CargaPlan, trabajo: ContextoTrabajo): Promise<ResultadoPlan> => {
    const antes = previo && resultado<ResultadoPlan>(ctx, previo.planId, "el plan de dibujos anterior");
    const cerrar = (plan: PlanDibujo) => (antes ? conservar(plan, antes, previo!.iguales) : plan);
    try {
      const r = await pedirJson(ctx, { ...opcionesDeTrabajo(trabajo), motor, schema: RespuestaPlan[e.formato], prompt: promptPlan(e) });
      return { ...cerrar(completar(e, r, semilla)), avisos: [] };
    } catch (error) {
      if (trabajo.signal.aborted) throw error;
      // El dibujo no depende de la IA: sin ella, las figuras salen de las palabras del guion.
      return { ...cerrar(completar(e, null, semilla)), avisos: ["La IA no pudo elegir los dibujos: se eligieron según las palabras del guion."] };
    }
  });

  // Cada dibujo ya usa varios núcleos: de dos en dos para no agotar la memoria.
  ctx.queue.register(TIPO_DIBUJO, async (c: CargaDibujo, { signal, progress }: ContextoTrabajo): Promise<{ key: string; seconds: number }> => {
    const plan = resultado<ResultadoPlan>(ctx, c.planId, "el plan de dibujos");
    const escena = plan.escenas[c.indice];
    if (!escena) throw new ErrorDefinitivo("El plan de dibujos no trae esta escena");
    const seconds = c.vozId ? resultado<{ seconds: number }>(ctx, c.vozId, "la voz").seconds : c.segundos;
    const dir = await mkdtemp(join(tmpdir(), "dibujo-"));
    try {
      const clave = escena.foto === undefined ? undefined : c.fotos[escena.foto];
      const foto = clave ? await prepararFoto(await ctx.storage.local(clave), dir, signal) : undefined;
      const antes = plan.escenas.slice(0, c.indice);
      const comun = { escena, protagonista: plan.protagonista, foto };
      const cuadro = c.formato === "historia-simple"
        ? dibujarHistoria({ ...comun, anterior: antes.at(-1)?.momento, repeticion: antes.filter((x) => x.momento === escena.momento).length })
        : dibujarExplicado({ ...comun, indice: c.indice, tema: c.tema, hayAnterior: c.indice > 0 });
      const salida = join(dir, "escena.mp4");
      await animar(cuadro, seconds, lienzoDe(ctx), salida, signal, (v) => progress(v * 0.95, "Dibujando escena"));
      const key = ctx.storage.nuevaClave("mp4");
      await ctx.storage.put(key, { path: salida }, "video/mp4");
      return { key, seconds };
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, { concurrency: 2 });
}

export function productorDibujados(ctx: Ctx): ProductorFormato {
  /** El plan con que se montó el video anterior, si llegó a terminarse. */
  function planPrevio({ versiones }: PlanProduccion): string | undefined {
    const { otros: [id] = [] } = ctx.queue.get(versiones[0]!.jobId)!.payload as { otros?: string[] };
    return id && ctx.queue.get(id)?.status === "listo" ? id : undefined;
  }
  return {
    formatos: ["historia-simple", "explicado"], reutiliza: true,
    // La IA de texto no hace falta: sin ella los dibujos salen de las palabras del guion.
    faltan: (proyecto) => faltanMotores(ctx, proyecto, hayVoz(proyecto) ? ["voice"] : []),
    estimar: (_, guion) => estimacion(ctx, guion, { narradas: guion.escenas, textos: 1 }),
    producir(p) {
      const { guion, proyecto: { datos, motor } } = p;
      const formato = datos.formato as FormatoDibujado;
      const { brief, fuentes } = hechos(ctx, p);
      const tema = TEMAS.find((t) => t === datos.opciones.estiloGrafico) ?? "plano";
      const dependsOn = comprobarArchivos(p, { fotos: brief.fotosProducto });
      const voces = narrar(ctx, p, guion.escenas, { voz: VOZ[formato], dependsOn });

      // El relato y las fotos se reparten entre todas las escenas: si cambia su número o su papel, se dibuja todo.
      const { destino: _d, cierre: _c, ...ficha } = brief, relato = [formato, ficha, guion.escenas.map((e) => e.objetivo)];
      const huellas = guion.escenas.map((e) => {
        const imagen = resumir([relato, e.numero, e.voz, e.queSeVe]);
        return { imagen, clip: resumir([imagen, tema, voces[e.numero]?.jobId, segundosMuda(e)]) };
      });
      const previa = p.anterior?.escenas ?? [], anterior = previa.length === huellas.length ? planPrevio(p.anterior!) : undefined;
      const iguales = anterior ? huellas.flatMap((h, i) => (previa[i]!.huellas?.imagen === h.imagen ? [i] : [])) : [];
      const carga: CargaPlan = {
        formato, guion, brief: { ...brief, cierre: undefined }, fuentes, motor, semilla: semillaDe(brief.marca + p.guionId), ...(iguales.length && { previo: { planId: anterior!, iguales } }),
      };
      const planId = iguales.length === huellas.length ? anterior! : p.encolar({ type: TIPO_PLAN, key: `dibujos:${resumir(carga)}`, dependsOn, payload: carga });

      const escenas = guion.escenas.map((e, indice) => {
        const vozId = voces[e.numero]?.jobId, segundos = segundosMuda(e);
        const payload: CargaDibujo = { planId, formato, tema, indice, fotos: brief.fotosProducto, vozId, segundos };
        const clipId = iguales.includes(indice) && previa[indice]!.huellas!.clip === huellas[indice]!.clip ? previa[indice]!.clipJobId!
          : p.encolar({ type: TIPO_DIBUJO, key: `dibujo:${resumir(payload)}`, dependsOn: [planId, ...(vozId ? [vozId] : [])], payload });
        return { numero: e.numero, clipId, vozId, texto: e.voz, segundos, franja: FRANJA };
      });
      return {
        versiones: [encolarMontaje(ctx, p, { escenas, vozCierre: voces[CIERRE]?.jobId, otros: [planId] })],
        escenas: escenas.map((e, i) => ({ numero: e.numero, clipJobId: e.clipId, huellas: huellas[i]! })), voces,
      };
    },
  };
}
