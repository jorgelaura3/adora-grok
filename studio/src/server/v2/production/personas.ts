// Productor de los formatos en los que salen personas.
import { createHash } from "node:crypto";
import type { Guion } from "../../../shared/schemas.ts";
import type { Ctx } from "../../contracts.ts";
import { ESTILOS } from "../../montage/styles/index.ts";
import { TIPO_CLIP } from "../../scenes/servicio.ts";
import type { CargaClip } from "../../scenes/tipos.ts";
import { cierreFiel } from "../../v1/cierre.ts";
import { comoTematica } from "../projects/contexto.ts";
import type { Proyecto } from "../projects/tipos.ts";
import { CIERRE, FORMATOS_PERSONAS, hablantes, planear, seDice, type FormatoPersonas, type PlanVideo, type Quien } from "./plan.ts";
import type { Estimacion, PedidoProduccion, PlanProduccion, ProductorFormato } from "./tipos.ts";
import { registrarTrabajos, TIPO_MONTAJE, TIPO_TOMA, TIPO_VOZ, type CargaMontaje, type CargaToma, type CargaVoz } from "./trabajos.ts";

const ESTILO = "Video publicitario realista, luz natural";
const DETALLE: Partial<Record<FormatoPersonas, string>> = {
  moda: "Las fotos adjuntas de producto son prendas: la persona las lleva puestas tal como son, y reemplazan a la ropa de su descripción.",
  "ugc-sin-producto": "Se anuncia un servicio o producto digital: no inventes un objeto, un envase ni una pantalla con su nombre.",
};
const VERSION = { original: "Voz original", fija: "Voz fija", narrada: "Narración" };

const planDe = ({ datos }: Proyecto, guion: Guion) => planear({
  formato: datos.formato as FormatoPersonas, guion, conFotos: datos.brief.fotosProducto.length > 0,
  grabacion: datos.opciones.grabacion, vozFija: datos.opciones.modoVoz === "fija",
});

export function crearProductorPersonas(ctx: Ctx): ProductorFormato {
  registrarTrabajos(ctx);
  const { audio, avatares, catalogo, escenas: servicioEscenas, proyectos } = ctx.services;

  /** Voces del catálogo, por escena. La misma narración no se pide dos veces. */
  function encolarVoces(p: PedidoProduccion, plan: PlanVideo) {
    const { proyecto: { id: groupId, datos, motor }, prefijo } = p;
    const personas = avatares.personas(p.avatares), elegidas = p.proyecto.leer("avatar")!.personas;
    const trabajos = new Map<string, string>();
    for (const { quien, partes } of plan.narraciones) {
      const narracionId = audio.encolarNarracion({
        groupId, clave: `${prefijo}:${quien}`, partes, motor, pais: datos.brief.pais,
        voz: elegidas.find((x) => x.etiqueta === quien)!.voz, quien: personas.find((x) => x.label === quien)!.descripcion,
      });
      for (const { id: parte } of partes)
        trabajos.set(parte, p.encolar({ type: TIPO_VOZ, key: `voz:${parte}`, dependsOn: [narracionId], payload: { narracionId, parte } satisfies CargaVoz }));
    }
    return trabajos;
  }

  /** Tomas y montajes con los clips vigentes. Lo que no cambió conserva su trabajo. */
  function encolarVersiones(p: PedidoProduccion, plan: PlanVideo, voces: Map<string, string>, piezas: PlanProduccion["escenas"]): PlanProduccion {
    const { proyecto: { id, datos }, guion, encolar } = p;
    const huella = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
    const clipDe = (numero: number) => piezas.find((x) => x.numero === numero)!.clipJobId!;
    const toma = (payload: CargaToma) => encolar({
      type: TIPO_TOMA, key: `toma:${huella(payload)}`, payload, dependsOn: [...new Set([...payload.cuadros, ...(payload.voz ? [payload.voz.clip] : [])])],
    });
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
    const fotoKey = brief.fotosProducto[0];
    const estilo = datos.opciones.estilo;
    const comun = {
      tarjeta: { titular, oferta, detalle, llamado, marca: brief.marca, destino: brief.destino, ...(fotoKey && { fotoKey }) },
      fondo: clipDe(guion.escenas.at(-1)!.numero), musica: formato.musica, ...(estilo && ESTILOS[estilo] && { estilo }),
      piezas: [...new Set(piezas.flatMap((x) => [x.imagenJobId!, x.clipJobId!]))],
    };
    const montar = (nombre: string, escenas: CargaMontaje["escenas"], vozCierre?: string) => {
      const payload: CargaMontaje = { ...comun, escenas, ...(vozCierre && { vozCierre }), piezas: [...comun.piezas, ...escenas.map((e) => e.clip)] };
      return {
        nombre, jobId: encolar({
          type: TIPO_MONTAJE, key: `montaje:${huella(payload)}`, payload,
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
      return { texto, clip: suelta ? clipDe(numero) : tomas.get(numero)!, voz: voces.get(String(numero))! };
    });
    const versiones = [montar(plan.narrado ? VERSION.narrada : VERSION.original, conSuVoz(plan.narrado), cierre ? toma({ cuadros: [], voz: cierre }) : voces.get(CIERRE))];
    if (datos.opciones.modoVoz === "fija" && plan.hablas.length) versiones.push(montar(VERSION.fija, conSuVoz(true), voces.get(CIERRE)));
    return { versiones, escenas: piezas };
  }

  return {
    formatos: [...FORMATOS_PERSONAS],
    faltan(p) {
      const formato = catalogo.formato(p.datos.formato);
      const guiones = p.leer("guiones")?.guiones ?? [];
      const faltan: string[] = [];
      if (p.datos.opciones.modoVoz === "clonada") faltan.push("Usar tu propia voz todavía no está disponible: elige otra opción de voz.");
      if (formato.personas === 2) for (const { guion } of guiones) {
        const n = hablantes(guion).length;
        if (n !== 2) faltan.push(`En «${guion.titulo}» ${n === 1 ? "habla 1 persona" : `hablan ${n} personas`} y en este formato conversan 2: corrige el guion.`);
      }
      const voces = guiones.some(({ guion }) => planDe(p, guion).narraciones.length);
      for (const tipo of ["image", "video", ...(voces ? ["voice" as const] : [])] as const)
        try { ctx.engines.resolve(tipo, p.motor); } catch (e) { faltan.push((e as Error).message); }
      return faltan;
    },
    estimar(p, guion): Estimacion {
      const { visuales, narraciones } = planDe(p, guion);
      const imagenes = visuales.filter((v) => v.imagenDe === undefined).length, clips = visuales.length, voces = narraciones.length;
      const revisa = !!ctx.services.revisorImagen;
      const revisiones = revisa ? imagenes : 0;
      const minimo = imagenes + clips + voces + revisiones;
      return { imagenes, clips, voces, revisiones, minimo, maximo: minimo + (revisa ? 2 * imagenes * (ctx.services.maxCorreccionesImagen ?? 0) : 0) };
    },
    producir(p) {
      const { proyecto: { id: groupId, datos, motor }, prefijo, guion } = p;
      const formato = datos.formato as FormatoPersonas;
      const plan = planDe(p.proyecto, guion);
      const voces = encolarVoces(p, plan);
      const { habla, idioma } = catalogo.pais(datos.brief.pais);
      const elegidas = p.proyecto.leer("avatar")!.personas;
      const vozDe = (q: Quien) => catalogo.todo.voces.find((v) => v.id === elegidas.find((x) => x.etiqueta === q)!.voz)!;
      const hablaDe = new Map(plan.hablas.map((h) => [h.numero, h]));
      const brief = proyectos.brief(groupId);
      const ids = servicioEscenas.encolar({
        groupId, prefijo, motor, aspecto: plan.aspecto, personas: avatares.personas(p.avatares), sinReferencia: true,
        estiloVisual: [comoTematica(catalogo, datos).estiloVisual || ESTILO, DETALLE[formato]].filter(Boolean).join(". "),
        producto: { nombre: brief.marca, descripcion: [brief.queVende, brief.comoFunciona].filter(Boolean).join("\n"), fotos: brief.fotosProducto },
        escenas: plan.visuales.map(({ quien: _q, nombre: _n, ...v }) => {
          const h = hablaDe.get(v.numero);
          if (h) return {
            ...v, tono: `${vozDe(h.quien).prompt} Español ${habla}. Es siempre la misma voz, propia de su edad y aspecto.`,
            speech: { text: h.tramos.map((t) => t.texto.trim()).join(" "), language: idioma, voice: vozDe(h.quien).id, speaker: h.quien },
          };
          const vozJobId = plan.narrado ? voces.get(String(v.numero)) : undefined;
          return vozJobId ? { ...v, segundos: undefined, vozJobId } : v;
        }),
      });
      return encolarVersiones(p, plan, voces, plan.visuales.map((v, i) => ({
        numero: v.numero, imagenJobId: ids.imagenes[i]!, clipJobId: ids.clips[i]!, ...(v.nombre && { nombre: v.nombre }),
      })));
    },
    rehacer(p, anterior, { numero, que }) {
      const { id: groupId } = p.proyecto;
      const { imagen, clip } = servicioEscenas.repetir({ groupId, prefijo: p.prefijo, numero, que });
      const clips = ctx.queue.group(groupId).filter((t) => t.type === TIPO_CLIP && t.status === "listo" && (t.payload as CargaClip).prefijo === p.prefijo);
      const piezas = anterior.escenas.map((e) => {
        if (e.numero === numero) return { ...e, imagenJobId: imagen, clipJobId: clip };
        // Si el último cambio de otra escena no salió, vale su clip anterior.
        const bueno = clips.findLast((t) => (t.payload as CargaClip).escena.numero === e.numero);
        return bueno ? { ...e, imagenJobId: (bueno.payload as CargaClip).imagenJobId, clipJobId: bueno.id } : e;
      });
      const plan = planDe(p.proyecto, p.guion);
      return encolarVersiones(p, plan, encolarVoces(p, plan), piezas);
    },
  };
}
