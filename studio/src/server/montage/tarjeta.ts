// Tarjeta final: se dibuja con código, así el texto siempre sale bien escrito.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { DESTINOS } from "../../shared/schemas.ts";
import { ajustar, guardarPng, texto, type Peso, type TextoAjustado } from "./dibujo.ts";
import { ffmpeg, type Lienzo } from "./ffmpeg.ts";
import type { Estilo } from "./styles/base.ts";

export interface TextosTarjeta {
  titular: string; oferta: string; detalle: string; llamado: string; marca: string;
  destino: (typeof DESTINOS)[number];
  /** Solo lo dibuja un cierre a medida. */
  precio?: string;
}

/** Convierte cualquier foto admitida a un PNG de tamaño razonable, listo para incrustar. */
export async function incrustar(ruta: string, dir: string, nombre: string, signal?: AbortSignal, lado = 1400) {
  const png = join(dir, `${nombre}.png`);
  await ffmpeg(["-i", ruta, "-frames:v", "1", "-vf", `scale=w='min(${lado},iw)':h='min(${lado},ih)':force_original_aspect_ratio=decrease`, png], signal);
  const datos = await readFile(png);
  // Ancho, alto y tipo de color están en la cabecera del PNG.
  return { transparente: datos[25] === 4 || datos[25] === 6, href: `data:image/png;base64,${datos.toString("base64")}`, forma: datos.readUInt32BE(16) / datos.readUInt32BE(20) };
}

/** Globo de conversación genérico, en una caja de 100 × 100. */
export const globo = (x: number, y: number, lado: number, color: string, fondo: string) =>
  `<g transform="translate(${x} ${y}) scale(${lado / 100})"><path fill="${color}" d="M26 10h48a20 20 0 0 1 20 20v26a20 20 0 0 1-20 20H46L24 94V76a18 18 0 0 1-18-20V30a20 20 0 0 1 20-20z"/>`
  + [30, 50, 70].map((cx) => `<circle cx="${cx}" cy="43" r="6.5" fill="${fondo}"/>`).join("") + "</g>";

export async function dibujarTarjeta(o: {
  textos: TextosTarjeta; foto?: string; fondo?: string; lienzo: Lienzo; estilo: Estilo["tarjeta"]; dir: string; salida: string; signal?: AbortSignal;
}) {
  const e = o.estilo, t = o.textos;
  // Se diseña siempre sobre 1920 de alto y después se escala al tamaño pedido.
  const H = 1920, W = (H * o.lienzo.ancho) / o.lienzo.alto, cx = W / 2, util = Math.min(W * 0.84, 910);
  const [foto, fondo] = await Promise.all([
    o.foto ? incrustar(o.foto, o.dir, "foto", o.signal) : null, o.fondo ? incrustar(o.fondo, o.dir, "fondo", o.signal) : null,
  ]);

  const marca = ajustar(t.marca, { ancho: util, alto: 100, max: 44, min: 30, peso: 800 });
  const titular = ajustar(t.titular, { ancho: util, alto: 250, max: foto ? 104 : 124, min: 36, peso: 800, interlinea: 1.1 });
  const oferta = ajustar(t.oferta, { ancho: util - 90, alto: 230, max: foto ? 62 : 72, min: 28, peso: 800 });
  const detalle = ajustar(t.detalle, { ancho: util, alto: 170, max: 44, min: 28, peso: 500, interlinea: 1.3 });
  const icono = t.destino === "whatsapp" ? 64 : 0, aire = icono ? 22 : 0;
  const llamado = ajustar(t.llamado, { ancho: util - 110 - icono - aire, alto: 110, max: 48, min: 28, peso: 800 });

  const sep = 40;
  const altoOferta = oferta.lineas.length ? oferta.alto + 44 : 0, altoBoton = Math.max(124, llamado.alto + 56);
  const partes = [marca.alto, titular.alto, altoOferta, detalle.alto, altoBoton].filter(Boolean);
  // Zona sin botones ni textos de la red social: del 10 al 80 % del alto.
  const arriba = H * 0.1, disponible = H * 0.7;
  const usado = partes.reduce((a, b) => a + b, 0) + sep * (partes.length - 1);
  const altoFoto = foto ? Math.min(660, disponible - usado - sep) : 0;
  let y = arriba + (disponible - usado - (foto ? altoFoto + sep : 0)) / 2;

  let s = `<defs>
    <linearGradient id="f" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="${e.fondo[0]}"/><stop offset="1" stop-color="${e.fondo[1]}"/></linearGradient>
    <linearGradient id="v" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${e.fondo[1]}" stop-opacity="0.72"/><stop offset="0.5" stop-color="${e.fondo[1]}" stop-opacity="0.78"/><stop offset="1" stop-color="${e.fondo[1]}" stop-opacity="0.94"/></linearGradient>
    <radialGradient id="l"><stop offset="0" stop-color="${e.brillo}" stop-opacity="0.55"/><stop offset="1" stop-color="${e.brillo}" stop-opacity="0"/></radialGradient>
    <filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="30"/></filter>
    <filter id="s" x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur stdDeviation="22"/></filter>
  </defs><rect width="${W}" height="${H}" fill="url(#f)"/>`;
  s += fondo
    ? `<image href="${fondo.href}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/><rect width="${W}" height="${H}" fill="url(#v)"/>`
    : `<circle cx="${cx}" cy="${H * 0.32}" r="760" fill="url(#l)"/>`;

  const lineas = (a: TextoAjustado, desde: number, color: string, peso: Peso, centro = cx) => a.lineas.map((l, i) =>
    texto(l, centro, desde + a.paso * (i + 0.5) + a.tam * 0.35, a.tam, peso, `fill="${color}" text-anchor="middle"`)).join("");
  const bloque = (alto: number, dibujo: () => string) => { if (alto) { s += dibujo(); y += alto + sep; } };

  bloque(marca.alto, () => lineas(marca, y, e.acento, 800));
  bloque(altoFoto, () => {
    // Se ve el producto entero; si la foto no tiene la forma del marco, el relleno sale de ella misma.
    const { href, forma } = foto!;
    const w = Math.min(util, altoFoto * Math.max(0.75, forma)), x = cx - w / 2, marco = `x="${x}" y="${y}" width="${w}" height="${altoFoto}"`;
    return `<rect ${marco} rx="44" transform="translate(0 18)" fill="#000" opacity="0.45" filter="url(#s)"/><clipPath id="c"><rect ${marco} rx="44"/></clipPath>
      <g clip-path="url(#c)"><rect ${marco} fill="#fff"/><image href="${href}" x="${x - 80}" y="${y - 80}" width="${w + 160}" height="${altoFoto + 160}" preserveAspectRatio="xMidYMid slice" filter="url(#b)"/><image href="${href}" ${marco}/></g>`;
  });
  bloque(titular.alto, () => lineas(titular, y, e.texto, 800));
  bloque(altoOferta, () => {
    const w = Math.min(util, oferta.ancho + 90);
    return `<rect x="${cx - w / 2}" y="${y}" width="${w}" height="${altoOferta}" rx="26" fill="${e.acento}"/>${lineas(oferta, y + 22, e.sobreAcento, 800)}`;
  });
  bloque(detalle.alto, () => lineas(detalle, y, e.texto, 500));
  bloque(altoBoton, () => {
    const dentro = llamado.ancho + icono + aire, w = Math.min(util, Math.max(dentro + 110, 520)), color = icono ? e.botonWhatsapp : e.boton;
    const x = cx - dentro / 2;
    return `<rect x="${cx - w / 2}" y="${y + 12}" width="${w}" height="${altoBoton}" rx="${altoBoton / 2}" fill="#000" opacity="0.4" filter="url(#s)"/>
      <rect x="${cx - w / 2}" y="${y}" width="${w}" height="${altoBoton}" rx="${altoBoton / 2}" fill="${color}"/>`
      + (icono ? globo(x, y + (altoBoton - icono) / 2, icono, e.sobreBoton, color) : "")
      + lineas(llamado, y + (altoBoton - llamado.alto) / 2, e.sobreBoton, 800, x + icono + aire + llamado.ancho / 2);
  });
  await guardarPng(o.salida, o.lienzo.ancho, o.lienzo.alto, `0 0 ${W} ${H}`, s);
}
