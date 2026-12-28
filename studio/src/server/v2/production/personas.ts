// Productor de los formatos en los que salen personas.
import { createHash, randomUUID } from "node:crypto";
import { conCalidad, type Guion } from "../../../shared/schemas.ts";
import type { Ctx } from "../../contracts.ts";
import { trabajosDeCierre } from "../../cierre/module.ts";
import { vaPorPartes } from "../../audio/voz.ts";
import { ESTILOS } from "../../montage/styles/index.ts";
import { segundosDeClip } from "../../scenes/pedidos.ts";
import { TIPO_CLIP } from "../../scenes/servicio.ts";
import type { CargaClip, EscenaVisual } from "../../scenes/tipos.ts";
import { cierreFiel } from "../../v1/cierre.ts";
import { comoTematica } from "../projects/contexto.ts";
import { revisaClips } from "../../review/clip.ts";
import { personasDe } from "./avatar.ts";
import type { Proyecto } from "../projects/tipos.ts";
import { asignarLetras, CIERRE, FORMATOS_PERSONAS, hablantes, MAX_HABLA, planear, seDice, type FormatoPersonas, type PlanoPropio, type PlanVideo, type Quien } from "./plan.ts";
import type { Estimacion, PedidoProduccion, PlanProduccion, ProductorFormato } from "./tipos.ts";
import { TIPO_MONTAJE, TIPO_TOMA, TIPO_VOZ, type CargaMontaje, type CargaToma, type CargaVoz } from "./trabajos.ts";

const ESTILO = "Video publicitario realista, luz natural";
const DETALLE: Partial<Record<FormatoPersonas, string>> = {
  moda: "Las fotos adjuntas de producto son prendas: la persona las lleva puestas tal como son, y reemplazan a la ropa de su descripción.",
  "ugc-sin-producto": "Se anuncia un servicio o producto digital: no inventes un objeto, un envase ni una pantalla con su nombre.",
};
const VERSION = { original: "Voz original", fija: "Voz fija", narrada: "Narración" };

const resumir = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);

/** `CLIP_MAX_SEGUNDOS`: el clip más largo que se puede confiar en recibir entero. La rutina no promete ninguno. */
export function maxHabla(valor: string | undefined): number {
  const n = Number(valor?.trim() || NaN);
  return n >= 4 && n <= 30 ? Math.floor(n) : MAX_HABLA;
}

const letrasDe = (p: Proyecto) => asignarLetras((p.leer("guiones")?.guiones ?? []).map((g) => g.guion), p.leer("avatar")?.nombres);

/** Un formato de otra carpeta que se filma como uno de estos. */
export interface VarianteFormato {
  formato: string;
  /** Cómo se filma ese guion. Puede faltar algo todavía: entonces no falla, lo dice `faltan`. */
  como(p: Proyecto, guion: Guion): { formato: FormatoPersonas; /** Por número de escena. */ planos?: Record<number, PlanoPropio> };
  estiloVisual(p: Proyecto): string;
  detalle?(p: Proyecto): string;
  faltan(p: Proyecto): string[];
}

export function crearProductorPersonas(ctx: Ctx, variante?: VarianteFormato): ProductorFormato {
  const planDe = (p: Proyecto, guion: Guion) => planear({
    ...(variante?.como(p, guion) ?? { formato: p.datos.formato as FormatoPersonas }), guion, conFotos: p.datos.brief.fotosProducto.length > 0, letras: letrasDe(p).letras,
    grabacion: p.datos.opciones.grabacion, vozFija: p.datos.opciones.modoVoz === "fija", maxHabla: maxHabla(ctx.config.env.CLIP_MAX_SEGUNDOS),
  });
  const { audio, catalogo, escenas: servicioEscenas, proyectos } = ctx.services;

  type Voces = NonNullable<PlanProduccion["voces"]>;
  /** Voces del catálogo, por escena. Solo se graban las partes que cambiaron. */
  function encolarVoces(p: PedidoProduccion, plan: PlanVideo): Voces {
    const { proyecto: { id: groupId, datos, motor }, prefijo } = p;
    const personas = personasDe(ctx, p.proyecto, p.avatares), elegidas = p.proyecto.leer("avatar")!.personas;
    const voces: Voces = {};
    for (const { quien, partes } of plan.narraciones) {
      const locucion = { motor, pais: datos.brief.pais, voz: elegidas.find((x) => x.etiqueta === quien)!.voz, quien: personas.find((x) => x.label === quien)!.descripcion };
      const nuevas = partes.filter(({ id, texto }) => {
        const huella = resumir([texto, locucion]), previa = p.anterior?.voces?.[id];
        voces[id] = { huella, jobId: previa?.huella === huella ? previa.jobId : "" };
        return !voces[id].jobId;
      });
      if (!nuevas.length) continue;
      const narracionId = audio.encolarNarracion({ groupId, clave: `${prefijo}:${quien}`, partes: nuevas, ...locucion });
      for (const { id: parte } of nuevas)
        voces[parte]!.jobId = p.encolar({ type: TIPO_VOZ, key: `voz:${parte}:${narracionId}`, dependsOn: [narracionId], payload: { narracionId, parte } satisfies CargaVoz });
    }
    return voces;
  }

  /** Tomas y montajes con los clips vigentes. Lo que no cambió conserva su trabajo. */
  function encolarVersiones(p: PedidoProduccion, plan: PlanVideo, voces: Voces, piezas: PlanProduccion["escenas"]): PlanProduccion {
    const { proyecto: { id, datos }, encolar } = p, { guion } = plan;
    const clipDe = (numero: number) => piezas.find((x) => x.numero === numero)!.clipJobId!;
    const calidad = conCalidad(datos.calidad);
    const toma = (pieza: CargaToma) => { const payload = { ...pieza, ...calidad }; return encolar({
      type: TIPO_TOMA, key: `toma:${resumir(payload)}`, payload, dependsOn: [...new Set([...payload.cuadros, ...(payload.voz ? [payload.voz.clip] : [])])],
    }); };
    const vozDeClip = (parte: string) => {
      const h = plan.hablas.find((x) => x.tramos.some((t) => t.id === parte));
      return h && { clip: clipDe(h.numero), textos: h.tramos.map((t) => t.texto), parte: h.tramos.findIndex((t) => t.id === parte) };
    };
    const tomas = new Map(plan.tomas.map((t) => {
      const voz = vozDeClip(String(t.numero));
      const cuadros = t.cuadros.map(clipDe);
      return [t.numero, voz || cuadros.length > 1 ? toma({ cuadros, ...(voz ? { voz } : { segundos: t.segundos }) }) : cuadros[0]!];
    }));

    const formato = catalogo.formato(datos.formato);
    const brief = proyectos.brief(id);
    const escrito = p.proyecto.leer("guiones")?.guiones.find((g) => g.id === p.guionId)?.escrito ?? [];
    // Mismas reglas de oferta y precio que en la V1.
    const { titular, oferta, detalle, llamado } = cierreFiel(ctx, {
      brief, toma: 0, tomas: 1,
      item: { tematica: formato.id, cantidad: 1, angulos: [], clips: 6, voz: "cercano", indicaciones: escrito.join("\n"), guionPropio: "" },
    }, guion.cierre);
    const fotoKey = brief.fotosProducto[0], cierreMedida = ctx.services.cierres.encargar({ brief, ambito: id, motor: p.proyecto.motor }, encolar);
    const estilo = datos.opciones.estilo;
    const comun = {
      tarjeta: { titular, oferta, detalle, llamado, marca: brief.marca, destino: brief.destino, ...(fotoKey && { fotoKey }) },
      fondo: clipDe(guion.escenas.at(-1)!.numero), musica: formato.musica, ...(estilo && ESTILOS[estilo] && { estilo }), ...calidad,
      piezas: [...new Set(piezas.flatMap((x) => [x.imagenJobId!, x.clipJobId!])), ...trabajosDeCierre(cierreMedida)], ...(cierreMedida && { cierre: cierreMedida }),
    };
    const montar = (nombre: string, escenas: CargaMontaje["escenas"], vozCierre?: string) => {
      const payload: CargaMontaje = { ...comun, escenas, ...(vozCierre && { vozCierre }), piezas: [...comun.piezas, ...escenas.map((e) => e.clip)] };
      return {
        nombre, jobId: encolar({
          type: TIPO_MONTAJE, key: `montaje:${resumir(payload)}`, payload,
          dependsOn: [...new Set([...payload.piezas, comun.fondo, ...escenas.flatMap((e) => (e.voz ? [e.voz] : [])), ...(vozCierre ? [vozCierre] : [])])],
        }),
      };
    };

    const cierre = vozDeClip(CIERRE);
    const conSuVoz = (soloNarracion: boolean) => plan.tomas.map(({ numero, cuadros }) => {
      const texto = guion.escenas.find((e) => e.numero === numero)!.voz;
      if (!seDice(texto)) return { texto: "", clip: tomas.get(numero)!, muda: true };
      if (!soloNarracion) return { texto, clip: tomas.get(numero)! };
      // La toma se cortó a la medida de la otra voz: donde no se ven labios sirve mejor el clip entero.
      const suelta = cuadros.length === 1 && !plan.hablas.some((h) => h.numero === numero);
      return { texto, clip: suelta ? clipDe(numero) : tomas.get(numero)!, voz: voces[numero]!.jobId };
    });
    const versiones = [montar(plan.narrado ? VERSION.narrada : VERSION.original, conSuVoz(plan.narrado), cierre ? toma({ cuadros: [], voz: cierre }) : voces[CIERRE]?.jobId)];
    if (datos.opciones.modoVoz === "fija" && plan.hablas.length) versiones.push(montar(VERSION.fija, conSuVoz(true), voces[CIERRE]?.jobId));
    return { versiones, escenas: piezas, voces };
  }

  return {
    formatos: variante ? [variante.formato] : [...FORMATOS_PERSONAS], reutiliza: true,
    faltan(p) {
      const formato = catalogo.formato(p.datos.formato);
      const guiones = p.leer("guiones")?.guiones ?? [];
      const faltan: string[] = variante?.faltan(p) ?? [];
      if (p.datos.opciones.modoVoz === "clonada") faltan.push("Usar tu propia voz todavía no está disponible: elige otra opción de voz.");
      if (formato.personas === 2) for (const { guion } of guiones) {
        const n = hablantes(guion).length;
        if (n !== 2) faltan.push(`En «${guion.titulo}» ${n === 1 ? "habla 1 persona" : `hablan ${n} personas`} y en este formato conversan 2: corrige el guion.`);
      }
      const { choque } = letrasDe(p);
      if (formato.personas === 2 && choque) faltan.push(`«${choque[0]}» y «${choque[1]}» no pueden ser la misma persona en un guion y conversar en otro: usa los mismos dos nombres en todos los guiones.`);
      const voces = guiones.some(({ guion }) => planDe(p, guion).narraciones.length);
      for (const tipo of ["image", "video", ...(voces ? ["voice" as const] : [])] as const)
        try { ctx.engines.resolve(tipo, p.motor); } catch (e) { faltan.push((e as Error).message); }
      return faltan;
    },
    estimar(p, guion): Estimacion {
      const { visuales, narraciones, hablas, aspecto } = planDe(p, guion);
      const imagenes = visuales.filter((v) => v.imagenDe === undefined).length, clips = visuales.length;
      const aparte = narraciones.map(({ partes }) => vaPorPartes(ctx, partes, p.motor));
      const voces = narraciones.reduce((n, { partes }, i) => n + (aparte[i] ? partes.length : 1), 0);
      const revisa = !!ctx.services.revisorImagen;
      const revisiones = revisa ? imagenes : 0;
      const minimo = imagenes + clips + voces + revisiones + (revisaClips(ctx, p.motor) ? clips : 0);
      // Si el audio no se puede cortar con seguridad, cada parte se pide aparte además de la narración completa.
      const sueltas = narraciones.reduce((n, { partes }, i) => n + (!aparte[i] && partes.length > 1 ? partes.length : 0), 0);
      const { idioma } = catalogo.pais(p.datos.brief.pais);
      const detalleClips = visuales.map((v) => {
        const h = hablas.find((x) => x.numero === v.numero);
        return {
          aspect: aspecto, seconds: segundosDeClip(v.segundos ?? 0), audio: !!h,
          ...(h && { speech: { text: h.tramos.map((t) => t.texto.trim()).join(" "), language: idioma, speaker: h.quien } }),
        };
      });
      return { imagenes, clips, voces, revisiones, detalleClips, locucion: narraciones.flatMap((n) => n.partes.map((x) => x.texto)).join("\n\n"), minimo, maximo: minimo + sueltas + (revisa ? 2 * imagenes * (ctx.services.maxCorreccionesImagen ?? 0) : 0) };
    },
    producir(p) {
      const { proyecto: { id: groupId, datos, motor }, prefijo, guion } = p;
      const plan = planDe(p.proyecto, guion);
      const voces = encolarVoces(p, plan);
      const { habla, idioma } = catalogo.pais(datos.brief.pais);
      const elegidas = p.proyecto.leer("avatar")!.personas;
      const vozDe = (q: Quien) => catalogo.todo.voces.find((v) => v.id === elegidas.find((x) => x.etiqueta === q)!.voz)!;
      const hablaDe = new Map(plan.hablas.map((h) => [h.numero, h]));
      const brief = proyectos.brief(groupId);
      const personas = personasDe(ctx, p.proyecto, p.avatares);
      const comun = {
        motor, aspecto: plan.aspecto, sinReferencia: true,
        estiloVisual: [(variante ? variante.estiloVisual(p.proyecto) : comoTematica(catalogo, datos).estiloVisual) || ESTILO,
          variante ? variante.detalle?.(p.proyecto) : DETALLE[datos.formato as FormatoPersonas]].filter(Boolean).join(". "),
        producto: { nombre: brief.marca, descripcion: [brief.queVende, brief.comoFunciona].filter(Boolean).join("\n"), fotos: brief.fotosProducto },
      };
      const escenas = plan.visuales.map(({ quien: _q, nombre: _n, ...visual }): EscenaVisual => {
        // Al contar el problema, la persona aún no tiene el producto: con sus fotos delante, el modelo lo pondría en la mesa.
        const v = datos.formato === "ugc-con-producto" && visual.objetivo === "problema" ? { ...visual, nombraProducto: true } : visual;
        const h = hablaDe.get(v.numero);
        if (h) return {
          ...v, tono: `${vozDe(h.quien).prompt} Español ${habla}. Es siempre la misma voz, propia de su edad y aspecto.`,
          speech: { text: h.tramos.map((t) => t.texto.trim()).join(" "), language: idioma, voice: vozDe(h.quien).id, speaker: h.quien },
        };
        const vozJobId = plan.narrado ? voces[v.numero]?.jobId : undefined;
        return vozJobId ? { ...v, segundos: undefined, vozJobId } : v;
      });

      // Una pieza se vuelve a filmar solo si cambió algo de lo que se le pide al motor.
      const huellasDe = (e: EscenaVisual) => {
        const suya = escenas.find((x) => x.numero === (e.imagenDe ?? e.numero))!;
        const salen = (x: EscenaVisual) => personas.filter((q) => x.personas?.includes(q.label) ?? true);
        const imagen = resumir([comun, salen(suya), suya.fotograma ?? suya.queSeVe, suya.objetivo]);
        const segundos = e.segundos && segundosDeClip(e.segundos);
        return { imagen, clip: resumir([imagen, salen(e), e.queSeVe, e.objetivo, segundos, e.vozJobId && voces[e.numero]!.huella, e.tono, e.speech, ...(e.camara ? [e.camara] : []), ...Object.values(conCalidad(datos.calidad))]) };
      };
      const previas = p.anterior?.escenas ?? [];
      const nuevas: EscenaVisual[] = [];
      const piezas = escenas.map((e) => {
        const huellas = huellasDe(e);
        const igual = (que: "imagen" | "clip") => {
          const sirven = previas.filter((x) => x.huellas?.[que] === huellas[que]);
          return sirven.find((x) => x.numero === e.numero) ?? sirven[0];
        };
        const clip = igual("clip"), { imagenJobId } = clip ?? igual("imagen") ?? {};
        if (!clip) nuevas.push(imagenJobId ? { ...e, imagenDe: undefined, imagenJobId } : e);
        return { numero: e.numero, imagenJobId, clipJobId: clip?.clipJobId, huellas };
      });
      const ids = nuevas.length ? servicioEscenas.encolar({
        ...comun, calidad: datos.calidad, groupId, personas, escenas: nuevas, prefijo: p.anterior ? `${prefijo}-${randomUUID().slice(0, 8)}` : prefijo,
      }) : { imagenes: [], clips: [] };
      return encolarVersiones(p, plan, voces, piezas.map((x, i) => {
        const n = nuevas.findIndex((e) => e.numero === x.numero), { nombre } = plan.visuales[i]!;
        return { ...x, ...(n >= 0 && { imagenJobId: ids.imagenes[n]!, clipJobId: ids.clips[n]! }), ...(nombre && { nombre }) };
      }));
    },
    rehacer(p, anterior, { numero, que }) {
      const { id: groupId } = p.proyecto;
      // Cada pieza guarda con qué prefijo y número se encargó: puede venir de una producción anterior.
      const encargo = (clipJobId?: string) => ctx.queue.get(clipJobId!)!.payload as CargaClip;
      const suyo = encargo(anterior.escenas.find((e) => e.numero === numero)!.clipJobId);
      const { imagen, clip } = servicioEscenas.repetir({ groupId, prefijo: suyo.prefijo, numero: suyo.escena.numero, que, personas: personasDe(ctx, p.proyecto, p.avatares) });
      const clips = ctx.queue.group(groupId).filter((t) => t.type === TIPO_CLIP && t.status === "listo");
      const piezas = anterior.escenas.map((e) => {
        if (e.numero === numero) return { ...e, imagenJobId: imagen, clipJobId: clip };
        // Si el último cambio de otra escena no salió, vale su clip anterior.
        const { prefijo, escena } = encargo(e.clipJobId);
        const bueno = clips.findLast((t) => { const c = t.payload as CargaClip; return c.prefijo === prefijo && c.escena.numero === escena.numero; });
        return bueno ? { ...e, imagenJobId: (bueno.payload as CargaClip).imagenJobId, clipJobId: bueno.id } : e;
      });
      return encolarVersiones(p, planDe(p.proyecto, p.guion), anterior.voces ?? {}, piezas);
    },
  };
}
