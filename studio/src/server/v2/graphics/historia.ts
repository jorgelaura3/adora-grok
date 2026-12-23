// `historia-simple`: el mismo personaje pasa por situación, problema, cambio y resultado, y el lugar cambia de color con él.
import { azar, ANCHO, ALTO, ESCENARIO, grupo, mezclar, n, parejo, ponerTexto, rebote, suave, tramo, vaiven, type Escenografia } from "./lienzo.ts";
import { icono, type Colores, type Icono } from "./figuras.ts";
import { enmarcar, type Foto } from "./foto.ts";
import { personaje, type Animo, type Aspecto, type NombrePose } from "./personaje.ts";
import type { EscenaDibujo, Momento } from "./plan.ts";

interface Paleta { cielo: [string, string]; lejos: string; suelo: string; piso: string; texto: string; iconos: Colores }
const PALETAS: Record<Momento, Paleta> = {
  situacion: { cielo: ["#FFF3DC", "#FFDFB0"], lejos: "#FBCB93", suelo: "#F2AE6B", piso: "#EC9F57", texto: "#33243A", iconos: { a: "#F25F5C", b: "#FFE3C2", c: "#2F3A68" } },
  problema: { cielo: ["#8D9BC9", "#B9C3E2"], lejos: "#8390BE", suelo: "#5C6A9E", piso: "#53608F", texto: "#FFFFFF", iconos: { a: "#4B5A94", b: "#DDE3F5", c: "#2A3157" } },
  cambio: { cielo: ["#FFD766", "#FFC23C"], lejos: "#FFB52B", suelo: "#F4892F", piso: "#EC7C22", texto: "#33243A", iconos: { a: "#F25F5C", b: "#FFE9B8", c: "#2F3A68" } },
  resultado: { cielo: ["#D8F6E6", "#A9E8CB"], lejos: "#79D3AC", suelo: "#3DB38A", piso: "#34A57E", texto: "#163B35", iconos: { a: "#1F9D7A", b: "#DDF7EA", c: "#1D3F5E" } },
};
const HORIZONTE = 1130, PIES = ESCENARIO.abajo - 16, CENTRO = 800;

const circulo = (x: number, y: number, r: number, fill: string, extra = "") => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}" ${extra}/>`;
const nube = (x: number, y: number, s: number, color: string) => grupo(`<path d="M-90 30a34 34 0 0 1 4-68c10-44 78-50 96-10 40-10 72 14 68 46-2 20-18 32-38 32z" fill="${color}"/>`, { x, y, s });

function rayos(x: number, y: number, giro: number, color: string, o: number) {
  let d = "";
  for (let i = 0; i < 14; i++) {
    const a = ((i / 14) * 360 + giro) * (Math.PI / 180), b = a + 0.2;
    d += `M${x} ${y}L${n(x + Math.cos(a) * 1500)} ${n(y + Math.sin(a) * 1500)}L${n(x + Math.cos(b) * 1500)} ${n(y + Math.sin(b) * 1500)}z`;
  }
  return `<path d="${d}" fill="${color}" opacity="${o}"/>`;
}

function lugar(m: Momento, t: number): string {
  const p = PALETAS[m], y = HORIZONTE;
  const cielo = `<linearGradient id="cielo-${m}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${p.cielo[0]}"/><stop offset="1" stop-color="${p.cielo[1]}"/></linearGradient><rect width="${ANCHO}" height="${y + 40}" fill="url(#cielo-${m})"/>`;
  const detalle = {
    situacion: () => circulo(860, 640, 120, "#FFCF85", 'opacity="0.7"') + nube(200 + t * 7, 520, 1, "#FFFFFF") + nube(930 - t * 5, 470, 0.7, "#FFFFFF"),
    problema: () => nube(190 + t * 9, 480, 1.35, "#7482B5") + nube(560 - t * 6, 440, 1.6, "#7F8DBF") + nube(930 + t * 5, 500, 1.3, "#7482B5")
      + Array.from({ length: 26 }, (_, i) => { const x = (i * 197) % 1080, yy = 540 + ((i * 131 + t * 620) % 590); return `<path d="M${x} ${n(yy)}l-9 34" stroke="#DDE3F5" stroke-width="5" stroke-linecap="round" opacity="0.45"/>`; }).join(""),
    cambio: () => rayos(540, CENTRO, t * 7, "#FFFFFF", 0.26),
    resultado: () => rayos(540, 700, t * 5, "#FFFFFF", 0.2) + circulo(540, 700, 330, "#FFFFFF", 'opacity="0.28"') + nube(160 + t * 6, 480, 0.9, "#FFFFFF") + nube(950 - t * 5, 560, 0.75, "#FFFFFF"),
  }[m]();
  const lomas = `<path d="M0 ${y - 40}Q200 ${y - 170} 430 ${y - 60}Q640 ${y + 20} 820 ${y - 70}Q960 ${y - 140} 1080 ${y - 80}V${y + 40}H0z" fill="${p.lejos}"/>`;
  const suelo = `<path d="M0 ${y}Q540 ${y - 46} 1080 ${y}V${ALTO}H0z" fill="${p.suelo}"/><path d="M0 ${y + 250}Q420 ${y + 190} 1080 ${y + 290}V${ALTO}H0z" fill="${p.piso}"/>`;
  return cielo + detalle + lomas + suelo;
}

/** Figura dentro de una burbuja blanca. */
function burbuja(id: Icono, lado: number, c: Colores) {
  const r = lado * 0.78;
  return circulo(0, 14, r, "#000", 'opacity="0.1"') + circulo(0, 0, r, "#FFFFFF") + icono(id, lado, c);
}
const sello = (id: "bien" | "alerta", lado: number, color: string) => icono(id, lado, { a: color, b: "#FFFFFF", c: "#FFFFFF" }, `stroke="#FFFFFF" stroke-width="7" paint-order="stroke"`);

function confeti(t: number, semilla: number) {
  const r = azar(semilla), colores = ["#F25F5C", "#FFD23F", "#2F6FDE", "#FFFFFF", "#8A5CF0"];
  return Array.from({ length: 34 }, (_, i) => {
    const x = r() * ANCHO, v = 150 + r() * 170, giro = r() * 360, fase = r(), y = 420 + ((r() * 800 + t * v) % 800);
    const o = Math.min(1, (y - 420) / 80, (1220 - y) / 120);
    return grupo(`<rect x="-9" y="-14" width="18" height="${i % 3 ? 28 : 18}" rx="${i % 3 ? 4 : 9}" fill="${colores[i % 5]}"/>`, { x: x + vaiven(t, 1.7, fase) * 26, y, r: giro + t * 160 * (i % 2 ? 1 : -1), o });
  }).join("");
}

export interface DatosHistoria { escena: EscenaDibujo; protagonista: Aspecto; /** Cuántas van antes con el mismo momento. */ repeticion: number; anterior?: Momento; foto?: Foto }

export function dibujarHistoria({ escena, protagonista, repeticion, anterior, foto }: DatosHistoria): Escenografia {
  const m = escena.momento!, p = PALETAS[m];
  // La primera escena arranca ya compuesta: su primer cuadro es la portada.
  const adelanto = anterior ? 0 : 0.55;
  const lado = repeticion % 2 ? -1 : 1, x = (dx: number) => ANCHO / 2 + dx * lado;
  const titulo = ponerTexto(escena.texto, { ancho: 880, alto: 200, max: 92, min: 40, peso: 800, interlinea: 1.08 }, { x: ANCHO / 2, y: ESCENARIO.arriba + 100, color: p.texto, centrado: true });
  const iconos = escena.iconos;

  const quien = (t: number, o: { x: number; s: number; animo: Animo; de: NombrePose; a: NombrePose; desde: number; vivo?: boolean; mira?: number }) =>
    grupo(personaje({ t, aspecto: protagonista, animo: o.animo, de: o.de, a: o.a, paso: parejo(tramo(t, o.desde, 0.5)), vivo: o.vivo }),
      { x: mezclar(o.x - 60 * lado, o.x, suave(tramo(t, 0.05, 0.5))), y: PIES, s: o.s, sx: o.mira ?? lado, o: anterior === m ? 1 : tramo(t, 0.05, 0.2) });
  const flota = (cuerpo: string, i: number, t: number, o: { x: number; y: number; desde: number; gira?: number }) =>
    grupo(cuerpo, { x: o.x, y: o.y + vaiven(t, 3 + i * 0.4, i * 0.3) * 9, r: vaiven(t, 3.6, i * 0.27) * (o.gira ?? 3), s: rebote(tramo(t, o.desde, 0.5)) });

  const partes: Record<Momento, (t: number) => string> = {
    situacion: (t) => quien(t, { x: x(-230), s: 1.12, animo: "neutro", de: "reposo", a: "duda", desde: 0.7 })
      + circulo(x(-65), 700, 13 * rebote(tramo(t, 0.55, 0.3)), "#FFFFFF") + circulo(x(-20), 670, 21 * rebote(tramo(t, 0.65, 0.3)), "#FFFFFF")
      + flota(burbuja(iconos[0]!, 230, p.iconos), 0, t, { x: x(225), y: 690, desde: 0.35 })
      + (iconos[1] ? flota(burbuja(iconos[1], 120, p.iconos), 1, t, { x: x(330), y: 980, desde: 0.75 }) : ""),
    problema: (t) => quien(t, { x: 540, s: 1.12, animo: repeticion % 2 ? "triste" : "preocupado", de: "reposo", a: repeticion % 2 ? "triste" : "agobio", desde: 0.35 })
      + flota(burbuja(iconos[0]!, 175, p.iconos), 0, t, { x: x(-325), y: 660, desde: 0.45, gira: 8 })
      + flota(burbuja(iconos[1] ?? "nube", 175, p.iconos), 1, t, { x: x(325), y: 720, desde: 0.65, gira: 8 })
      + grupo(sello("alerta", 96, "#F25F5C"), { x: x(-215), y: 560, s: rebote(tramo(t, 0.95, 0.4)) * (1 + vaiven(t, 0.8) * 0.06) }),
    cambio: (t) => quien(t, { x: x(-330), s: 1, animo: tramo(t, 0.9, 0.1) < 1 ? "sorpresa" : "feliz", de: "reposo", a: repeticion % 2 ? "saluda" : "senala", desde: 0.7, vivo: repeticion % 2 === 1 })
      + grupo(foto ? enmarcar(foto, 520, 560, "foto") : circulo(0, 18, 235, "#000", 'opacity="0.1"') + circulo(0, 0, 235, "#FFFFFF") + icono(iconos[0]!, 290, p.iconos),
        { x: x(205), y: 760 + vaiven(t, 3.4) * 8, s: rebote(tramo(t, 0.25, 0.6)), r: vaiven(t, 4.4) * 1.5 })
      + chispas(t, x(205), 760, 330),
    resultado: (t) => confeti(t, escena.numero * 97)
      + quien(t, { x: x(foto ? -260 : -200), s: 1.12, animo: "feliz", de: "reposo", a: "festeja", desde: 0.25, vivo: true })
      + (foto ? grupo(enmarcar(foto, 400, 460, "foto"), { x: x(260), y: 780 + vaiven(t, 3.4) * 8, s: rebote(tramo(t, 0.4, 0.55)), r: vaiven(t, 4.4) * 1.5 }) : [0, 1].map((i) => (iconos[i]
        ? flota(burbuja(iconos[i]!, i ? 150 : 215, p.iconos) + grupo(sello("bien", i ? 78 : 100, "#1F9D7A"), { x: i ? 84 : 118, y: i ? 78 : 112 }), i, t, { x: x(i ? 330 : 265), y: i ? 1010 : 660, desde: 0.5 + i * 0.25 }) : "")).join("")),
  };

  return (real) => {
    const t = real + adelanto;
    const cuerpo = lugar(m, t) + partes[m](t) + titulo.dibujar(t, 0.12);
    if (!anterior || anterior === m || real > 0.55) return cuerpo;
    // El color del momento nuevo se abre desde el centro sobre el anterior.
    return `${lugar(anterior, real + 4)}<clipPath id="iris"><circle cx="540" cy="900" r="${n(1300 * parejo(tramo(real, 0, 0.55)) + 1)}"/></clipPath><g clip-path="url(#iris)">${cuerpo}</g>`;
  };
}

function chispas(t: number, cx: number, cy: number, radio: number) {
  return Array.from({ length: 6 }, (_, i) => {
    const a = i * 1.047 + 0.4, s = Math.max(0, vaiven(t, 1.9, i / 6));
    return grupo(`<path d="M0-26Q4-4 26 0Q4 4 0 26Q-4 4-26 0Q-4-4 0-26z" fill="#FFFFFF"/>`, { x: Math.min(1040, cx + Math.cos(a) * radio * 0.92), y: cy + Math.sin(a) * radio, s: s * tramo(t, 0.7, 0.3) });
  }).join("");
}
