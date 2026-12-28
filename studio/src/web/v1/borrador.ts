// Datos del asistente: borrador guardado, validación por paso y armado del pedido. Sin React.
import type { Catalogo, Tematica } from "../../shared/catalog.ts";
import { z } from "zod";
import { AssetKey, CALIDAD_NORMAL, CALIDADES, conCalidad, MAX_CLIPS, MAX_FOTOS, MAX_GUION_PROPIO, MAX_VIDEOS_POR_PEDIDO, USOS_IMAGEN, type Calidad, type Angulo, type Brief, type CierreMedida, type ItemCarrito, type PedidoV1 } from "../../shared/schemas.ts";
import { escenasPara, medidaPropia, rangoDe, fueraDeRango, segundosHablados } from "../../server/script/duracion.ts";
import { dividirTexto, palabras } from "../../server/script/reparto.ts";
import { SEGUNDOS_CIERRE, SEGUNDOS_POR_ESCENA } from "../../server/script/revision.ts";

export const PASOS = [
  { id: "tematica", nombre: "Temática" }, { id: "guion", nombre: "Guion" }, { id: "negocio", nombre: "Negocio" },
  { id: "voz", nombre: "Duración y voz" }, { id: "angulos", nombre: "Ángulos" }, { id: "resumen", nombre: "Resumen" },
] as const;
export type Paso = (typeof PASOS)[number]["id"];

export const LIMITE = {
  marca: 100, queVende: 500, publico: 200, dolor: 800, oferta: 300, comoFunciona: 1200,
  precio: 100, prohibido: 800, indicaciones: 1500, guionPropio: MAX_GUION_PROPIO, beneficio: 120, boton: 60, instrucciones: 1500,
} as const;
export const MAX = { fotos: MAX_FOTOS, beneficios: 6, porLinea: 10, angulosPorItem: 10, items: 20, videos: MAX_VIDEOS_POR_PEDIDO, vistos: 40 } as const;

/** La llamada a la acción mientras se escribe. */
export interface CierreEditable { boton: string; instrucciones: string; imagen: { key: string; nombre: string } | null; usoImagen: CierreMedida["usoImagen"] }
const SIN_CIERRE: CierreEditable = { boton: "", instrucciones: "", imagen: null, usoImagen: "referencia" };
export const aCierreEditable = (c?: CierreMedida): CierreEditable =>
  (c ? { boton: c.boton, instrucciones: c.instrucciones, usoImagen: c.usoImagen, imagen: c.imagen ? { key: c.imagen, nombre: "de la llamada a la acción" } : null } : SIN_CIERRE);
/** Lo que se envía; nada si queda como siempre. */
export function cierreDe({ imagen, usoImagen, ...c }: CierreEditable): CierreMedida | undefined {
  const boton = c.boton.trim(), instrucciones = c.instrucciones.trim();
  return boton || instrucciones || imagen ? { boton, instrucciones, ...(imagen && { imagen: imagen.key }), usoImagen: imagen ? usoImagen : "referencia" } : undefined;
}
/** En una línea, para los resúmenes. */
export function resumirCierre({ boton, instrucciones, imagen, usoImagen }: CierreEditable): string {
  const talCual = imagen && usoImagen === "tal_cual";
  return [boton.trim() && `Botón «${boton.trim()}»`, imagen && (talCual ? "tu imagen tal cual" : "con el diseño de tu imagen"), !talCual && instrucciones.trim()].filter(Boolean).join(". ");
}

export interface AnguloEditable extends Angulo {
  id: string; elegido: boolean;
  /** Huella del negocio para el que se pensó. Los escritos por la persona no la llevan. */
  para?: string;
}
/** Anuncio analizado cuya estructura se va a usar. */
export interface Referencia { id: string; key: string; nombre: string; clips: number; segundos: number }
export interface Borrador {
  paso: Paso;
  tematicas: string[];
  referencia: Referencia | null;
  modo: "ia" | "propio";
  guionPropio: string;
  marca: string; queVende: string; publico: string; dolor: string; oferta: string; comoFunciona: string;
  /** Uno por línea. */
  beneficios: string;
  precio: string; mostrarPrecio: boolean; prohibido: string; indicaciones: string;
  pais: string; destino: string; voz: string;
  fotos: { key: string; nombre: string }[];
  cierre: CierreEditable;
  /** Escenas elegidas por temática; si falta, se usa la duración intermedia. */
  clips: Record<string, number>;
  /** Segundos escritos por la persona, por temática. Si hay, mandan sobre `clips`. */
  segundos: Record<string, string>;
  angulos: AnguloEditable[];
  /** Ganchos ya mostrados, para no repetirlos. */
  vistos: string[];
  /** Pedido de ángulos en curso; permite retomarlo al recargar. */
  consulta: string | null;
  /** Huella del negocio con el que se pidió `consulta`. */
  consultaPara: string;
  /** Último pedido enviado sin respuesta: si se envía otra vez igual, lleva el mismo id y no se crea dos veces. */
  envio: { id: string; pedido: string } | null;
  /** Copias por línea del carrito; si falta, es 1. */
  cantidades: Record<string, number>;
  /** Con qué se hacen los videos; null = el de por defecto. */
  motor: string | null;
  calidad: Calidad;
  /** Ver un borrador animado y aprobarlo antes de crear los clips. */
  boceto: boolean;
}
export const VACIO: Borrador = {
  paso: "tematica", tematicas: [], referencia: null, modo: "ia", guionPropio: "",
  marca: "", queVende: "", publico: "", dolor: "", oferta: "", comoFunciona: "", beneficios: "",
  precio: "", mostrarPrecio: false, prohibido: "", indicaciones: "", pais: "LA", destino: "whatsapp", voz: "cercano",
  fotos: [], cierre: SIN_CIERRE, clips: {}, segundos: {}, angulos: [], vistos: [], consulta: null, consultaPara: "", envio: null, cantidades: {}, motor: null, calidad: CALIDAD_NORMAL, boceto: true,
};

const CLAVE = "studio.v1.borrador";
export function guardar(b: Borrador) {
  try { localStorage.setItem(CLAVE, JSON.stringify(b)); } catch { /* sin almacenamiento se sigue en memoria */ }
}
export function leer(cat: Catalogo): Borrador {
  let previo: unknown;
  try { previo = JSON.parse(localStorage.getItem(CLAVE) ?? "null"); } catch { /* dañado o bloqueado */ }
  return ajustarAlCatalogo(combinar(previo), cat);
}
const texto = z.string().catch("");
/** Quita de la lista solo los elementos que no sirven. */
const lista = <T extends z.ZodType>(elemento: T) => z.array(z.unknown()).catch([])
  .transform((xs) => xs.flatMap((x): z.output<T>[] => { const r = elemento.safeParse(x); return r.success ? [r.data] : []; }));
const numeros = (min: number, max: number) => z.record(z.string(), z.unknown()).catch({})
  .transform((r) => Object.fromEntries(Object.entries(r).filter((e): e is [string, number] => Number.isInteger(e[1]) && (e[1] as number) >= min && (e[1] as number) <= max)));
const Guardado = z.object({
  paso: z.enum(PASOS.map((p) => p.id)).catch(VACIO.paso), tematicas: lista(z.string()),
  referencia: z.object({ id: z.string().min(1), key: AssetKey, nombre: texto, clips: z.number().int().min(3).max(15), segundos: z.number().positive() }).nullable().catch(null),
  modo: z.enum(["ia", "propio"]).catch(VACIO.modo), guionPropio: texto,
  marca: texto, queVende: texto, publico: texto, dolor: texto, oferta: texto, comoFunciona: texto, beneficios: texto,
  precio: texto, mostrarPrecio: z.boolean().catch(false), prohibido: texto, indicaciones: texto,
  pais: z.string().catch(VACIO.pais), destino: z.string().catch(VACIO.destino), voz: z.string().catch(VACIO.voz),
  fotos: lista(z.object({ key: AssetKey, nombre: z.string().catch("sin nombre") })),
  cierre: z.object({
    boton: texto, instrucciones: texto, imagen: z.object({ key: AssetKey, nombre: texto }).nullable().catch(null), usoImagen: z.enum(USOS_IMAGEN).catch("referencia"),
  }).catch(SIN_CIERRE),
  clips: numeros(3, 15), segundos: z.record(z.string(), z.unknown()).catch({}).transform((r) => Object.fromEntries(Object.entries(r).filter((e): e is [string, string] => typeof e[1] === "string"))),
  angulos: lista(z.object({
    id: z.string().min(1).catch(() => crypto.randomUUID()), elegido: z.boolean().catch(false),
    nombre: texto, gancho: texto, motivacion: texto, situacion: texto, para: z.string().optional().catch(undefined),
  })),
  vistos: lista(z.string().max(1000)),
  consulta: z.string().min(1).nullable().catch(null), consultaPara: texto,
  envio: z.object({ id: z.string().min(1).max(100), pedido: z.string() }).nullable().catch(null),
  cantidades: numeros(0, MAX.porLinea), motor: z.string().min(1).nullable().catch(null), calidad: z.enum(CALIDADES).catch(VACIO.calidad), boceto: z.boolean().optional().catch(undefined),
});
/** Un borrador dañado o de otra versión no rompe la pantalla: se pierde solo la parte que no se entiende. */
export function combinar(previo: unknown): Borrador {
  const { boceto, ...b } = Guardado.parse(previo && typeof previo === "object" ? previo : {});
  // Un pedido enviado sin respuesta antes de existir esta opción debe repetirse idéntico, o se crearía dos veces.
  return { ...b, boceto: boceto ?? !b.envio };
}
function ajustarAlCatalogo(b: Borrador, cat: Catalogo): Borrador {
  const uno = (lista: { id: string }[], id: string, base: string) => [id, base].find((x) => lista.some((o) => o.id === x)) ?? lista[0]?.id ?? "";
  return {
    ...b,
    tematicas: elegidas(b, cat).map((t) => t.id),
    pais: uno(cat.paises, b.pais, VACIO.pais), destino: uno(cat.destinos, b.destino, VACIO.destino), voz: uno(cat.voces, b.voz, VACIO.voz),
  };
}
/** Tras crear se conservan los datos del negocio, que suelen servir para el próximo pedido. */
export const paraOtroPedido = (b: Borrador): Borrador =>
  ({ ...b, paso: "tematica", tematicas: [], modo: "ia", guionPropio: "", clips: {}, segundos: {}, angulos: [], vistos: [], consulta: null, consultaPara: "", envio: null, cantidades: {} });

/** Queda fuera la que parte de un anuncio, que se elige aparte. */
export const disponibles = (cat: Catalogo) => cat.tematicas.filter((t) => t.grupo !== "referencia");
export const deReferencia = (cat: Catalogo) => cat.tematicas.find((t) => t.grupo === "referencia");
export const elegidas = (b: Borrador, cat: Catalogo) =>
  [...disponibles(cat), ...(b.referencia ? [deReferencia(cat)] : [])].filter((t) => t !== undefined && b.tematicas.includes(t.id)) as Tematica[];
export const pasosDe = (b: Borrador) => PASOS.filter((p) => p.id !== "angulos" || b.modo === "ia");

/** Estimado con los mismos supuestos que el guionista del servidor. */
export const segundos = (clips: number) => clips * SEGUNDOS_POR_ESCENA + SEGUNDOS_CIERRE;
export interface OpcionDuracion { nombre: string; clips: number }
/** Hasta tres largos dentro de la duración ideal de la temática. */
export function duraciones(t: Tematica): OpcionDuracion[] {
  const [min, max] = t.duracionIdeal ?? [16, 64];
  const n = Array.from({ length: 13 }, (_, i) => i + 3).filter((c) => segundos(c) >= min && segundos(c) <= max);
  if (!n.length) n.push(Math.min(15, Math.max(3, Math.round((max - SEGUNDOS_CIERRE) / SEGUNDOS_POR_ESCENA))));
  if (n.length === 1) return [{ nombre: "Ideal", clips: n[0]! }];
  if (n.length === 2) return [{ nombre: "Corta", clips: n[0]! }, { nombre: "Larga", clips: n[1]! }];
  return [{ nombre: "Corta", clips: n[0]! }, { nombre: "Media", clips: n[(n.length - 1) >> 1]! }, { nombre: "Larga", clips: n.at(-1)! }];
}
export function medirGuion(texto: string) {
  const cuenta = palabras(texto).length;
  const s = segundosHablados(texto), ideales = Math.max(3, escenasPara(s, Math.ceil));
  return { palabras: cuenta, segundos: s, clips: cuenta ? Math.min(MAX_CLIPS, Math.max(3, dividirTexto(texto, ideales).length)) : 3 };
}
/** Lo que escribió la persona, tal cual; undefined si eligió una de las duraciones sugeridas. */
export const escritos = (b: Borrador, t: Tematica) => (b.modo === "ia" && t.grupo !== "referencia" ? b.segundos[t.id] : undefined);
/** Por qué no sirven unos segundos escritos por la persona, o undefined. */
export function errorDeSegundos(texto: string, tipo?: Tematica["tipoEscena"]): string | undefined {
  const { min, max } = rangoDe(tipo);
  return !/^\d+$/.test(texto.trim()) || fueraDeRango(Number(texto), tipo) ? `Escribe un número de ${min} a ${max} segundos.` : undefined;
}
function segundosPropios(b: Borrador, t: Tematica): number | undefined {
  const texto = escritos(b, t);
  return texto === undefined || errorDeSegundos(texto, t.tipoEscena) ? undefined : Number(texto);
}
export function clipsDe(b: Borrador, t: Tematica) {
  if (b.modo === "propio") return medirGuion(b.guionPropio).clips;
  if (t.grupo === "referencia" && b.referencia) return b.referencia.clips;
  const propios = segundosPropios(b, t);
  if (propios) return medidaPropia(propios, t.tipoEscena).clips;
  const ops = duraciones(t);
  return ops.find((o) => o.clips === b.clips[t.id])?.clips ?? ops[(ops.length - 1) >> 1]!.clips;
}

export const segundosDe = (b: Borrador, t: Tematica) => (t.grupo === "referencia" && b.referencia ? b.referencia.segundos : segundosPropios(b, t) ?? segundos(clipsDe(b, t)));
/** Deja el asistente listo para seguir con la estructura de un anuncio. */
export function usarReferencia(referencia: Referencia, cat: Catalogo) {
  const b = leer(cat);
  const { id } = deReferencia(cat)!;
  guardar({ ...b, referencia, paso: "guion", tematicas: [...b.tematicas.filter((t) => t !== id), id] });
}

/** Cambia cuando los ángulos ya pensados pueden hablar de otro producto o de otra gente. */
export const negocioDe = (b: Borrador) => JSON.stringify([b.marca, b.queVende, b.publico].map((t) => t.trim()));
export const desactualizado = (a: AnguloEditable, b: Borrador) => a.para !== undefined && a.para !== negocioDe(b);

export const listaBeneficios = (b: Borrador) => b.beneficios.split("\n").map((l) => l.trim()).filter(Boolean);

export interface Linea { id: string; tematica: Tematica; angulo?: AnguloEditable; cantidad: number }
export function lineas(b: Borrador, cat: Catalogo): Linea[] {
  const angulos = b.modo === "ia" ? b.angulos.filter((a) => a.elegido) : [undefined];
  return elegidas(b, cat).flatMap((tematica) => angulos.map((angulo) => {
    const id = `${tematica.id}|${angulo?.id ?? "propio"}`;
    return { id, tematica, angulo, cantidad: b.cantidades[id] ?? 1 };
  }));
}
export const totalVideos = (ls: Linea[]) => ls.reduce((s, l) => s + l.cantidad, 0);

export type Errores = Record<string, string>;
export function validar(paso: Paso, b: Borrador, cat: Catalogo, subiendo = 0): Errores {
  const e: Errores = {};
  if (paso === "tematica" && !elegidas(b, cat).length) e.tematicas = "Elige al menos una temática para seguir.";
  if (paso === "guion" && b.modo === "propio" && !palabras(b.guionPropio).length) e.guionPropio = "Pega o escribe tu guion.";
  if (paso === "guion" && b.modo === "propio") for (const t of elegidas(b, cat)) {
    const s = segundosHablados(b.guionPropio, t.tipoEscena), { max } = rangoDe(t.tipoEscena);
    if (s > max) e.guionPropio = `Tu texto dura unos ${s} segundos en «${t.nombre}» y un video llega a ${max}. Acórtalo.`;
  }
  if (paso === "voz") for (const t of elegidas(b, cat)) {
    const texto = escritos(b, t), mal = texto !== undefined && errorDeSegundos(texto, t.tipoEscena);
    if (mal) e[`segundos-${t.id}`] = mal;
  }
  if (paso === "negocio") {
    if (!b.marca.trim()) e.marca = "Escribe el nombre de tu marca o producto.";
    if (!b.queVende.trim()) e.queVende = "Cuenta qué vendes.";
    if (b.modo === "ia") {
      if (!b.publico.trim()) e.publico = "Di a quién le hablas.";
      if (!b.dolor.trim()) e.dolor = "Describe el problema que resuelves.";
      if (!b.oferta.trim()) e.oferta = "Escribe qué ofreces en el anuncio.";
    }
    const lista = listaBeneficios(b);
    if (lista.length > MAX.beneficios) e.beneficios = `Deja ${MAX.beneficios} beneficios como máximo; escribiste ${lista.length}.`;
    else if (lista.some((x) => x.length > LIMITE.beneficio)) e.beneficios = `Cada beneficio admite hasta ${LIMITE.beneficio} caracteres.`;
    if (b.mostrarPrecio && !b.precio.trim()) e.precio = "Escribe el precio o desmarca la opción de mostrarlo.";
    if (subiendo) e.fotos = "Espera a que terminen de subir tus imágenes.";
  }
  if (paso === "angulos") {
    const dentro = b.angulos.filter((a) => a.elegido);
    if (!dentro.length) e.angulos = "Marca al menos un ángulo o escribe el tuyo.";
    else if (dentro.some((a) => desactualizado(a, b))) e.angulos = "Hay ángulos marcados que se pensaron para otros datos. Pide ideas nuevas, desmárcalos o confirma que sirven.";
    for (const a of dentro) if (!a.gancho.trim()) e[`gancho-${a.id}`] = "Escribe la frase con la que empieza el video.";
  }
  if (paso === "resumen") {
    const total = totalVideos(lineas(b, cat));
    if (!total) e.carrito = "Deja al menos un video en el pedido.";
    else if (total > MAX.videos) e.carrito = `Un pedido admite hasta ${MAX.videos} videos. Quita ${total - MAX.videos}.`;
    else if (armarPedido(b, cat).carrito.length > MAX.items) e.carrito = "Son demasiados videos para un solo pedido. Quita algunos.";
  }
  return e;
}

export function armarBrief(b: Borrador): Brief {
  const cierre = cierreDe(b.cierre);
  const t = (s: string) => s.trim();
  return {
    marca: t(b.marca), queVende: t(b.queVende), publico: t(b.publico), dolor: t(b.dolor), oferta: t(b.oferta), comoFunciona: t(b.comoFunciona),
    beneficios: listaBeneficios(b), pais: b.pais as Brief["pais"], destino: b.destino as Brief["destino"],
    mostrarPrecio: b.mostrarPrecio, precio: t(b.precio), prohibido: t(b.prohibido), indicaciones: t(b.indicaciones),
    fotosProducto: b.fotos.map((f) => f.key), ...(cierre && { cierre }),
  };
}
const limpiar = (a: AnguloEditable): Angulo => {
  const gancho = a.gancho.trim();
  return { nombre: a.nombre.trim() || gancho.slice(0, 60), motivacion: a.motivacion.trim(), gancho, situacion: a.situacion.trim() };
};
const itemDe = (b: Borrador, t: Tematica): ItemCarrito => {
  const propios = segundosPropios(b, t);
  return {
    tematica: t.id, clips: Math.max(3, clipsDe(b, t)), ...(propios && { segundos: propios }), voz: b.voz as ItemCarrito["voz"], indicaciones: "", guionPropio: "", angulos: [], cantidad: 1,
    ...(t.grupo === "referencia" && { referencia: b.referencia!.key }),
  };
};
export type PedidoArmado = Pick<PedidoV1, "brief" | "carrito" | "motor"> & { calidad?: Calidad; boceto?: boolean };
export function armarPedido(b: Borrador, cat: Catalogo): PedidoArmado {
  const ls = lineas(b, cat).filter((l) => l.cantidad > 0);
  const carrito = elegidas(b, cat).flatMap((t): ItemCarrito[] => {
    const base = itemDe(b, t);
    const suyas = ls.filter((l) => l.tematica.id === t.id);
    if (b.modo === "propio") return suyas.map((l) => ({ ...base, cantidad: l.cantidad, guionPropio: b.guionPropio.trim() }));
    // Cada ángulo es un video, así que las copias se piden repitiéndolo.
    const angulos = suyas.flatMap((l) => Array<Angulo>(l.cantidad).fill(limpiar(l.angulo!)));
    return Array.from({ length: Math.ceil(angulos.length / MAX.angulosPorItem) }, (_, i) =>
      ({ ...base, angulos: angulos.slice(i * MAX.angulosPorItem, (i + 1) * MAX.angulosPorItem) }));
  });
  return { brief: armarBrief(b), carrito, ...(b.motor && { motor: b.motor }), ...conCalidad(b.calidad), ...(b.boceto && { boceto: true }) };
}
/** Para ver el precio antes de elegir los ángulos: mientras no haya ninguno, un video por temática. */
export const pedidoDePrueba = (b: Borrador, cat: Catalogo): PedidoArmado => {
  const p = armarPedido(b, cat);
  return p.carrito.length ? p : { ...p, carrito: elegidas(b, cat).map((t) => itemDe(b, t)) };
};

/** El mismo pedido conserva su id aunque se recargue la página; si cambió algo, es otro pedido. */
export function prepararEnvio(b: Borrador, cat: Catalogo): NonNullable<Borrador["envio"]> {
  const pedido = JSON.stringify(armarPedido(b, cat));
  return b.envio?.pedido === pedido ? b.envio : { id: crypto.randomUUID(), pedido };
}
