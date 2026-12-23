// `explicado`: gráficos en movimiento, una idea por escena. El tema cambia los colores y el trazo; las composiciones son las mismas.
import { medirTexto, texto as escribir } from "../../montage/dibujo.ts";
import { ALTO, ANCHO, ESCENARIO, grupo, mezclar, n, parejo, ponerTexto, rebote, suave, tramo, vaiven, type Escenografia } from "./lienzo.ts";
import { icono, type Colores, type Icono } from "./figuras.ts";
import { encajar, enmarcar, type Foto } from "./foto.ts";
import { personaje, type Aspecto } from "./personaje.ts";
import type { Composicion, EscenaDibujo, Tema } from "./plan.ts";

interface Aire {
  /** Color liso del fondo: sirve para la transición. */
  base: string; texto: string;
  fondo(t: number): string;
  /** Tarjeta con esquinas redondas; `x` e `y` son su centro. */
  panel(x: number, y: number, w: number, h: number, r?: number): string;
  sobrePanel: string;
  /** Colores de figura sobre un panel, por orden de aparición. */
  figura(i: number): Colores;
  trazo: string;
  acento: string; sobreAcento: string;
}

const caja = (x: number, y: number, w: number, h: number, r: number, fill: string, extra = "") =>
  `<rect x="${n(x - w / 2)}" y="${n(y - h / 2)}" width="${n(w)}" height="${n(h)}" rx="${r}" fill="${fill}" ${extra}/>`;
const circulo = (x: number, y: number, r: number, fill: string, extra = "") => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${fill}" ${extra}/>`;
const lleno = (color: string) => `<rect width="${ANCHO}" height="${ALTO}" fill="${color}"/>`;
const conSombra = (x: number, y: number, w: number, h: number, r: number, color: string, extra = "") =>
  caja(x, y + 20, w + 16, h + 12, r + 8, "#0B1A3A", 'opacity="0.05"') + caja(x, y + 11, w + 4, h + 4, r + 2, "#0B1A3A", 'opacity="0.09"') + caja(x, y, w, h, r, color, extra);

function aire(tema: Tema, i: number): Aire {
  if (tema === "neon") {
    const luces = ["#38E1FF", "#FF5BC8", "#B6FF5C"], acento = luces[i % 3]!;
    return {
      base: "#0A0F2C", texto: "#FFFFFF", sobrePanel: "#FFFFFF", acento, sobreAcento: "#0A0F2C", trazo: 'stroke-width="2.4"',
      figura: (k) => { const l = luces[(i + k) % 3]!; return { a: l, b: "#1B2559", c: "#FFFFFF" }; },
      panel: (x, y, w, h, r = 40) => [22, 13, 7].map((g, k) => caja(x, y, w, h, r, "none", `stroke="${acento}" stroke-width="${g}" opacity="${[0.07, 0.12, 0.2][k]}"`)).join("") + caja(x, y, w, h, r, "#121A45", `stroke="${acento}" stroke-width="4"`),
      fondo(t) {
        const H = 1330, corre = (t * 0.35) % 1;
        const suelo = Array.from({ length: 13 }, (_, k) => `M${540 + (k - 6) * 60} ${H}L${540 + (k - 6) * 330} ${ALTO}`).join("") + Array.from({ length: 8 }, (_, k) => `M0 ${n(H + 590 * ((k + corre) / 8) ** 2)}H1080`).join("");
        return `<linearGradient id="noche" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0A0F2C"/><stop offset="0.7" stop-color="#1A1450"/><stop offset="1" stop-color="#0A0F2C"/></linearGradient><radialGradient id="halo"><stop offset="0" stop-color="${acento}" stop-opacity="0.26"/><stop offset="1" stop-color="${acento}" stop-opacity="0"/></radialGradient>`
          + `<rect width="1080" height="1920" fill="url(#noche)"/><circle cx="540" cy="840" r="${n(720 + vaiven(t, 5) * 30)}" fill="url(#halo)"/><path d="${suelo}" stroke="${acento}" stroke-width="3" fill="none" opacity="0.28"/>`
          + Array.from({ length: 22 }, (_, k) => circulo((k * 251 + 60) % 1080, (k * 397 + 90) % 1280, 2 + (k % 3), "#FFFFFF", `opacity="${n(0.35 + 0.3 * vaiven(t, 2.4, k / 7))}"`)).join("");
      },
    };
  }
  if (tema === "tarjetas") {
    const tonos = ["#3B5BFD", "#0FA37F", "#F2703F"];
    return {
      base: "#E9EEFB", texto: "#15203D", sobrePanel: "#15203D", acento: tonos[i % 3]!, sobreAcento: "#FFFFFF", trazo: "",
      figura: (k) => ({ a: tonos[(i + k) % 3]!, b: "#DCE4FA", c: "#15203D" }),
      panel: (x, y, w, h, r = 36) => conSombra(x, y, w, h, r, "#FFFFFF"),
      fondo: (t) => lleno("#E9EEFB") + circulo(120 + vaiven(t, 9) * 30, 420, 330, "#DBE4FD") + circulo(1010, 1180 + vaiven(t, 8) * 30, 380, "#DFF1F0") + circulo(200, 1720, 360, "#DFE6FC"),
    };
  }
  if (tema === "personajes") {
    const [base, medio, piso] = ([["#FFEBD6", "#FFD9B5", "#F7B981"], ["#E2EEFF", "#C9DEFF", "#93B9F2"], ["#F0E6FF", "#DECDFB", "#BB9DEE"]] as const)[i % 3]!;
    return {
      base, texto: "#2B2140", sobrePanel: "#2B2140", acento: "#F25F5C", sobreAcento: "#FFFFFF", trazo: "",
      figura: (k) => [{ a: "#F25F5C", b: "#FFE3C2", c: "#2F3A68" }, { a: "#2F6FDE", b: "#D7E6FF", c: "#2B2140" }, { a: "#16A37B", b: "#D3F3E6", c: "#2B2140" }][k % 3]!,
      panel: (x, y, w, h, r = 44) => conSombra(x, y, w, h, r, "#FFFFFF"),
      fondo: (t) => lleno(base) + circulo(540, 800 + vaiven(t, 7) * 10, 470, medio) + `<path d="M0 1170Q540 1110 1080 1170V1920H0z" fill="${piso}"/><path d="M0 1480Q500 1420 1080 1530V1920H0z" fill="#000" opacity="0.05"/>`,
    };
  }
  const [base, claro, oscuro] = ([["#2B59F0", "#4C76FF", "#1F47CC"], ["#F2554F", "#FF766D", "#D9413C"], ["#0E9F7E", "#27BD99", "#0B8469"]] as const)[i % 3]!;
  return {
    base, texto: "#FFFFFF", sobrePanel: "#1B2145", acento: "#FFD23F", sobreAcento: "#1B2145", trazo: "",
    figura: (k) => [{ a: base, b: "#FFD23F", c: "#1B2145" }, { a: "#FFB01F", b: "#FFE9B3", c: "#1B2145" }, { a: "#8A5CF0", b: "#E3D6FF", c: "#1B2145" }][k % 3]!,
    panel: (x, y, w, h, r = 44) => conSombra(x, y, w, h, r, "#FFFFFF"),
    fondo: (t) => lleno(base) + circulo(1010, 300, 340 + vaiven(t, 6) * 14, claro) + circulo(60, 1240, 300 + vaiven(t, 7, 0.4) * 14, oscuro)
      + grupo(`<path d="M-260 0a260 260 0 0 1 520 0h-130a130 130 0 0 0-260 0z" fill="${claro}"/>`, { x: 800, y: 1850, r: vaiven(t, 9) * 5 })
      + grupo(`<path d="M-150-150h300L-150 150z" fill="${oscuro}"/>`, { x: 330, y: 1790, r: vaiven(t, 10) * 4 })
      + Array.from({ length: 12 }, (_, k) => circulo(84 + (k % 4) * 44, 470 + Math.floor(k / 4) * 44, 7, claro)).join(""),
  };
}

const CENTRO = 850;
export interface DatosExplicado { escena: EscenaDibujo; indice: number; tema: Tema; protagonista: Aspecto; hayAnterior: boolean; foto?: Foto }

export function dibujarExplicado({ escena, indice, tema, protagonista, hayAnterior, foto }: DatosExplicado): Escenografia {
  const a = aire(tema, indice), previo = aire(tema, indice + 2);
  const adelanto = hayAnterior ? 0 : 0.6;
  const { iconos, puntos } = escena;
  const titulo = ponerTexto(escena.texto, { ancho: 900, alto: 210, max: 96, min: 40, peso: 800, interlinea: 1.08 }, { x: ANCHO / 2, y: ESCENARIO.arriba + 105, color: a.texto, centrado: true });
  const fig = (id: Icono, lado: number, k: number) => icono(id, lado, a.figura(k), a.trazo);
  const en = (k: number): Icono => iconos[k % iconos.length]!;
  const entra = (cuerpo: string, t: number, desde: number, o: { x?: number; y?: number; r?: number; s?: number } = {}) =>
    grupo(cuerpo, { x: o.x, y: o.y, r: o.r, s: (o.s ?? 1) * rebote(tramo(t, desde, 0.5)) });
  const rotulo = (t: string, ancho: number, alto: number, x: number, y: number, ancla: "start" | "middle", max = 54) =>
    ponerTexto(t, { ancho, alto, max, min: 28, peso: 800, interlinea: 1.12 }, { x, y, color: a.sobrePanel, centrado: true, ancla });

  const comps: Record<Composicion, () => (t: number) => string> = {
    icono: () => (t) => {
      const giro = t * 14;
      const orbita = `<circle cx="540" cy="${CENTRO}" r="350" fill="none" stroke="${a.texto}" stroke-width="5" stroke-dasharray="4 26" stroke-linecap="round" opacity="0.45" transform="rotate(${n(giro)} 540 ${CENTRO})"/>`;
      return grupo(orbita, { o: tramo(t, 0.3, 0.4) })
        + entra(a.panel(0, 0, 500, 500, 250) + grupo(fig(en(0), 300, 0), { r: vaiven(t, 3.4) * 4, y: vaiven(t, 2.8) * 6 }), t, 0.18, { x: 540, y: CENTRO })
        + iconos.slice(1).map((id, k) => entra(a.panel(0, 0, 190, 190, 95) + fig(id, 112, k + 1), t, 0.5 + k * 0.18, { x: k ? 235 : 850, y: (k ? 1090 : 640) + vaiven(t, 3.1, k * 0.5) * 10 })).join("");
    },
    personaje: () => (t) => {
      const x = mezclar(230, 300, suave(tramo(t, 0.05, 0.5)));
      return grupo(personaje({ t, aspecto: { ...protagonista, ...(tema === "plano" && indice % 3 === 1 && { ropa: "#FFD23F" }) }, animo: escena.apuro ? "preocupado" : "feliz", de: "reposo", a: "senala", paso: parejo(tramo(t, 0.45, 0.5)) }), { x, y: ESCENARIO.abajo - 14, s: 1.12, o: tramo(t, 0.05, 0.2) })
        + entra(a.panel(0, 0, 430, 390, 70) + `<path d="M-206 60l-54 66 100-20z" fill="${tema === "neon" ? "#121A45" : "#FFFFFF"}"/>` + grupo(fig(en(0), 250, 0), { r: vaiven(t, 3.2) * 4 }), t, 0.35, { x: 755, y: 650 + vaiven(t, 3.6) * 7 })
        + (iconos[1] ? entra(a.panel(0, 0, 190, 190, 95) + fig(iconos[1], 112, 1), t, 0.7, { x: 850, y: 1060 + vaiven(t, 3, 0.4) * 9 }) : "");
    },
    lista: () => {
      const alto = 206, paso = alto + 32, y0 = CENTRO - ((puntos.length - 1) * paso) / 2;
      const textos = puntos.map((p) => rotulo(p, 560, alto - 40, -200, 0, "start", 58));
      return (t) => puntos.map((_, k) => {
        const desde = 0.2 + k * 0.32, p = suave(tramo(t, desde, 0.5));
        return grupo(a.panel(0, 0, 900, alto, 48) + grupo(fig(en(k), 128, k), { x: -330, s: rebote(tramo(t, desde + 0.15, 0.45)), r: vaiven(t, 3.3, k * 0.3) * 4 }) + textos[k]!.dibujar(t, desde + 0.15),
          { x: mezclar(k % 2 ? 640 : 440, 540, p), y: y0 + k * paso, o: p });
      }).join("");
    },
    pasos: () => {
      const paso = 270, y0 = CENTRO - ((puntos.length - 1) * paso) / 2, x = 220;
      const textos = puntos.map((p) => rotulo(p, 390, 170, -140, 0, "start", 54));
      return (t) => {
        const avance = parejo(tramo(t, 0.4, 0.5 * puntos.length)) * (puntos.length - 1) * paso;
        return `<path d="M${x} ${y0}V${n(y0 + avance + 0.1)}" stroke="${a.acento}" stroke-width="14" stroke-linecap="round" fill="none"/>` + puntos.map((_, k) => {
          const desde = 0.2 + k * 0.45;
          return entra(circulo(0, 0, 74, a.acento) + escribir(String(k + 1), 0, 28, 80, 800, `fill="${a.sobreAcento}" text-anchor="middle"`), t, desde, { x, y: y0 + k * paso })
            + grupo(a.panel(0, 0, 640, 206, 48) + textos[k]!.dibujar(t, desde + 0.2) + grupo(fig(en(k), 108, k), { x: -228, s: rebote(tramo(t, desde + 0.2, 0.45)) }), { x: 660 + (1 - suave(tramo(t, desde + 0.1, 0.45))) * 90, y: y0 + k * paso, o: tramo(t, desde + 0.1, 0.3) });
        }).join("");
      };
    },
    comparacion: () => {
      const textos = puntos.map((p) => rotulo(p, 340, 170, 0, 205, "middle", 50));
      return (t) => puntos.map((_, k) => {
        const desde = 0.2 + k * 0.5, bien = k === 1;
        const colores = bien ? a.figura(0) : { a: "#9AA3BD", b: "#DDE1EC", c: "#616A86" };
        return entra(a.panel(0, 0, 420, 640, 52) + grupo(icono(en(k), 220, colores, a.trazo), { y: -90, r: vaiven(t, 3.5, k * 0.5) * 3 }) + textos[k]!.dibujar(t, desde + 0.2)
          + grupo(icono(bien ? "bien" : "mal", 130, { a: bien ? "#17A673" : "#E5484D", b: "#FFFFFF", c: "#FFFFFF" }), { y: -320, s: rebote(tramo(t, desde + 0.35, 0.4)) }),
        t, desde, { x: bien ? 770 : 310, y: CENTRO + 40, r: (bien ? 1 : -1) * vaiven(t, 4.6) * 0.8, s: bien ? 1 + 0.03 * tramo(t, 1.2, 0.4) : 1 });
      }).join("");
    },
    producto: () => (t) => {
      const rayos = Array.from({ length: 12 }, (_, k) => `<path d="M0 0L-190-1500H190z" fill="${tema === "neon" ? a.acento : "#FFFFFF"}" opacity="${tema === "neon" ? 0.08 : 0.16}" transform="rotate(${n(k * 30 + t * 6)})"/>`).join("");
      return grupo(rayos, { x: 540, y: CENTRO, o: tramo(t, 0.1, 0.4) })
        + entra(enmarcar(foto!, 760, 720, "foto", 22), t, 0.15, { x: 540, y: CENTRO + vaiven(t, 3.6) * 7, r: vaiven(t, 5) * 1.2 })
        + iconos.slice(0, 2).map((id, k) => entra(a.panel(0, 0, 176, 176, 88) + fig(id, 104, k), t, 0.55 + k * 0.2, { x: k ? 180 : 900, y: (k ? 1130 : 560) + vaiven(t, 3, k * 0.5) * 9 })).join("");
    },
    captura: () => {
      const barra = 74, dentro = encajar(foto!, 860, 700 - barra), W = Math.max(420, dentro.w + 36), H = dentro.h + barra + 18;
      return (t) => entra(a.panel(0, 0, W, H, 34)
        + ["#FF6B5E", "#FFC53D", "#2FC584"].map((c, k) => circulo(-W / 2 + 44 + k * 34, -H / 2 + barra / 2, 10, c)).join("")
        + `<image href="${foto!.href}" x="${n(-dentro.w / 2)}" y="${n(-H / 2 + barra)}" width="${n(dentro.w)}" height="${n(dentro.h)}"/>`, t, 0.15, { x: 540, y: CENTRO + vaiven(t, 3.8) * 6 })
        + entra(a.panel(0, 0, 168, 168, 84) + fig(en(0), 98, 0), t, 0.6, { x: Math.min(910, 540 + W / 2 - 20), y: CENTRO + H / 2 - 40 + vaiven(t, 3) * 8 });
    },
  };
  const dibujo = comps[escena.composicion!]();
  const subraya = titulo.lineas.length ? Math.min(260, medirTexto(titulo.lineas.at(-1)!, titulo.tam, 800) * 0.5) : 0;

  return (real) => {
    const t = real + adelanto;
    const raya = subraya ? caja(540, ESCENARIO.arriba + 105 + titulo.alto / 2 + 22, subraya * suave(tramo(t, 0.4, 0.4)), 12, 6, a.acento) : "";
    const cuerpo = a.fondo(t) + dibujo(t) + titulo.dibujar(t, 0.1) + raya;
    if (!hayAnterior || real > 0.45) return cuerpo;
    // Un panel del color anterior se retira hacia arriba.
    const borde = ALTO * (1 - parejo(tramo(real, 0, 0.45)));
    return `${cuerpo}<path d="M0 0H1080V${n(borde - 60)}Q540 ${n(borde + 120)} 0 ${n(borde - 60)}z" fill="${previo.base}"/>`;
  };
}
