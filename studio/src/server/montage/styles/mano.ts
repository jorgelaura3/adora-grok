// Como escrito con rotulador: letras sueltas y la palabra clave en naranja, rodeada con un trazo que se dibuja.
import type { Estilo, PalabraColocada } from "./base.ts";
import { azar, encuadre, grupo, letrasSueltas, n, suave } from "./comun.ts";

const NARANJA = "#ff7a1a", TINTA = "#23170d";

/** Dos vueltas de lápiz, un poco corridas; `avance` dice cuánto se ha trazado. */
function rodear(p: PalabraColocada, avance: number, color: string, grosor: number) {
  const t = p.tam!, cx = p.x + p.ancho / 2, cy = p.y - t * 0.33, rx = p.ancho / 2 + t * 0.34, ry = t * 0.78, total = 46;
  const puntos = Array.from({ length: Math.max(2, Math.round(total * avance)) }, (_, i) => {
    const v = -2.3 + (i / total) * Math.PI * 3.7, r = 1 + 0.03 * azar(Math.floor(i / 6)) - (i / total) * 0.07;
    // Más cuadrado que un óvalo: no tapa la primera ni la última letra.
    const curva = (c: number) => Math.sign(c) * Math.abs(c) ** 0.68;
    return `${n(cx + curva(Math.cos(v)) * rx * r)} ${n(cy + curva(Math.sin(v)) * ry * r)}`;
  });
  return `<path d="M${puntos.join("L")}" fill="none" stroke="${color}" stroke-width="${n(grosor)}" stroke-linecap="round" stroke-linejoin="round"/>`;
}

export const mano: Estilo = {
  nombre: "A mano",
  subtitulos: {
    maxPalabras: 4, maxLetras: 22, mayusculas: false, juntarPrecios: true, peso: 500, clave: { tam: 0.125, peso: 500 },
    tam: 0.074, ancho: 0.6, interlinea: 1.65, franja: { desde: 0.55, hasta: 0.79 }, entrada: 5,
    dibujar({ palabras, tam }, activa, { avance }) {
      return palabras.map((p, i) => {
        if (i > activa) return "";
        const t = p.tam!, x = i === activa ? suave(avance) : 1, color = p.clave ? NARANJA : "#fffdf5";
        const trazo = (c: string, g: number) => `fill="${c}" stroke="${c}" stroke-width="${n(t * g)}" stroke-linejoin="round" stroke-linecap="round"`;
        return grupo(letrasSueltas(p, tam, 500, trazo(TINTA, 0.2)) + letrasSueltas(p, tam, 500, trazo(color, p.clave ? 0.085 : 0.05)), "translate(0 0)", x)
          + (p.clave ? rodear(p, x, TINTA, t * 0.13) + rodear(p, x, NARANJA, t * 0.065) : "");
      }).join("");
    },
  },
  // Salta de un encuadre a otro entre escenas, como quien graba sin trípode, con luz cálida.
  imagen: ({ indice }) => `${encuadre(indice % 2 ? "0.045" : "0.012", indice % 2 ? "0.01" : "0")},eq=gamma_r=1.05:gamma_b=0.92:saturation=1.05`,
  tarjeta: {
    fondo: ["#fff6e3", "#f6e2bd"], brillo: "#ffffff", texto: TINTA,
    acento: "#a83f00", sobreAcento: "#fffdf5", boton: TINTA, botonWhatsapp: "#0b7a40", sobreBoton: "#ffffff",
  },
};
