// Todo en minúsculas y al centro: una palabra gigante y blanca con las demás muy finas alrededor.
import type { Estilo } from "./base.ts";
import { encuadre, grupo, letra, n, suave } from "./comun.ts";

export const minusculas: Estilo = {
  nombre: "Minúsculas",
  subtitulos: {
    maxPalabras: 4, maxLetras: 22, mayusculas: false, minusculas: true, juntarPrecios: true, peso: 500, clave: { tam: 0.235, peso: 800 },
    tam: 0.06, ancho: 0.72, interlinea: 1.12, franja: { desde: 0.45, hasta: 0.65 }, entrada: 5,
    dibujar({ palabras, tam }, activa, { avance }) {
      return `<defs><filter id="sombra" x="-20%" y="-60%" width="140%" height="220%"><feGaussianBlur stdDeviation="${n(tam * 0.07)}"/></filter></defs>`
        + palabras.map((p, i) => {
          if (i > activa) return "";
          const x = i === activa ? suave(avance) : 1, peso = p.clave ? 800 : 500;
          return grupo(letra(p, tam, peso, `fill="#000" stroke="#000" stroke-width="${n(p.tam! * (p.clave ? 0.06 : 0.3))}" opacity="0.65" filter="url(#sombra)"`)
            + letra(p, tam, peso, `fill="#fff"`), `translate(0 ${n((1 - x) * p.tam! * 0.18)})`, x);
        }).join("");
    },
  },
  imagen: ({ indice, cuadros, fps }) => `${encuadre(`0.03*(1-min(1\\,on/${cuadros}))`)},eq=saturation=0.72:contrast=0.97${indice ? `,fade=t=in:st=0:d=${(6 / fps).toFixed(3)}` : ""}`,
  tarjeta: {
    fondo: ["#e9e4dc", "#cfc7bb"], brillo: "#ffffff", texto: "#26221d",
    acento: "#4a4238", sobreAcento: "#ffffff", boton: "#26221d", botonWhatsapp: "#0b6b3a", sobreBoton: "#ffffff",
  },
};
