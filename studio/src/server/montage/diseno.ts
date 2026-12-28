// Cierre a medida: la IA decide la composición y el código la corrige y escribe los textos.
import { z } from "zod";
import { ajustar, dibujarPuntos, enPalabras, guardarPng, limpiar, medirTexto, texto, type Peso, type TextoAjustado } from "./dibujo.ts";
import type { Lienzo } from "./ffmpeg.ts";
import { globo, incrustar, type TextosTarjeta } from "./tarjeta.ts";

const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const entre = (min: number, max: number) => z.number().transform((n) => Math.min(max, Math.max(min, n))).pipe(z.number());
/** Fuera de rango se recorta: no vale la pena pedir otro diseño por eso. */
const Pct = entre(-60, 160);

export const BLOQUES = ["marca", "titular", "precio", "oferta", "detalle", "boton", "extra", "foto"] as const;
const Placa = z.object({
  forma: z.enum(["recta", "redondeada", "pildora", "circulo", "estrella"]),
  relleno: Color.nullable(),
  borde: Color.nullable(),
});
const Bloque = z.object({
  que: z.enum(BLOQUES),
  texto: z.string().max(120),
  x: Pct, y: Pct, ancho: Pct, alto: Pct,
  alinear: z.enum(["izquierda", "centro", "derecha"]),
  /** Tope de la letra, en % del alto; la caja puede pedir menos. */
  tamano: entre(1.6, 14),
  peso: z.enum(["normal", "fuerte"]),
  mayusculas: z.boolean(),
  color: Color,
  giro: entre(-8, 8),
  icono: z.enum(["ninguno", "mensaje", "flecha"]),
  placa: Placa.nullable(),
});
const Forma = z.object({
  tipo: z.enum(["rectangulo", "circulo"]), x: Pct, y: Pct, ancho: Pct, alto: Pct,
  color: Color, opacidad: entre(0, 1), redondeo: entre(0, 50), giro: entre(-90, 90),
});
/** Medidas en % del lienzo: el mismo diseño sirve para cualquier tamaño de video. */
export const DisenoCierre = z.object({
  fondo: z.object({
    tipo: z.enum(["liso", "degradado", "foto", "video", "escena"]),
    colores: z.array(Color).min(1).max(3), angulo: entre(0, 360),
    /** Qué imagen crear, solo con `escena`. */
    escena: z.string().max(800),
    velo: z.object({ color: Color, opacidad: entre(0, 1) }),
    patron: z.enum(["ninguno", "puntos", "rayas", "rayos"]), colorPatron: Color,
  }),
  formas: z.array(Forma).max(10),
  bloques: z.array(Bloque).min(1).max(12),
});
export type DisenoCierre = z.infer<typeof DisenoCierre>;
type BloqueDiseno = DisenoCierre["bloques"][number];
type Placa = z.infer<typeof Placa>;

const H = 1920;
/** Lo que la red social no tapa: igual que en la tarjeta de siempre. */
const ZONA = { x0: 0.08, x1: 0.92, y0: 0.1, y1: 0.8 };
const AIRE = 24;
const MINIMO: Record<BloqueDiseno["que"], number> = { marca: 30, titular: 44, precio: 48, oferta: 34, detalle: 30, boton: 36, extra: 30, foto: 0 };
/** Cuánto de la foto puede tapar un sello, como el de la oferta. */
const TAPAR_FOTO = 0.25;

const comillas = (t: string) => [...t.matchAll(/["“«]([^"“”«»]{1,120})["”»]/g)].map((m) => m[1]!.trim()).filter(Boolean);
/** Lo que la persona pidió escribir tal cual. */
export const textosPedidos = (instrucciones = "") => comillas(instrucciones);

export interface Puesto { b: BloqueDiseno; texto: string; x: number; y: number; w: number; h: number; min: number }

const selladora = (p: Placa | null) => p?.forma === "circulo" || p?.forma === "estrella";
/** Lo que queda para el texto dentro de su placa. */
function dentro(b: BloqueDiseno, w: number, h: number) {
  if (!b.placa) return { w, h };
  if (selladora(b.placa)) { const s = Math.min(w, h); return { w: s * 0.76, h: s * 0.52 }; }
  const px = Math.min(w * 0.12, b.placa.forma === "pildora" ? 60 : 44);
  return { w: w - 2 * px, h: h - 2 * Math.min(h * 0.16, 26) };
}
const iconoDe = (b: BloqueDiseno, tam: number) => (b.icono === "ninguno" || b.que === "foto" ? 0 : tam * 1.75);
const pesoDe = (b: BloqueDiseno): Peso => (b.peso === "fuerte" ? 800 : 500);
const INTER = 1.16;
const PLACA: Placa = { forma: "redondeada", relleno: "#111111", borde: null };
function altoMinimo(b: BloqueDiseno, t: string, w: number, holgado = false): number {
  // Un texto sobre una imagen puede acabar necesitando su propia placa.
  if (holgado && !b.placa) b = { ...b, placa: PLACA };
  const min = MINIMO[b.que], util = dentro(b, w, 1e4).w - iconoDe(b, min);
  const { alto } = ajustar(t, { ancho: util, alto: Infinity, max: min, min, peso: pesoDe(b), interlinea: INTER, monedas: true });
  return alto + (b.placa ? 52 : 4);
}
const cruza = (a: Puesto, b: Puesto) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
const seEnciman = (a: Puesto, b: Puesto) => cruza(a, b) > 1 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1;
/** Un sello con color propio sobre una esquina de la foto se lee y es parte del diseño. */
function selloSobreFoto(a: Puesto, b: Puesto): boolean {
  const [foto, otro] = a.b.que === "foto" ? [a, b] : [b, a];
  if (foto.b.que !== "foto" || !["precio", "oferta", "extra"].includes(otro.b.que) || !otro.b.placa?.relleno) return false;
  return cruza(a, b) * (Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) <= foto.w * foto.h * TAPAR_FOTO;
}

const BOTON: BloqueDiseno = {
  que: "boton", texto: "", x: 12, y: 70, ancho: 76, alto: 8, alinear: "centro", tamano: 3, peso: "fuerte", mayusculas: false,
  color: "#ffffff", giro: 0, icono: "ninguno", placa: { forma: "pildora", relleno: "#111111", borde: null },
};

/** Pone cada bloque dentro de la zona segura y sin encimarse, con sitio para leer su texto completo. Siempre incluye el botón. */
export function componer(diseno: DisenoCierre, textos: TextosTarjeta, o: { W: number; foto: boolean; pedidos?: string[] }): Puesto[] {
  const { W } = o, x0 = W * ZONA.x0, x1 = W * ZONA.x1, y0 = H * ZONA.y0, y1 = H * ZONA.y1;
  const propio: Record<string, string | undefined> = { ...textos, boton: textos.llamado };
  const usados = new Set<string>(), holgado = !["liso", "degradado"].includes(diseno.fondo.tipo) || diseno.formas.length > 0;
  const lista = diseno.bloques.some((b) => b.que === "boton") ? diseno.bloques : [...diseno.bloques, BOTON];
  const puestos = lista.flatMap((original): Puesto[] => {
    const b = original.que === "foto" || !selladora(original.placa) || Math.min((original.ancho * W) / 100, (original.alto * H) / 100) >= 200
      ? original : { ...original, placa: { ...original.placa!, forma: "redondeada" as const } };
    const pedido = o.pedidos?.includes(b.texto.trim()) ? b.texto : "";
    const dice = limpiar(b.que === "foto" ? "" : b.que === "extra" ? pedido : b.que === "titular" ? pedido || textos.titular : propio[b.que] ?? "");
    const id = b.que === "extra" ? `extra:${dice}` : b.que;
    if (usados.has(id) || (b.que === "foto" ? !o.foto : !dice)) return [];
    usados.add(id);
    const t = b.mayusculas ? dice.toLocaleUpperCase("es") : dice, min = MINIMO[b.que];
    let w = Math.min(x1 - x0, Math.max((b.ancho * W) / 100, W * 0.26)), x = (b.x * W) / 100, bloque = b;
    if (b.que === "foto") w = Math.max(w, 200);
    else {
      // La palabra más larga debe caber entera al tamaño mínimo.
      const larga = Math.max(...enPalabras(t, true).map((p) => medirTexto(p, min, pesoDe(b)))) + iconoDe(b, min) + 4;
      if (dentro(b, w, (b.alto * H) / 100).w < larga) {
        if (selladora(b.placa)) bloque = { ...b, placa: { ...b.placa!, forma: "redondeada" } };
        w = Math.min(x1 - x0, Math.max(w, larga + (b.placa ? 124 : 0)));
      }
    }
    let h = (b.alto * H) / 100, minimo = b.que === "foto" ? 260 : altoMinimo(bloque, t, w, holgado);
    if (selladora(bloque.placa) && b.que !== "foto") {
      const lado = Math.min(w, h);
      if (altoMinimo({ ...bloque, placa: null }, t, dentro(bloque, lado, lado).w) > dentro(bloque, lado, lado).h) {
        bloque = { ...bloque, placa: { ...bloque.placa!, forma: "redondeada" } };
        minimo = altoMinimo(bloque, t, w);
      } else { minimo = lado; h = lado; x += (w - lado) / 2; w = lado; }
    }
    h = Math.min(y1 - y0, Math.max(h, minimo));
    return [{ b: bloque, texto: t, x: Math.min(x1 - w, Math.max(x0, x)), y: Math.min(y1 - h, Math.max(y0, (b.y * H) / 100)), w, h, min: Math.min(minimo, y1 - y0) }];
  }).sort((a, b) => a.y - b.y);

  // Primero se separan hacia abajo; si no caben, se juntan y se achican poco a poco, sin pasar del mínimo que se lee.
  for (let f = 1; ; f -= 0.05) {
    const hechos: Puesto[] = [];
    for (const p of puestos) {
      const q = { ...p, y: y0 + (p.y - y0) * Math.max(0, f), h: Math.max(p.min, p.h * Math.max(0, f)) };
      for (;;) {
        const choque = hechos.find((x) => seEnciman(x, q) && !selloSobreFoto(x, q));
        if (!choque) break;
        q.y = choque.y + choque.h + AIRE * Math.max(0.3, f);
      }
      hechos.push(q);
    }
    if (f <= 0 || hechos.every((p) => p.y + p.h <= y1 + 0.5)) return hechos;
  }
}

/** Luminancia relativa y contraste, como los define WCAG. */
const lineal = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luz = (r: number, g: number, b: number) => 0.2126 * lineal(r / 255) + 0.7152 * lineal(g / 255) + 0.0722 * lineal(b / 255);
const luzDe = (c: string) => luz(parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16));
const contraste = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const CLARO = "#ffffff", OSCURO = "#111111";
/** Letra grande y gruesa se lee con menos contraste. */
const exigido = (a: TextoAjustado, peso: Peso) => (a.tam >= 52 && peso === 800 ? 3 : 4.5);
/** El color pedido si se lee sobre todo lo que tiene debajo; si no, blanco o casi negro. `null`: ninguno se lee. */
function legible(color: string, debajo: number[], minimo: number): string | null {
  const peor = (c: string) => Math.min(...debajo.map((l) => contraste(luzDe(c), l)));
  if (peor(color) >= minimo) return color;
  const otro = peor(CLARO) >= peor(OSCURO) ? CLARO : OSCURO;
  return peor(otro) >= minimo ? otro : null;
}

type Incrustada = Awaited<ReturnType<typeof incrustar>>;
const FILTROS = `<filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="30"/></filter>
  <filter id="s" x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur stdDeviation="20"/></filter>`;

function dibujarFondo({ fondo, formas }: DisenoCierre, W: number, imagen: Incrustada | null): string {
  const todo = `width="${W}" height="${H}"`, [c1, c2 = c1, c3] = fondo.colores as [string, string?, string?];
  let s = `<defs>${FILTROS}<linearGradient id="f" gradientTransform="rotate(${fondo.angulo} 0.5 0.5)"><stop offset="0" stop-color="${c1}"/>${
    c3 ? `<stop offset="0.5" stop-color="${c2}"/>` : ""}<stop offset="1" stop-color="${c3 ?? c2}"/></linearGradient>
    <pattern id="p" width="64" height="64" patternUnits="userSpaceOnUse"${fondo.patron === "rayas" ? ' patternTransform="rotate(45)"' : ""}>${
    fondo.patron === "rayas" ? `<rect width="28" height="64" fill="${fondo.colorPatron}"/>` : `<circle cx="32" cy="32" r="9" fill="${fondo.colorPatron}"/>`}</pattern></defs>
    <rect ${todo} fill="${fondo.tipo === "liso" ? c1 : "url(#f)"}"/>`;
  if (imagen) s += `<image href="${imagen.href}" ${todo} preserveAspectRatio="xMidYMid slice"/><rect ${todo} fill="${fondo.velo.color}" opacity="${fondo.velo.opacidad}"/>`;
  if (fondo.patron === "rayos") {
    const cx = W / 2, cy = H * 0.42, r = 2400, n = 12;
    s += `<g opacity="0.3" fill="${fondo.colorPatron}">${Array.from({ length: n }, (_, i) => {
      const p = (k: number) => { const a = (Math.PI * 2 * (i + k)) / n; return `${cx + r * Math.cos(a)} ${cy + r * Math.sin(a)}`; };
      return `<path d="M${cx} ${cy}L${p(0)}L${p(0.5)}Z"/>`;
    }).join("")}</g>`;
  } else if (fondo.patron !== "ninguno") s += `<rect ${todo} fill="url(#p)" opacity="0.28"/>`;
  for (const f of formas) {
    const w = (f.ancho * W) / 100, h = (f.alto * H) / 100, x = (f.x * W) / 100, y = (f.y * H) / 100, r = Math.max(0, w) / 2;
    if (w <= 0 || h <= 0) continue;
    s += f.tipo === "circulo" ? `<circle cx="${x + r}" cy="${y + r}" r="${r}" fill="${f.color}" opacity="${f.opacidad}"/>`
      : `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${(Math.min(w, h) * f.redondeo) / 100}" fill="${f.color}" opacity="${f.opacidad}" transform="rotate(${f.giro} ${x + w / 2} ${y + h / 2})"/>`;
  }
  return s;
}

function silueta(forma: Placa["forma"], x: number, y: number, w: number, h: number, attrs: string): string {
  const cx = x + w / 2, cy = y + h / 2, r = Math.min(w, h) / 2;
  if (forma === "circulo") return `<circle cx="${cx}" cy="${cy}" r="${r}" ${attrs}/>`;
  if (forma === "estrella") {
    const n = 16, puntos = Array.from({ length: n * 2 }, (_, i) => { const a = (Math.PI * i) / n, k = i % 2 ? r * 0.87 : r; return `${cx + k * Math.cos(a)},${cy + k * Math.sin(a)}`; });
    return `<polygon points="${puntos.join(" ")}" stroke-linejoin="round" ${attrs}/>`;
  }
  const rx = forma === "pildora" ? h / 2 : forma === "redondeada" ? Math.min(32, h / 4) : 0;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" ${attrs}/>`;
}

const flecha = (x: number, y: number, lado: number, color: string) =>
  `<path transform="translate(${x} ${y}) scale(${lado / 100})" d="M14 50H84M56 20L86 50L56 80" fill="none" stroke="${color}" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"/>`;

function dibujarFoto({ b, x, y, w, h }: Puesto, { href, transparente }: Incrustada, i: number): string {
  const forma = b.placa?.forma === "estrella" ? "circulo" : b.placa?.forma ?? "redondeada", marco = (attrs: string) => silueta(forma, x, y, w, h, attrs);
  // Sin sitio perdido: lo que la foto no cubre lo rellena ella misma, desenfocada.
  return `<g opacity="0.35" filter="url(#s)" transform="translate(0 16)">${marco('fill="#000"')}</g><clipPath id="c${i}">${marco("")}</clipPath>
    <g clip-path="url(#c${i})">${marco(`fill="${b.placa?.relleno ?? "#ffffff"}"`)}${transparente ? "" : `<image href="${href}" x="${x - 80}" y="${y - 80}" width="${w + 160}" height="${h + 160}" preserveAspectRatio="xMidYMid slice" filter="url(#b)"/>`}
    <image href="${href}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid ${forma === "circulo" ? "slice" : "meet"}"/></g>${b.placa?.borde ? marco(`fill="none" stroke="${b.placa.borde}" stroke-width="10"`) : ""}`;
}

/** `debajo`: la luz de cada punto del fondo dentro de una caja. */
function dibujarTexto(p: Puesto, debajo: (p: Puesto) => number[]): string {
  let { b } = p;
  const { x, y, w, h } = p, peso = pesoDe(b), min = MINIMO[b.que];
  const ajuste = () => {
    const d = dentro(b, w, h), max = Math.max(min, (b.tamano * H) / 100);
    // El icono crece con la letra: se le reserva el sitio de la más grande que quepa en alto.
    const probar = (tope: number) => ajustar(p.texto, { ancho: d.w - iconoDe(b, tope), alto: d.h + 1, max: tope, min, peso, interlinea: INTER, monedas: true });
    const r = probar(Math.min(max, Math.max(min, d.h / INTER)));
    return r.tam > min ? r : probar(min);
  };
  let a = ajuste(), luces = debajo(p);
  let color = legible(b.color, b.placa?.relleno ? [luzDe(b.placa.relleno)] : luces, exigido(a, peso));
  if (!color) {
    // Sobre una imagen con claros y oscuros no hay color que sirva: el texto lleva su propio fondo.
    const relleno = luzDe(b.color) > 0.4 ? OSCURO : CLARO;
    b = { ...b, placa: { ...PLACA, relleno } };
    a = ajuste();
    color = legible(b.color, [luzDe(relleno)], exigido(a, peso))!;
  }
  const { placa } = b, icono = iconoDe(b, a.tam) * 0.72, aire = icono ? a.tam * 0.45 : 0, total = a.ancho + icono + aire;
  const d = dentro(b, w, h), izq = x + (w - d.w) / 2;
  const desde = b.alinear === "izquierda" && !selladora(placa) ? izq : b.alinear === "derecha" && !selladora(placa) ? izq + d.w - total : x + (w - total) / 2;
  const arriba = y + (h - a.alto) / 2, centro = desde + a.ancho / 2 + (b.icono === "mensaje" ? icono + aire : 0);
  const ancla = b.alinear === "centro" || icono ? "middle" : b.alinear === "izquierda" ? "start" : "end";
  const tx = ancla === "middle" ? centro : ancla === "start" ? desde : desde + total;

  let s = "";
  if (placa) {
    // Un botón del color del fondo no parece un botón.
    const perdido = placa.relleno && !placa.borde && b.que === "boton" && luces.every((l) => contraste(luzDe(placa.relleno!), l) < 1.35);
    const borde = placa.borde ?? (perdido ? color : null);
    if (b.que === "boton" && placa.relleno) s += `<g opacity="0.3" filter="url(#s)" transform="translate(0 12)">${silueta(placa.forma, x, y, w, h, 'fill="#000"')}</g>`;
    s += silueta(placa.forma, x, y, w, h, `fill="${placa.relleno ?? "none"}"${borde ? ` stroke="${borde}" stroke-width="7"` : ""}`);
  }
  if (icono) s += b.icono === "mensaje" ? globo(desde, y + (h - icono) / 2, icono, color, placa?.relleno ?? (luzDe(color) > 0.4 ? OSCURO : CLARO))
    : flecha(desde + a.ancho + aire, y + (h - icono) / 2, icono, color);
  s += a.lineas.map((l, i) => texto(l, tx, arriba + a.paso * (i + 0.5) + a.tam * 0.35, a.tam, peso, `fill="${color}" text-anchor="${ancla}"`)).join("");
  if (b.que === "boton" && !placa) s += `<rect x="${desde}" y="${arriba + a.alto + 4}" width="${total}" height="7" rx="3.5" fill="${color}"/>`;
  if (!b.giro) return s;
  // Girado, su contorno crece: se achica lo justo para no salir de su caja.
  const g = Math.abs((b.giro * Math.PI) / 180), k = Math.min(1, w / (w * Math.cos(g) + h * Math.sin(g)), h / (w * Math.sin(g) + h * Math.cos(g)));
  const cx = x + w / 2, cy = y + h / 2;
  return `<g transform="translate(${cx} ${cy}) rotate(${b.giro}) scale(${Math.max(0.75, k)}) translate(${-cx} ${-cy})">${s}</g>`;
}

export interface OpcionesDiseno {
  diseno: DisenoCierre; textos: TextosTarjeta; pedidos?: string[]; foto?: string; fondo?: string; lienzo: Lienzo; dir: string; salida: string; signal?: AbortSignal;
}
export async function dibujarDiseno(o: OpcionesDiseno) {
  const W = (H * o.lienzo.ancho) / o.lienzo.alto, vista = `0 0 ${W} ${H}`, { tipo } = o.diseno.fondo;
  const [foto, cuadro] = await Promise.all([
    o.foto ? incrustar(o.foto, o.dir, "foto", o.signal) : null, o.fondo ? incrustar(o.fondo, o.dir, "fondo", o.signal, Math.max(H, o.lienzo.alto)) : null,
  ]);
  const imagen = tipo === "foto" ? foto ?? cuadro : tipo === "video" || tipo === "escena" ? cuadro ?? foto : null;
  const puestos = componer(o.diseno, o.textos, { W, foto: !!foto, pedidos: o.pedidos });
  const base = dibujarFondo(o.diseno, W, imagen) + puestos.map((p, i) => (p.b.que === "foto" ? dibujarFoto(p, foto!, i) : "")).join("");

  // Con el fondo ya dibujado se sabe de verdad qué hay detrás de cada texto.
  const ancho = 180, alto = Math.round((ancho * H) / W), puntos = await dibujarPuntos(ancho, alto, vista, base);
  const debajo = ({ x, y, w, h }: Puesto) => {
    const luces: number[] = [], k = ancho / W;
    for (let j = Math.floor(y * k); j < Math.min(alto, (y + h) * k); j++)
      for (let i = Math.floor(x * k); i < Math.min(ancho, (x + w) * k); i++) { const n = (j * ancho + i) * 4; luces.push(luz(puntos[n]!, puntos[n + 1]!, puntos[n + 2]!)); }
    luces.sort((a, b) => a - b);
    // Unos pocos puntos sueltos no impiden leer.
    return [0.01, 0.5, 0.99].map((q) => luces[Math.floor(q * (luces.length - 1))] ?? 0);
  };
  await guardarPng(o.salida, o.lienzo.ancho, o.lienzo.alto, vista, base + puestos.map((p) => (p.b.que === "foto" ? "" : dibujarTexto(p, debajo))).join(""));
}

/** La imagen de la persona como pantalla final: entera y sin deformar; lo que sobra se rellena con ella misma, desenfocada. */
export async function dibujarPantalla(o: { imagen: string; lienzo: Lienzo; dir: string; salida: string; signal?: AbortSignal }) {
  const { ancho, alto } = o.lienzo, { href } = await incrustar(o.imagen, o.dir, "pantalla", o.signal, Math.max(ancho, alto));
  const m = Math.round(alto * 0.05);
  await guardarPng(o.salida, ancho, alto, `0 0 ${ancho} ${alto}`, `<defs><filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${alto / 50}"/></filter></defs>
    <rect width="${ancho}" height="${alto}" fill="#fff"/><image href="${href}" x="${-m}" y="${-m}" width="${ancho + 2 * m}" height="${alto + 2 * m}" preserveAspectRatio="xMidYMid slice" filter="url(#b)"/>
    <image href="${href}" width="${ancho}" height="${alto}" preserveAspectRatio="xMidYMid meet"/>`);
}
