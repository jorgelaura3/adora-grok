// Palabra clave enorme en amarillo con resplandor y destellos; las demás, pequeñas e inclinadas.
import type { Estilo } from "./base.ts";
import { alrededor, azar, encuadre, grupo, letra, n, rebote } from "./comun.ts";

const AMARILLO = "#ffe03a";
const destello = (x: number, y: number, r: number) =>
  `<path fill="#fff" stroke="${AMARILLO}" stroke-width="${n(r * 0.12)}" d="M${n(x)} ${n(y - r)}Q${n(x + r * 0.12)} ${n(y - r * 0.12)} ${n(x + r)} ${n(y)}Q${n(x + r * 0.12)} ${n(y + r * 0.12)} ${n(x)} ${n(y + r)}Q${n(x - r * 0.12)} ${n(y + r * 0.12)} ${n(x - r)} ${n(y)}Q${n(x - r * 0.12)} ${n(y - r * 0.12)} ${n(x)} ${n(y - r)}Z"/>`;

export const impacto: Estilo = {
  nombre: "Impacto",
  subtitulos: {
    maxPalabras: 4, maxLetras: 22, mayusculas: true, juntarPrecios: true, peso: 800, clave: { tam: 0.2, peso: 800 },
    tam: 0.058, ancho: 0.7, interlinea: 1.08, franja: { desde: 0.53, hasta: 0.76 }, entrada: 4,
    dibujar({ palabras, tam }, activa, { avance }) {
      return `<defs><filter id="luz" x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="${n(tam * 0.13)}"/></filter></defs>`
        + palabras.map((p, i) => {
          if (i > activa) return "";
          const t = p.tam!, cx = p.x + p.ancho / 2, cy = p.y - t * 0.35, x = i === activa ? avance : 1;
          const borde = `stroke="#141000" stroke-width="${n(t * (p.clave ? 0.09 : 0.2))}" stroke-linejoin="round"`;
          if (!p.clave) return grupo(letra(p, tam, 800, `fill="#141000" ${borde}`) + letra(p, tam, 800, `fill="#fff"`), `${alrededor(cx, cy, 0.8 + 0.2 * rebote(x))} translate(${n(p.y * 0.14)} 0) skewX(-8)`, x);
          const brillos = [[-0.5, -0.46, 0.17], [0.5, -0.4, 0.23], [0.42, 0.46, 0.13]].map(([a, b, r], j) =>
            destello(cx + a! * p.ancho * 0.96, cy + b! * t, t * r! * x * (1 + 0.15 * azar(i + j)))).join("");
          return grupo(letra(p, tam, 800, `fill="${AMARILLO}" opacity="0.75" filter="url(#luz)"`) + letra(p, tam, 800, `fill="#141000" ${borde}`)
            + letra(p, tam, 800, `fill="${AMARILLO}"`) + brillos, alrededor(cx, cy, 0.6 + 0.4 * rebote(x)));
        }).join("");
    },
  },
  // Cada escena entra con un golpe de acercamiento y, si es larga, cambia de plano a la mitad.
  imagen({ cuadros, fps }) {
    const corte = cuadros > 2.4 * fps ? Math.round(cuadros / 2) : cuadros + 1;
    return `${encuadre(`if(gte(on\\,${corte})\\,0.05\\,0.05*pow(max(0\\,1-on/8)\\,2))`)},eq=contrast=1.06:saturation=1.18`;
  },
  tarjeta: {
    fondo: ["#2b2200", "#0b0900"], brillo: "#c79a00", texto: "#ffffff",
    acento: AMARILLO, sobreAcento: "#141000", boton: "#e02424", botonWhatsapp: "#0b8043", sobreBoton: "#ffffff",
  },
};
