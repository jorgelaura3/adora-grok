// Un personaje articulado dibujado con código. Origen entre los pies; mide unos 640 de alto.
import { grupo, mezclar, n, vaiven } from "./lienzo.ts";

export const PELOS = ["corto", "largo", "rizado", "mono"] as const;
export const PIELES = ["clara", "media", "morena", "oscura"] as const;
export interface Aspecto { pelo: (typeof PELOS)[number]; piel: (typeof PIELES)[number]; ropa?: string }
export type Animo = "feliz" | "neutro" | "preocupado" | "triste" | "sorpresa";

const PIEL: Record<Aspecto["piel"], [tono: string, sombra: string]> = {
  clara: ["#F8CFAE", "#EDB48D"], media: ["#E8AE82", "#D6946A"], morena: ["#C08458", "#A66C44"], oscura: ["#8A5638", "#72442B"],
};

/** Ángulos en grados desde «brazo caído»: 90 es hacia fuera y 180 hacia arriba. */
interface Pose { izq: [number, number]; der: [number, number]; cabeza: number; hombros: number }
const POSES = {
  reposo: { izq: [14, 4], der: [14, 4], cabeza: 0, hombros: 0 },
  triste: { izq: [5, 2], der: [5, 2], cabeza: 7, hombros: 14 },
  duda: { izq: [22, -62], der: [10, 206], cabeza: -5, hombros: 0 },
  agobio: { izq: [124, 236], der: [124, 236], cabeza: 0, hombros: 6 },
  senala: { izq: [38, -38], der: [96, 100], cabeza: 3, hombros: 0 },
  saluda: { izq: [16, 4], der: [112, 172], cabeza: 3, hombros: 0 },
  presenta: { izq: [48, 128], der: [48, 128], cabeza: 0, hombros: 0 },
  festeja: { izq: [138, 168], der: [138, 168], cabeza: 0, hombros: -8 },
} satisfies Record<string, Pose>;
export type NombrePose = keyof typeof POSES;

function entre(a: Pose, b: Pose, x: number): Pose {
  const m = (p: number, q: number) => mezclar(p, q, x);
  return {
    izq: [m(a.izq[0], b.izq[0]), m(a.izq[1], b.izq[1])], der: [m(a.der[0], b.der[0]), m(a.der[1], b.der[1])],
    cabeza: m(a.cabeza, b.cabeza), hombros: m(a.hombros, b.hombros),
  };
}

const trazo = (d: string, color: string, w: number) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const rad = Math.PI / 180;

/** Brazo a la derecha del cuerpo; el izquierdo es el mismo reflejado. */
function brazo([arriba, abajo]: [number, number], hombro: number, ropa: string, piel: string) {
  const x = 70, y = -432 + hombro, L = 104;
  const cx = x + Math.sin(arriba * rad) * L, cy = y + Math.cos(arriba * rad) * L;
  const mx = cx + Math.sin(abajo * rad) * L, my = cy + Math.cos(abajo * rad) * L;
  return trazo(`M${n(cx)} ${n(cy)}L${n(mx)} ${n(my)}`, piel, 34) + `<circle cx="${n(mx)}" cy="${n(my)}" r="25" fill="${piel}"/>`
    + trazo(`M${x} ${n(y)}L${n(cx)} ${n(cy)}`, ropa, 46);
}

const PELO = "#33243A";
function peloDetras(p: Aspecto["pelo"]) {
  if (p === "largo") return `<path d="M-96-556C-104-690 104-690 96-556C96-500 118-440 100-392C84-368 58-380 0-380S-84-368-100-392C-118-440-96-500-96-556z" fill="${PELO}"/>`;
  if (p === "mono") return `<circle cx="0" cy="-668" r="40" fill="${PELO}"/>`;
  if (p === "rizado") return [[-84, -560], [-88, -606], [-60, -646], [-20, -664], [24, -664], [62, -644], [88, -604], [84, -558]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="38" fill="${PELO}"/>`).join("");
  return "";
}
function peloDelante(p: Aspecto["pelo"]) {
  if (p === "rizado") return [[-58, -616], [-22, -632], [18, -632], [56, -616]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="27" fill="${PELO}"/>`).join("");
  if (p === "corto") return `<path d="M-90-548C-100-650-46-662 6-660C72-662 100-620 90-548C80-566 76-586 70-602C30-592-20-596-46-620C-54-596-78-580-90-548z" fill="${PELO}"/>`;
  return `<path d="M-90-544C-96-648-40-656 0-656S96-648 90-544C84-590 56-614 22-622C-10-606-72-606-90-544z" fill="${PELO}"/>`;
}

function cara(animo: Animo, t: number, sombra: string) {
  const parpadeo = t % 2.9 > 2.76 ? 0.12 : 1, alto = animo === "sorpresa" ? 14 : 11;
  const ojos = [-32, 32].map((x) => `<ellipse cx="${x}" cy="-546" rx="8.5" ry="${n(alto * parpadeo)}" fill="#2A1F33"/>`).join("");
  const [cy, giro] = ({ feliz: [-576, 0], neutro: [-572, 0], sorpresa: [-586, 0], preocupado: [-574, 16], triste: [-572, 20] } as const)[animo];
  const cejas = [-1, 1].map((s) => `<path d="M${s * 45} ${cy + giro / 2}Q${s * 32} ${cy - 6} ${s * 19} ${cy - giro / 2}" fill="none" stroke="${PELO}" stroke-width="7" stroke-linecap="round"/>`).join("");
  const boca = {
    feliz: `<path d="M-25-514Q0-509 25-514Q20-482 0-482T-25-514z" fill="#7C2335"/><path d="M-20-513Q0-508 20-513L17-503Q0-499-17-503z" fill="#fff"/>`,
    neutro: trazo("M-15-500Q0-495 15-500", "#7C2335", 6),
    preocupado: trazo("M-20-497Q-10-506 0-498T20-499", "#7C2335", 6),
    triste: trazo("M-19-490Q0-508 19-490", "#7C2335", 6),
    sorpresa: `<ellipse cx="0" cy="-498" rx="12" ry="15" fill="#7C2335"/>`,
  }[animo];
  const mejillas = animo === "feliz" ? [-56, 56].map((x) => `<ellipse cx="${x}" cy="-518" rx="14" ry="9" fill="#EF6A6A" opacity="0.4"/>`).join("") : "";
  return mejillas + ojos + cejas + trazo("M-5-528Q2-520 8-528", sombra, 5) + boca;
}

export function personaje(o: {
  t: number; aspecto: Aspecto; animo: Animo; de: NombrePose; a: NombrePose; /** Avance entre las dos poses. */ paso: number; /** Balanceo del brazo que saluda y saltos. */ vivo?: boolean;
}): string {
  const { t, aspecto, animo } = o;
  const [piel, sombra] = PIEL[aspecto.piel], ropa = aspecto.ropa ?? "#F25F5C", pantalon = "#2F3A68";
  const p = entre(POSES[o.de], POSES[o.a], o.paso);
  const respira = vaiven(t, 2.6) * 3;
  const mece = o.vivo ? vaiven(t, 0.9) * 9 : vaiven(t, 3.1) * 1.5;
  const salto = o.vivo && o.a === "festeja" ? Math.abs(vaiven(t, 1.1)) * 26 * o.paso : 0;
  const temblor = o.a === "agobio" ? vaiven(t, 0.32) * 2.2 * o.paso : 0;
  const izq: [number, number] = [p.izq[0] + mece * 0.4, p.izq[1] + (o.a === "festeja" ? mece : 0)], der: [number, number] = [p.der[0] + mece * 0.4, p.der[1] + mece];
  const piernas = [-1, 1].map((s) => trazo(`M${s * 34}-250L${s * 40}-34`, pantalon, 54) + `<path d="M${s * 40 - 30} 0v-14q0-18 24-18h12q24 0 24 18v14z" fill="#251C33"/>`).join("");
  const arriba = p.hombros - respira;
  const torso = `<path d="M-88 ${n(-424 + arriba)}Q-88 ${n(-462 + arriba)}-48 ${n(-464 + arriba)}H48Q88 ${n(-462 + arriba)} 88 ${n(-424 + arriba)}L72-226H-72z" fill="${ropa}"/>`
    + `<path d="M-72-226h144l3-30h-150z" fill="#000" opacity="0.12"/><path d="M-26 ${n(-464 + arriba)}Q0 ${n(-430 + arriba)} 26 ${n(-464 + arriba)}z" fill="${sombra}"/>`;
  const giro = { x: temblor, y: -520 + arriba * 1.2, r: p.cabeza + vaiven(t, 3.7) * 1.4 };
  const detras = grupo(`<g transform="translate(0 520)">${peloDetras(aspecto.pelo)}</g>`, giro);
  const cabeza = grupo(
    `<g transform="translate(0 520)"><rect x="-24" y="-486" width="48" height="54" rx="20" fill="${sombra}"/>`
    + `<circle cx="-86" cy="-540" r="16" fill="${sombra}"/><circle cx="86" cy="-540" r="16" fill="${sombra}"/><rect x="-86" y="-638" width="172" height="176" rx="82" fill="${piel}"/>`
    + `${cara(animo, t, sombra)}${peloDelante(aspecto.pelo)}</g>`, giro);
  const manosDelante = o.a === "agobio" || o.a === "duda";
  const brazos = `<g transform="scale(-1 1)">${brazo(izq, arriba, ropa, piel)}</g>${brazo(der, arriba, ropa, piel)}`;
  return `<ellipse cx="0" cy="2" rx="${n(120 - salto)}" ry="15" fill="#000" opacity="0.14"/>`
    + grupo(detras + piernas + (manosDelante ? torso + cabeza + brazos : brazos + torso + cabeza), { y: -salto });
}
