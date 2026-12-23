// `historia-simple` y `explicado`: el motor solo pone la voz y elige figuras; las imágenes salen de este código.
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx } from "../../contracts.ts";
import { opcionesDeTrabajo, pedirJson } from "../../script/pedir.ts";
import type { ProductorFormato } from "../production/tipos.ts";
import { comprobarArchivos } from "./archivos.ts";
import { CIERRE, encolarMontaje, estimacion, faltanMotores, hayVoz, hechos, lienzo, narrar, resultado, segundosMuda } from "./comun.ts";
import { dibujarExplicado } from "./explicado.ts";
import { prepararFoto } from "./foto.ts";
import { dibujarHistoria } from "./historia.ts";
import { animar, FRANJA } from "./lienzo.ts";
import { completar, promptPlan, RespuestaPlan, TEMAS, type EntradaPlan, type FormatoDibujado, type PlanDibujo, type Tema } from "./plan.ts";

const TIPO_PLAN = "grafico.plan", TIPO_DIBUJO = "grafico.dibujo";
const VOZ: Record<FormatoDibujado, string> = { "historia-simple": "calida", explicado: "cercano" };

interface CargaPlan extends EntradaPlan { motor?: string }
type ResultadoPlan = PlanDibujo & { avisos: string[] };
interface CargaDibujo { planId: string; formato: FormatoDibujado; tema: Tema; indice: number; fotos: string[]; vozId?: string; segundos: number }

const semillaDe = (t: string) => createHash("sha256").update(t).digest().readUInt32BE(0);

export function registrarDibujados(ctx: Ctx) {
  ctx.queue.register(TIPO_PLAN, async ({ motor, ...e }: CargaPlan, trabajo: ContextoTrabajo): Promise<ResultadoPlan> => {
    const semilla = semillaDe(e.brief.marca + e.guion.titulo);
    try {
      const r = await pedirJson(ctx, { ...opcionesDeTrabajo(trabajo), motor, schema: RespuestaPlan[e.formato], prompt: promptPlan(e) });
      return { ...completar(e, r, semilla), avisos: [] };
    } catch (error) {
      if (trabajo.signal.aborted) throw error;
      // El dibujo no depende de la IA: sin ella, las figuras salen de las palabras del guion.
      return { ...completar(e, null, semilla), avisos: ["La IA no pudo elegir los dibujos: se eligieron según las palabras del guion."] };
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
      await animar(cuadro, seconds, lienzo(ctx), salida, signal, (v) => progress(v * 0.95, "Dibujando escena"));
      const key = ctx.storage.nuevaClave("mp4");
      await ctx.storage.put(key, { path: salida }, "video/mp4");
      return { key, seconds };
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, { concurrency: 2 });
}

export function productorDibujados(ctx: Ctx): ProductorFormato {
  return {
    formatos: ["historia-simple", "explicado"],
    // La IA de texto no hace falta: sin ella los dibujos salen de las palabras del guion.
    faltan: (proyecto) => faltanMotores(ctx, proyecto, hayVoz(proyecto) ? ["voice"] : []),
    estimar: (_, guion) => estimacion(ctx, guion, { narradas: guion.escenas, textos: 1 }),
    producir(p) {
      const { guion, proyecto: { datos, motor } } = p;
      const formato = datos.formato as FormatoDibujado;
      const { brief, fuentes } = hechos(ctx, p);
      const tema = TEMAS.find((t) => t === datos.opciones.estiloGrafico) ?? "plano";
      const dependsOn = comprobarArchivos(p, { fotos: brief.fotosProducto });
      const voz = narrar(ctx, p, guion.escenas, { voz: VOZ[formato], dependsOn });
      const planId = p.encolar({ type: TIPO_PLAN, key: "dibujos", dependsOn, payload: { formato, guion, brief, fuentes, motor } satisfies CargaPlan });
      const escenas = guion.escenas.map((e, indice) => {
        const vozId = voz(e.numero), segundos = segundosMuda(e);
        const clipId = p.encolar({
          type: TIPO_DIBUJO, key: `dibujo:${e.numero}`, dependsOn: [planId, ...(vozId ? [vozId] : [])],
          payload: { planId, formato, tema, indice, fotos: brief.fotosProducto, vozId, segundos } satisfies CargaDibujo,
        });
        return { numero: e.numero, clipId, vozId, texto: e.voz, segundos, franja: FRANJA };
      });
      return {
        versiones: [encolarMontaje(ctx, p, { escenas, vozCierre: voz(CIERRE), otros: [planId] })],
        escenas: escenas.map((e) => ({ numero: e.numero, clipJobId: e.clipId })),
      };
    },
  };
}
