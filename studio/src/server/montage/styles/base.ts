// El aspecto de un video. El tiempo de cada palabra se calcula aparte, en ../subtitulos.ts.
import { texto, type Peso } from "../dibujo.ts";

/** Palabra ya colocada, en píxeles del video; `y` es la línea base. */
export interface PalabraColocada { texto: string; x: number; y: number; ancho: number }
export interface BloqueColocado { palabras: PalabraColocada[]; tam: number }

export interface Estilo {
  nombre: string;
  subtitulos: {
    maxPalabras: number;
    /** Letras por bloque a partir de las que conviene cortar. */
    maxLetras: number;
    mayusculas: boolean;
    peso: Peso;
    /** Tamaño de letra y ancho máximo, como fracción del ancho del video. */
    tam: number;
    ancho: number;
    interlinea: number;
    /** Franja donde se dibuja, como fracción del alto. El texto va centrado en ella y nada se dibuja fuera. */
    franja: { desde: number; hasta: number };
    /** SVG del bloque cuando suena la palabra número `activa`. */
    dibujar(bloque: BloqueColocado, activa: number): string;
  };
  tarjeta: {
    fondo: [string, string];
    /** Luz detrás del producto cuando no hay imagen de fondo. */
    brillo: string;
    texto: string;
    acento: string; sobreAcento: string;
    boton: string; botonWhatsapp: string; sobreBoton: string;
  };
}

/** Blanco con contorno y la palabra que suena en amarillo. */
export const clasico: Estilo = {
  nombre: "Clásico",
  subtitulos: {
    maxPalabras: 4, maxLetras: 20, mayusculas: true, peso: 800,
    // Deja libres los botones de la derecha y el 20 % inferior de Reels.
    tam: 0.083, ancho: 0.72, interlinea: 1.12, franja: { desde: 0.58, hasta: 0.78 },
    dibujar({ palabras, tam }, activa) {
      const capa = (dy: number, attrs: string) => palabras.map((p) => texto(p.texto, p.x, p.y + dy, tam, 800, attrs)).join("");
      const borde = `stroke-width="${tam * 0.17}" stroke-linejoin="round"`;
      return capa(tam * 0.06, `fill="#000" stroke="#000" ${borde} opacity="0.35"`)
        + capa(0, `fill="#000" stroke="#0a0a0a" ${borde}`)
        + palabras.map((p, i) => texto(p.texto, p.x, p.y, tam, 800, `fill="${i === activa ? "#ffd60a" : "#fff"}"`)).join("");
    },
  },
  tarjeta: {
    fondo: ["#1b2a4a", "#0a1020"], brillo: "#3f62b0", texto: "#ffffff",
    acento: "#ffd60a", sobreAcento: "#14161c",
    boton: "#2f5bff", botonWhatsapp: "#0b8043", sobreBoton: "#ffffff",
  },
};
