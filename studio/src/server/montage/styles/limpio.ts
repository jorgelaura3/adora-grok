// Texto blanco discreto sobre una tarjeta oscura translúcida, abajo; lo que ya sonó queda encendido.
import type { Estilo } from "./base.ts";
import { cajaDe, encuadre, filasDe, grupo, letra, n, suave } from "./comun.ts";

export const limpio: Estilo = {
  nombre: "Limpio",
  subtitulos: {
    maxPalabras: 5, maxLetras: 28, mayusculas: false, juntarPrecios: true, peso: 500,
    tam: 0.05, ancho: 0.62, interlinea: 1.3, franja: { desde: 0.66, hasta: 0.79 }, entrada: 4,
    dibujar(bloque, activa, { avance }) {
      const { palabras, tam } = bloque, cajas = filasDe(bloque).map((f) => cajaDe(f.map((x) => x.p), tam));
      const x = Math.min(...cajas.map((c) => c.x)) - tam * 0.75, y = cajas[0]!.y - tam * 0.42, u = cajas.at(-1)!;
      const ancho = Math.max(...cajas.map((c) => c.x + c.ancho)) + tam * 0.75 - x, alto = u.y + u.alto + tam * 0.42 - y;
      const entra = activa ? 1 : suave(avance);
      return grupo(`<rect x="${n(x)}" y="${n(y)}" width="${n(ancho)}" height="${n(alto)}" rx="${n(tam * 0.62)}" fill="#1c1c1e" fill-opacity="0.66" stroke="#fff" stroke-opacity="0.28" stroke-width="${n(tam * 0.035)}"/>`
        + palabras.map((p, i) => letra(p, tam, 500, `fill="#fff" fill-opacity="${i < activa ? 1 : i === activa ? n(0.5 + 0.5 * suave(avance)) : 0.5}"`)).join(""),
      `translate(0 ${n((1 - entra) * tam * 0.35)})`, entra);
    },
  },
  imagen: ({ cuadros }) => `${encuadre(`0.022*min(1\\,on/${cuadros})`)},eq=saturation=0.92:brightness=0.015`,
  tarjeta: {
    fondo: ["#ffffff", "#e4e7ec"], brillo: "#ffffff", texto: "#1d1d1f",
    acento: "#1d1d1f", sobreAcento: "#ffffff", boton: "#0066cc", botonWhatsapp: "#0b8043", sobreBoton: "#ffffff",
  },
};
