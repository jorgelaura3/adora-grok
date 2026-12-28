// La llamada a la acción a medida: la IA la diseña una vez por pedido y el montaje la dibuja con los textos exactos.
import { createHash } from "node:crypto";
import type { Entrada } from "../../shared/engine.ts";
import type { Brief } from "../../shared/schemas.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx, type Modulo, type NuevoTrabajo, type Trabajo } from "../contracts.ts";
import type { Previsto } from "../costs/tipos.ts";
import { DisenoCierre, textosPedidos } from "../montage/diseno.ts";
import type { TarjetaMontaje } from "../montage/montar.ts";
import { ArchivoInvalido, validarImagen } from "../scenes/medios.ts";
import { opcionesDeTrabajo, pedirJson } from "../script/pedir.ts";
import { revisarArchivos } from "../v2/graphics/archivos.ts";
import { datosCierre, defectosDeDiseno, promptCierre, promptFondo, type DatosCierre } from "./prompt.ts";
import "./mock.ts";

export const TIPO_DISENO = "cierre.diseno", TIPO_FONDO = "cierre.fondo";
const TEXTO: Previsto["pedido"] = { kind: "text", prompt: "-", jsonSchema: {} };
const INTENTOS = 2;

interface CargaDiseno { huella: string; datos: DatosCierre; referencia?: string; foto?: string; motor?: string }
interface CargaFondo { huella: string; diseno: string; motor?: string }
/** Con `avisos` no salió: el video usa el cierre de siempre o, sin fondo, los colores del diseño. */
interface ResultadoDiseno { diseno?: DisenoCierre; avisos: string[] }
interface ResultadoFondo { key?: string; avisos: string[] }

/** Lo que el montaje necesita para dibujarlo. Cambia si cambia cualquier cosa del cierre. */
export interface CierreEncargado {
  boton?: string; precio?: string; pantalla?: string; pedidos?: string[];
  /** Trabajos de los que sale el diseño: el montaje depende de ellos. */
  diseno?: string; fondo?: string;
}

export interface ServicioCierre {
  /** `undefined` si la persona no pidió nada. Dentro de un mismo `ambito` (un lote o un proyecto), lo mismo se pide una sola vez. */
  encargar(p: { brief: Brief; ambito: string; motor?: string; dependsOn?: string[] }, encolar: (t: Pick<NuevoTrabajo, "type" | "dependsOn" | "maxAttempts"> & { key: string; payload: object }) => string): CierreEncargado | undefined;
  /** Lo que se suma a la tarjeta de siempre. `cuadro`: imagen de la última escena. */
  tarjeta(c: CierreEncargado | undefined, cuadro?: string): Partial<TarjetaMontaje>;
  avisos(c: CierreEncargado | undefined): string[];
  /** Qué le falta a la imagen de la persona para poder usarse; `null` si está bien. */
  problema(brief: Brief, signal?: AbortSignal): Promise<string | null>;
  /** Lo que costaría, sin encolarlo. */
  estimar(brief: Brief, motor?: string): Previsto[];
  prever(t: Trabajo): Previsto[];
}
declare module "../contracts.ts" { interface Servicios { cierres: ServicioCierre } }

export const trabajosDeCierre = (c?: CierreEncargado) => [c?.diseno, c?.fondo].flatMap((id) => (id ? [id] : []));
/** Hace falta que la IA lo diseñe. */
export const pideDiseno = ({ cierre: c }: Brief) => !!c && (c.imagen ? c.usoImagen === "referencia" : !!c.instrucciones);

function crearCierres(ctx: Ctx): ServicioCierre {
  const hechoPor = ctx.db.prepare("SELECT result FROM trabajos WHERE type = ? AND status = 'listo' AND json_extract(payload, '$.huella') = ? AND json_array_length(result, '$.avisos') = 0 ORDER BY seq DESC LIMIT 1");
  const hecho = <T>(tipo: string, huella: string) => { const f = hechoPor.get(tipo, huella); return f ? (JSON.parse(f.result as string) as T) : undefined; };
  const enCurso = new Map<string, Promise<unknown>>();

  /** Los videos de un mismo pedido llegan a la vez: uno lo pide y los demás esperan su resultado. */
  async function unaVez<T>(id: string, signal: AbortSignal, hacer: () => Promise<T>): Promise<T> {
    const parar = new Promise<never>((_, no) => signal.addEventListener("abort", () => no(signal.reason), { once: true }));
    parar.catch(() => {});
    for (let otro; (otro = enCurso.get(id));) {
      const r = await Promise.race([otro.catch(() => null), parar]);
      if (r) return r as T;
    }
    const mio = hacer();
    enCurso.set(id, mio);
    try { return await mio; } finally { enCurso.delete(id); }
  }

  /** Un adorno no puede costar el video: en el último intento se sigue sin él y se avisa. */
  const oSinEl = <T>(aviso: string, hacer: (c: T, t: ContextoTrabajo) => Promise<unknown>) => async (c: T, t: ContextoTrabajo) => {
    try { return await hacer(c, t); } catch (e) {
      if (t.signal.aborted || (!(e instanceof ErrorDefinitivo) && t.job.attempts < t.job.maxAttempts)) throw e;
      console.warn(`${t.job.type}: ${(e as Error).message}`);
      return { avisos: [aviso] };
    }
  };

  const leeImagenes = (motor?: string) => (ctx.engines.list().some((m) => m.id === motor && m.kinds.includes("text")) ? motor : undefined);

  ctx.queue.register(TIPO_DISENO, oSinEl("No se pudo diseñar la llamada a la acción que pediste: el video lleva la de siempre. Puedes intentarlo otra vez cambiándola.",
    (c: CargaDiseno, t) => unaVez(c.huella, t.signal, async (): Promise<ResultadoDiseno> => {
      const previo = hecho<ResultadoDiseno>(TIPO_DISENO, c.huella);
      if (previo) return previo;
      const pedidos = textosPedidos(c.datos.instrucciones);
      const inputs: Entrada[] = [...(c.referencia ? [{ role: "style" as const, key: c.referencia }] : []), ...(c.foto ? [{ role: "product" as const, key: c.foto }] : [])];
      const diseno = await pedirJson(ctx, {
        ...opcionesDeTrabajo(t), motor: leeImagenes(c.motor), schema: DisenoCierre, inputs,
        prompt: promptCierre(c.datos), revisar: (d) => defectosDeDiseno(d, pedidos),
      });
      return { diseno, avisos: [] };
    })), { concurrency: 8 });

  ctx.queue.register(TIPO_FONDO, oSinEl("No se pudo crear el fondo de tu llamada a la acción: quedó con los colores del diseño.",
    (c: CargaFondo, t) => unaVez(c.huella, t.signal, async (): Promise<ResultadoFondo> => {
      const fondo = (ctx.queue.get(c.diseno)?.result as ResultadoDiseno | null)?.diseno?.fondo;
      if (fondo?.tipo !== "escena" || !fondo.escena.trim()) return { avisos: [] };
      const previo = hecho<ResultadoFondo>(TIPO_FONDO, c.huella);
      if (previo?.key && await ctx.storage.head(previo.key)) return previo;
      const { key } = await ctx.engines.run({ kind: "image", aspect: "9:16", prompt: promptFondo(fondo.escena) }, { ...opcionesDeTrabajo(t), motor: c.motor });
      try {
        if (!key) throw new ArchivoInvalido("El motor terminó sin entregar un archivo");
        await validarImagen(ctx.storage, key, "9:16", t.signal);
      } catch (e) {
        // Si el archivo no sirve, el reintento debe pedir otro.
        if (e instanceof ArchivoInvalido) t.save({});
        throw e;
      }
      return { key, avisos: [] };
    })), { concurrency: 4 });

  function encargo({ brief, ambito, motor }: { brief: Brief; ambito: string; motor?: string }): CargaDiseno {
    const carga = {
      datos: datosCierre(brief, ctx.services.catalogo.llamado(brief)), motor,
      ...(brief.cierre?.imagen && { referencia: brief.cierre.imagen }), ...(brief.fotosProducto[0] && { foto: brief.fotosProducto[0] }),
    };
    return { huella: createHash("sha256").update(JSON.stringify([ambito, carga])).digest("hex").slice(0, 16), ...carga };
  }
  const resultado = <T>(id?: string) => (id ? ctx.queue.get(id)?.result as T | null : null);

  return {
    encargar(p, encolar) {
      const { brief, motor, dependsOn = [] } = p, { cierre } = brief;
      if (!cierre) return undefined;
      const comun: CierreEncargado = { ...(cierre.boton && { boton: cierre.boton }) };
      if (cierre.imagen && cierre.usoImagen === "tal_cual") return { ...comun, pantalla: cierre.imagen };
      if (!pideDiseno(brief)) return cierre.boton ? comun : undefined;
      // Lo que no salió se vuelve a pedir, con otra clave, solo cuando se encarga otra vez.
      const pedir = (t: Parameters<typeof encolar>[0]) => {
        for (let n = 0; ; n++) {
          const id = encolar({ ...t, key: `${t.key}${n ? `:${n}` : ""}`, maxAttempts: INTENTOS });
          if (!resultado<ResultadoDiseno>(id)?.avisos.length) return id;
        }
      };
      const carga = encargo(p), pedidos = textosPedidos(cierre.instrucciones);
      const diseno = pedir({ type: TIPO_DISENO, key: `cierre:${carga.huella}`, payload: carga, dependsOn });
      const fondo = pedir({
        type: TIPO_FONDO, key: `cierre-fondo:${diseno}`, payload: { huella: carga.huella, diseno, motor } satisfies CargaFondo, dependsOn: [diseno],
      });
      return { ...comun, ...(brief.mostrarPrecio && brief.precio && { precio: brief.precio }), ...(pedidos.length && { pedidos }), diseno, fondo };
    },
    tarjeta(c, cuadro) {
      if (c?.pantalla) return { pantallaKey: c.pantalla };
      const diseno = resultado<ResultadoDiseno>(c?.diseno)?.diseno;
      if (!c || !diseno) return {};
      const { tipo } = diseno.fondo, fondoKey = tipo === "escena" ? resultado<ResultadoFondo>(c.fondo)?.key : cuadro;
      return {
        // Sin la imagen que pedía, quedan sus colores.
        diseno: tipo === "escena" && !fondoKey ? { ...diseno, fondo: { ...diseno.fondo, tipo: "degradado" } } : diseno,
        pedidos: c.pedidos, precio: c.precio, fondoKey,
      };
    },
    avisos: (c) => trabajosDeCierre(c).flatMap((id) => resultado<ResultadoFondo>(id)?.avisos ?? []),
    async problema({ cierre }, signal = new AbortController().signal) {
      if (!cierre?.imagen) return null;
      if (!(await ctx.storage.head(cierre.imagen))) return "No se encontró la imagen de tu llamada a la acción. Súbela otra vez.";
      try { await revisarArchivos(ctx, { fotos: [cierre.imagen] }, signal); return null; }
      catch (e) { if (e instanceof ErrorDefinitivo) return "La imagen de tu llamada a la acción no se puede leer. Sube otra."; throw e; }
    },
    // Hasta tener el diseño no se sabe si lleva una imagen de fondo.
    estimar: (brief, motor) => (pideDiseno(brief) ? [
      { motor, pedido: TEXTO, minimo: 1, maximo: 2 }, { motor, pedido: { kind: "image", prompt: "-", aspect: "9:16" }, minimo: 0, maximo: 1 },
    ] : []),
    prever(t) {
      const { motor, huella } = t.payload as CargaDiseno, enviado = !!(t.state as { externalId?: string } | null)?.externalId;
      if (hecho(TIPO_DISENO, huella) && t.type === TIPO_DISENO) return [];
      if (t.type === TIPO_DISENO) return [{ motor, pedido: TEXTO, minimo: enviado ? 0 : 1, maximo: 2 }];
      const diseno = (resultado<ResultadoDiseno>((t.payload as CargaFondo).diseno) ?? hecho<ResultadoDiseno>(TIPO_DISENO, huella))?.diseno;
      if (hecho<ResultadoFondo>(TIPO_FONDO, huella)?.key || (diseno && diseno.fondo.tipo !== "escena")) return [];
      return [{ motor, pedido: { kind: "image", prompt: "-", aspect: "9:16" }, minimo: diseno && !enviado ? 1 : 0, maximo: 1 }];
    },
  };
}

export default {
  name: "cierre",
  order: 10,
  setup(ctx) { ctx.services.cierres = crearCierres(ctx); },
} satisfies Modulo;
