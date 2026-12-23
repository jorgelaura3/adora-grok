// Mayúsculas inclinadas con degradado metálico: rojo al principio, cuando se cuenta el problema, y azul después.
import type { Estilo } from "./base.ts";
import { encuadre, grupo, letra, n, suave } from "./comun.ts";

const ROJO = ["#ffd9cf", "#ff4a3d", "#c4101b"], AZUL = ["#e6fbff", "#37b6ff", "#0f63e0"];
/** Parte del video que habla del problema. */
const PROBLEMA = 0.4;

export const contraste: Estilo = {
  nombre: "Contraste",
  subtitulos: {
    maxPalabras: 3, maxLetras: 16, mayusculas: true, juntarPrecios: true, peso: 800,
    tam: 0.108, ancho: 0.68, interlinea: 1.08, franja: { desde: 0.5, hasta: 0.7 }, entrada: 4,
    dibujar({ palabras, tam }, activa, { avance, escena }) {
      const [a, b, c] = escena < PROBLEMA ? ROJO : AZUL, fin = palabras.at(-1)!, ys = [...new Set(palabras.map((p) => p.y))];
      const metal = ys.map((y, i) => `<linearGradient id="m${i}" gradientUnits="userSpaceOnUse" x1="0" y1="${n(y - tam * 0.74)}" x2="0" y2="${n(y)}"><stop offset="0" stop-color="${a}"/><stop offset="0.48" stop-color="${b}"/><stop offset="0.52" stop-color="${c}"/><stop offset="1" stop-color="${b}"/></linearGradient>`).join("");
      const inicio = Math.min(...palabras.map((p) => p.x)), largo = Math.max(...palabras.map((p) => p.x + p.ancho)) - inicio;
      // La raya espera a que haya algo escrito encima.
      const primera = palabras.findIndex((p) => p.y === fin.y), raya = activa < primera ? 0 : activa === primera ? suave(avance) : 1, y = fin.y + tam * 0.3;
      return `<defs>${metal}</defs>` + palabras.map((p, i) => {
        if (i > activa) return "";
        const x = i === activa ? suave(avance) : 1, sesgo = `translate(${n(p.x + (1 - x) * tam * 0.6)} ${n(p.y)}) skewX(-12) translate(${n(-p.x)} ${n(-p.y)})`;
        return grupo(letra(p, tam, 800, `fill="#05070d" stroke="#05070d" stroke-width="${n(tam * 0.16)}" stroke-linejoin="round"`)
          + letra(p, tam, 800, `fill="url(#m${ys.indexOf(p.y)})"`), sesgo, x);
      }).join("") + (raya && `<path d="M${n(inicio)} ${n(y)}h${n(largo * raya)}l${n(-tam * 0.09)} ${n(tam * 0.1)}h${n(-largo * raya)}z" fill="${b}"/>`);
    },
  },
  // Un destello blanco marca cada corte; el primero no, para que la portada se vea bien.
  imagen: ({ indice, fps }) => `${encuadre("0.035*pow(max(0\\,1-on/10)\\,2)")},eq=contrast=1.13:saturation=0.9${indice ? `,fade=t=in:st=0:d=${(5 / fps).toFixed(3)}:color=white` : ""}`,
  tarjeta: {
    fondo: ["#101a33", "#05070d"], brillo: "#1457c9", texto: "#ffffff",
    acento: "#37b6ff", sobreAcento: "#05070d", boton: "#c4101b", botonWhatsapp: "#0b8043", sobreBoton: "#ffffff",
  },
};
