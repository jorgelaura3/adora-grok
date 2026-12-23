// Biblioteca propia de figuras, cada una en una caja de 100 × 100. Los colores los pone quien dibuja.
import { plano } from "../../script/revision.ts";

/** `a` llena, `b` acompaña y `c` marca los detalles. */
export interface Colores { a: string; b: string; c: string }
type Figura = (c: Colores) => string;

const rect = (x: number, y: number, w: number, h: number, r: number, fill: string, extra = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${extra}/>`;
const circ = (x: number, y: number, r: number, fill: string) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const forma = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`;
const linea = (d: string, color: string, w = 6) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const HOJA = "M50 88C18 76 12 40 50 10c38 30 32 66 0 78z";

const FIGURAS = {
  reloj: ({ a, b, c }) => circ(50, 50, 44, a) + circ(50, 50, 34, b) + linea("M50 28v22l15 10", c) + circ(50, 50, 4, c),
  dinero: ({ a, b, c }) => circ(50, 50, 44, a) + circ(50, 50, 34, b) + linea("M62 37c-4-6-24-7-24 4 0 12 24 6 24 18 0 11-20 10-25 3M50 26v48", c, 5.5),
  alcancia: ({ a, b, c }) => rect(28, 70, 11, 18, 4, a) + rect(60, 70, 11, 18, 4, a) + forma("M10 52C10 34 28 26 48 26c10 0 16 2 22 5l12-7-1 15c4 4 6 7 8 11h5v16h-7c-6 9-18 14-34 14C28 80 10 72 10 52z", a) + circ(74, 48, 3.6, c) + linea("M38 37h20", c, 5) + circ(48, 12, 9, b),
  telefono: ({ a, b, c }) => rect(24, 4, 52, 92, 11, c) + rect(29, 12, 42, 74, 5, b) + rect(35, 22, 30, 18, 4, a) + rect(35, 47, 30, 5, 2.5, a) + rect(35, 58, 20, 5, 2.5, a) + circ(50, 91, 2.4, b),
  laptop: ({ a, b, c }) => rect(16, 18, 68, 50, 6, c) + rect(22, 24, 56, 38, 2, b) + forma("M6 70h88l-5 11H11z", a) + rect(30, 32, 24, 6, 3, a) + rect(30, 44, 36, 6, 3, a),
  caja: ({ a, b, c }) => forma("M12 34h76v50a5 5 0 0 1-5 5H17a5 5 0 0 1-5-5z", a) + forma("M12 34l12-18h52l12 18z", b) + forma("M42 16h16l3 18v18l-11-7-11 7V34z", c),
  regalo: ({ a, b, c }) => rect(16, 46, 68, 44, 5, a) + rect(10, 30, 80, 19, 5, b) + rect(43, 30, 14, 60, 0, c) + linea("M50 29C32 30 24 10 38 10c9 0 12 11 12 19zM50 29c18 1 26-19 12-19-9 0-12 11-12 19z", c, 6),
  casa: ({ a, b, c }) => rect(20, 44, 60, 46, 4, b) + forma("M6 50L46 13a6 6 0 0 1 8 0l40 37-8 7-36-32-36 32z", a) + rect(42, 60, 17, 30, 3, c),
  tienda: ({ a, b, c }) => rect(16, 42, 68, 47, 4, b) + forma("M14 14h72l8 26a11 11 0 0 1-22 2 11 11 0 0 1-22 0 11 11 0 0 1-22 0A11 11 0 0 1 6 40z", a) + rect(26, 56, 20, 33, 3, c) + rect(54, 56, 22, 17, 3, c),
  auto: ({ a, b, c }) => forma("M6 66V52c0-5 3-8 8-9l10-2 10-17c2-3 5-4 8-4h22c4 0 7 2 9 5l10 16c7 1 11 5 11 11v14z", a) + forma("M35 40l7-12h9v12zM57 40V28h7c2 0 4 1 5 3l6 9z", b) + circ(27, 68, 11, c) + circ(73, 68, 11, c) + circ(27, 68, 4.5, b) + circ(73, 68, 4.5, b),
  camion: ({ a, b, c }) => rect(4, 24, 56, 46, 6, a) + forma("M62 38h16c3 0 5 1 7 4l10 14v14H62z", b) + forma("M70 45h8l7 11H70z", c) + circ(26, 72, 11, c) + circ(76, 72, 11, c) + circ(26, 72, 4.5, b) + circ(76, 72, 4.5, b),
  avion: ({ a, b, c }) => forma("M95 8L6 44l28 12z", a) + forma("M95 8L46 94 34 56z", b) + forma("M95 8L34 56l3 26 11-16z", c),
  corazon: ({ a, b }) => forma("M50 88C22 66 6 50 6 32 6 6 38 4 50 26 62 4 94 6 94 32c0 18-16 34-44 56z", a) + linea("M20 32c0-8 5-13 11-14", b, 6),
  estrella: ({ a, b }) => forma("M50 5l13 28 31 4-23 21 6 31-27-15-27 15 6-31L6 37l31-4z", a) + linea("M40 41l5-10", b, 5),
  idea: ({ a, b, c }) => forma("M50 6c-19 0-32 14-32 31 0 12 7 19 12 26 3 4 4 7 4 10h32c0-3 1-6 4-10 5-7 12-14 12-26C82 20 69 6 50 6z", a) + rect(36, 77, 28, 7, 3.5, c) + rect(40, 87, 20, 7, 3.5, c) + linea("M41 42l9 9 9-9M50 51v20", b, 4.5),
  escudo: ({ a, b, c }) => forma("M50 5l37 13v28c0 24-15 40-37 49C28 86 13 70 13 46V18z", a) + forma("M50 15v70c17-8 27-20 27-39V25z", b) + linea("M34 49l12 12 21-24", c, 8),
  hoja: ({ a, b }) => grupoGiro(forma(HOJA, a) + linea("M50 94V34M50 62l14-13M50 74L36 60", b, 4), 28),
  planta: ({ a, b, c }) => forma("M50 54C22 54 14 34 16 18c22 0 34 12 34 36z", a) + forma("M50 46c0-22 14-32 34-32 2 20-10 34-34 32z", a) + linea("M50 66V44", a, 5) + forma("M26 62h48l-6 30H32z", c) + rect(22, 58, 56, 10, 4, b),
  gota: ({ a, b }) => forma("M50 6c18 23 30 38 30 54a30 30 0 0 1-60 0C20 44 32 29 50 6z", a) + linea("M33 60c0 9 5 15 12 17", b, 6),
  fuego: ({ a, b }) => forma("M53 4c4 18 30 28 30 56a33 33 0 0 1-66 0c0-14 8-22 13-31 3 8 6 11 10 12 2-14 3-26 13-37z", a) + forma("M50 48c6 10 16 14 16 27a16 16 0 0 1-32 0c0-11 11-15 16-27z", b),
  rayo: ({ a }) => forma("M58 4L18 56h26l-8 40 44-56H53z", a),
  lupa: ({ a, b, c }) => linea("M66 66l24 24", c, 13) + circ(42, 42, 35, a) + circ(42, 42, 25, b) + linea("M28 41c1-8 6-12 13-13", a, 5),
  ajustes: ({ a, b, c }) => Array.from({ length: 8 }, (_, i) => `<rect x="42" y="4" width="16" height="22" rx="4" fill="${a}" transform="rotate(${i * 45} 50 50)"/>`).join("") + circ(50, 50, 34, a) + circ(50, 50, 16, b) + circ(50, 50, 7, c),
  herramienta: ({ a, b, c }) => `<g transform="rotate(45 50 50)">${rect(42, 38, 16, 56, 8, a)}${forma("M50 2a22 22 0 0 1 8 0v20l-8 5-8-5V2a24 24 0 0 0-14 22c0 13 10 21 22 21s22-8 22-21A24 24 0 0 0 58 2z", b)}${circ(50, 84, 4, c)}</g>`,
  carrito: ({ a, b, c }) => linea("M5 14h14l11 50h46", c, 7) + forma("M22 26h72l-9 32H29z", a) + linea("M44 28l3 28M62 28v28M79 28l-4 28", b, 4) + circ(37, 80, 8, c) + circ(71, 80, 8, c),
  bolsa: ({ a, b, c }) => forma("M16 32h68l6 56a6 6 0 0 1-6 7H16a6 6 0 0 1-6-7z", a) + linea("M34 44V25a16 16 0 0 1 32 0v19", c, 6) + forma("M12 72h76l2 16a6 6 0 0 1-6 7H16a6 6 0 0 1-6-7z", b),
  calendario: ({ a, b, c }) => rect(10, 16, 80, 74, 9, b) + forma("M10 38V25a9 9 0 0 1 9-9h62a9 9 0 0 1 9 9v13z", a) + rect(27, 7, 8, 19, 4, c) + rect(65, 7, 8, 19, 4, c) + [26, 44, 62].flatMap((x) => [48, 66].map((y) => rect(x, y, 12, 12, 3, x === 62 && y === 66 ? a : c, x === 62 && y === 66 ? "" : 'opacity="0.45"'))).join(""),
  bien: ({ a, b }) => circ(50, 50, 44, a) + linea("M29 52l15 15 28-32", b, 10),
  mal: ({ a, b }) => circ(50, 50, 44, a) + linea("M34 34l32 32M66 34L34 66", b, 10),
  alerta: ({ a, b }) => forma("M43 11a8 8 0 0 1 14 0l37 66a8 8 0 0 1-7 12H13a8 8 0 0 1-7-12z", a) + linea("M50 36v22", b, 9) + circ(50, 73, 5.2, b),
  pregunta: ({ a, b }) => circ(50, 50, 44, a) + linea("M36 39c0-17 29-17 29 0 0 11-15 11-15 22", b, 9) + circ(50, 76, 5.4, b),
  mensaje: ({ a, b }) => forma("M22 12h56a16 16 0 0 1 16 16v28a16 16 0 0 1-16 16H48L28 92V72h-6A16 16 0 0 1 6 56V28a16 16 0 0 1 16-16z", a) + [30, 50, 70].map((x) => circ(x, 42, 5.6, b)).join(""),
  grafico: ({ a, b, c }) => rect(12, 58, 17, 32, 4, b) + rect(41, 42, 17, 48, 4, b) + rect(70, 26, 17, 64, 4, a) + linea("M12 42l24-18 16 8L82 8M66 7l17 0 0 16", c, 6),
  caida: ({ a, b, c }) => rect(12, 26, 17, 64, 4, b) + rect(41, 46, 17, 44, 4, b) + rect(70, 66, 17, 24, 4, a) + linea("M14 10l26 20 14-5 30 28M85 36v18H67", c, 6),
  taza: ({ a, b, c }) => linea("M70 48h9a11 11 0 0 1 0 24h-9", a, 8) + forma("M14 40h60v30a20 20 0 0 1-20 20H34a20 20 0 0 1-20-20z", a) + rect(14, 40, 60, 10, 0, b) + linea("M32 28c-5-7 5-10 0-18M52 28c-5-7 5-10 0-18", c, 5),
  plato: ({ a, b, c }) => circ(50, 52, 35, b) + circ(50, 52, 24, a) + linea("M8 20v20M8 40c0 9 0 9 0 44M2 20v16M14 20v16", c, 5) + linea("M94 20c-8 8-8 26 0 30v34", c, 5),
  luna: ({ a, b }) => forma("M62 8A43 43 0 1 0 93 64 36 36 0 0 1 62 8z", a) + circ(80, 24, 4, b) + circ(92, 42, 3, b) + circ(38, 58, 6, b) + circ(54, 74, 4, b),
  sol: ({ a, b }) => Array.from({ length: 8 }, (_, i) => `<rect x="46" y="2" width="8" height="18" rx="4" fill="${b}" transform="rotate(${i * 45} 50 50)"/>`).join("") + circ(50, 50, 25, a),
  nube: ({ a, b }) => forma("M26 62a19 19 0 0 1 0-38c5-14 34-20 42 0 16-3 26 8 24 20-1 11-9 18-20 18z", a) + linea("M30 74l-5 14M50 74l-5 14M70 74l-5 14", b, 6),
  mochila: ({ a, b, c }) => linea("M36 20c0-15 28-15 28 0", c, 6) + rect(18, 18, 64, 74, 22, a) + rect(28, 54, 44, 30, 8, b) + linea("M34 38h32", c, 6) + rect(46, 60, 8, 10, 3, c),
  pesa: ({ a, b, c }) => rect(20, 45, 60, 10, 5, c) + rect(18, 22, 16, 56, 7, a) + rect(66, 22, 16, 56, 7, a) + rect(5, 34, 13, 32, 6, b) + rect(82, 34, 13, 32, 6, b),
  libro: ({ a, b, c }) => forma("M6 20c16-6 32-4 44 5v65c-12-8-28-10-44-5z", a) + forma("M94 20c-16-6-32-4-44 5v65c12-8 28-10 44-5z", b) + linea("M18 38c7-1 14 0 20 3M18 53c7-1 14 0 20 3M82 38c-7-1-14 0-20 3M82 53c-7-1-14 0-20 3", c, 4),
  camara: ({ a, b, c }) => forma("M34 22l6-10h20l6 10z", c) + rect(6, 22, 88, 64, 12, a) + circ(50, 54, 23, c) + circ(50, 54, 15, b) + circ(80, 36, 4, b),
  huella: ({ a }) => forma("M50 46c15 0 29 17 27 31-2 13-16 10-27 10s-25 3-27-10c-2-14 12-31 27-31z", a) + [[17, 42, 9], [37, 22, 10], [63, 22, 10], [83, 42, 9]].map(([x, y, r]) => circ(x!, y!, r!, a)).join(""),
  musica: ({ a, b }) => linea("M36 74V20l46-10v52", a, 9) + forma("M36 20l46-10v14L36 34z", a) + circ(25, 76, 14, b) + circ(71, 64, 14, b),
  medalla: ({ a, b, c }) => forma("M26 4h18l10 34H38zM74 4H56L46 38h16z", c) + circ(50, 63, 31, a) + circ(50, 63, 22, b) + forma("M50 48l5 10 11 1-8 8 2 11-10-5-10 5 2-11-8-8 11-1z", a),
  llave: ({ a, b, c }) => linea("M50 52l36 36M74 76l10-10M64 66l9-9", c, 9) + circ(34, 35, 28, a) + circ(29, 30, 9, b),
  candado: ({ a, b, c }) => linea("M30 46V32a20 20 0 0 1 40 0v14", c, 9) + rect(16, 44, 68, 48, 10, a) + circ(50, 64, 7, b) + rect(47, 66, 6, 14, 3, b),
  gente: ({ a, b, c }) => circ(24, 40, 12, b) + circ(76, 40, 12, b) + forma("M4 84c0-20 9-28 20-28s20 8 20 28zM56 84c0-20 9-28 20-28s20 8 20 28z", b) + circ(50, 30, 15, a) + forma("M24 92c0-28 12-38 26-38s26 10 26 38z", a) + linea("M42 62l8 8 8-8", c, 4),
  cohete: ({ a, b, c }) => forma("M34 64l-18 8 4-24 16-10zM66 64l18 8-4-24-16-10z", b) + forma("M50 3c18 14 22 36 16 66H34C28 39 32 17 50 3z", a) + circ(50, 36, 9.5, c) + circ(50, 36, 5, b) + forma("M39 73h22c0 10-5 16-11 24-6-8-11-14-11-24z", c),
  camiseta: ({ a, b, c }) => forma("M34 10L6 26l9 23 13-5v47h44V44l13 5 9-23-28-16c-5 11-27 11-32 0z", a) + linea("M34 10c5 13 27 13 32 0", c, 5) + rect(40, 48, 20, 5, 2.5, b),
  belleza: ({ a, b, c }) => forma("M36 40L50 12l14 6v22z", a) + rect(34, 38, 32, 16, 3, b) + rect(28, 52, 44, 42, 6, c) + rect(28, 66, 44, 6, 0, b),
  limpieza: ({ a, b, c }) => rect(38, 6, 34, 10, 4, c) + forma("M40 16h20v14c14 6 18 14 18 26v32a6 6 0 0 1-6 6H32a6 6 0 0 1-6-6V56c0-12 5-20 14-26z", a) + rect(26, 56, 52, 24, 0, b) + linea("M72 11l8-3M74 16h10", b, 4) + circ(52, 68, 7, a),
  codigo: ({ a, b, c }) => rect(5, 14, 90, 72, 9, c) + forma("M5 32v-9a9 9 0 0 1 9-9h72a9 9 0 0 1 9 9v9z", a) + circ(17, 23, 3.4, b) + circ(28, 23, 3.4, b) + linea("M36 46L22 58l14 12M64 46l14 12-14 12M54 44l-8 28", b, 6),
} satisfies Record<string, Figura>;

function grupoGiro(cuerpo: string, r: number) { return `<g transform="rotate(${r} 50 50)">${cuerpo}</g>`; }

export type Icono = keyof typeof FIGURAS;
export const ICONOS = Object.keys(FIGURAS) as [Icono, ...Icono[]];

/** Centrado en el origen y con `lado` de alto y ancho. */
export const icono = (id: Icono, lado: number, c: Colores, attrs = "") =>
  `<g ${attrs} transform="scale(${(lado / 100).toFixed(4)}) translate(-50 -50)">${FIGURAS[id](c)}</g>`;

/** Raíces de palabras, sin tildes, que hacen pensar en cada figura. En orden: la primera que aparece gana. */
const PISTAS: [Icono, RegExp][] = ([
  ["camion", "envi[oa]|entrega|deliver|despach|reparto"], ["reloj", "tiempo|hora|minuto|segundo|rapid|espera|tarde|temprano|apur|demora|prisa"], ["alcancia", "ahorr|gast|presupuest"],
  ["dinero", "diner|plata|precio|cost|barat|car[oa]s?|pag[oa]|vend|venta|gana|soles|pesos|dolar"], ["huella", "perr|gat[oa]|mascota|cachorr"], ["pesa", "gimnas|gym|ejerci|entren|fuerza|muscul|deport"],
  ["taza", "cafe|taza|desayun|bebida|jugo|batid|licua"], ["plato", "comida|comer|cocin|receta|almuerz|cena|restauran|plato|hambre"], ["luna", "dorm|noche|suen|descans|insomni|cama|almohad"],
  ["belleza", "maquill|labial|belleza|piel|crema|cosmet"], ["camiseta", "ropa|camis|vesti|prenda|talla|moda|zapat"], ["limpieza", "limpi|manch|suci|polvo|desinfec|lava"],
  ["libro", "curso|clase|aprend|estudi|libro|leer|guia|ensen"], ["codigo", "software|sistema|programa|codigo|web|pagina|digital"], ["telefono", "celular|telefono|app|aplicacion|pantalla"],
  ["laptop", "computador|laptop|oficina|trabaj"], ["mensaje", "mensaj|whatsapp|chat|escrib|respond|pregunt|consult"], ["gente", "client|equipo|familia|amig|gente|person|comunidad|ninos|hijos"],
  ["casa", "casa|hogar|sala|habitacion|departament"], ["auto", "auto|carro|coche|manej|trafico|viaj"], ["avion", "avion|vuelo|vacacion|turis"], ["tienda", "tienda|negocio|local|emprend|bodega"],
  ["carrito", "compr|carrito|pedido|pide"], ["calendario", "dia|semana|mes|agenda|cita|fecha|calendar"], ["mochila", "bolso|mochila|equipaje|llevar"], ["planta", "planta|jardin|crec"], ["hoja", "natural|ecolog|organic|ambiente|saludable"],
  ["gota", "agua|hidrat|liquid|humed"], ["fuego", "calor|calient|fuego|quem"], ["escudo", "segur|proteg|proteccion|garanti|confia"], ["candado", "contrasen|privad|rob[oa]"], ["herramienta", "repar|arregl|herramient|instal|tecnic"],
  ["ajustes", "automat|proceso|configur|maquin|motor"], ["camara", "foto|camara|video|imagen"], ["musica", "music|cancion|sonido|escuch|audifon"], ["rayo", "energia|bateria|carga|electric|potencia"],
  ["caida", "perd|baj[oa]|menos|cae"], ["grafico", "crece|aument|mas |mejor|result|subi"], ["lupa", "busc|encontr|revis|detall"], ["idea", "idea|solucion|truco|secreto|facil|simple"],
  ["corazon", "amor|quier|salud|cuid|bienestar"], ["regalo", "regal|oferta|promo|descuent|gratis"], ["pregunta", "por que|como|duda"], ["alerta", "problem|cuidado|error|peligr|desorden|estres|cansad"],
] as [Icono, string][]).map(([id, re]) => [id, new RegExp(`(?<![\\p{L}])(?:${re})`, "u")]);

/** Figuras que sugiere un texto, sin repetir, de la más temprana a la más tardía en él. */
export function sugerir(texto: string): Icono[] {
  const t = plano(texto);
  return PISTAS.flatMap(([id, re]) => { const i = t.search(re); return i < 0 ? [] : [{ id, i }]; }).sort((x, y) => x.i - y.i).map((x) => x.id);
}
