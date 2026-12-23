// Placas de color liso alineadas a la izquierda; la palabra clave, enorme y amarilla sobre morado.
import type { Estilo } from "./base.ts";
import { cajaDe, encuadre, filasDe, letra, n, suave } from "./comun.ts";

const MORADO = "#3b1484", AMARILLO = "#ffe500", CORAL = "#ff5a4e";

export const bloques: Estilo = {
  nombre: "Bloques",
  subtitulos: {
    maxPalabras: 4, maxLetras: 22, mayusculas: true, juntarPrecios: true, peso: 800, clave: { tam: 0.17, peso: 800 }, alinear: "izquierda",
    tam: 0.056, ancho: 0.7, interlinea: 1.3, franja: { desde: 0.56, hasta: 0.79 }, entrada: 4,
    dibujar(bloque, activa, { avance }) {
      return filasDe(bloque).map((fila, k) => {
        const primera = fila[0]!, esClave = !!primera.p.clave;
        if (primera.i > activa) return "";
        // Arriba caben la tilde de la Ñ y los acentos de las mayúsculas. La placa se abre de izquierda a derecha y descubre su texto.
        const x = primera.i === activa ? suave(avance) : 1, t = primera.p.tam!;
        const { x: izquierda, ancho } = cajaDe(fila.map((f) => f.p), bloque.tam, esClave ? 0.14 : 0.34);
        const caja = `x="${n(izquierda)}" y="${n(primera.p.y - t * 0.98)}" width="${n(ancho * x)}" height="${n(t * 1.27)}"`;
        return `<clipPath id="p${k}"><rect ${caja}/></clipPath><rect ${caja} fill="${esClave ? MORADO : k ? CORAL : "#fff"}"/><g clip-path="url(#p${k})">`
          + fila.map(({ p, i }) => (i > activa ? "" : letra(p, bloque.tam, 800, `fill="${esClave ? AMARILLO : k ? "#1a0633" : MORADO}"`))).join("") + "</g>";
      }).join("");
    },
  },
  // La cámara se desliza de lado, una escena hacia cada costado.
  imagen: ({ indice, cuadros }) => `${encuadre("0.03", `${indice % 2 ? "-" : ""}0.028*(1-2*min(1\\,on/${cuadros}))`)},eq=saturation=1.28:contrast=1.03`,
  tarjeta: {
    fondo: [MORADO, "#25095a"], brillo: "#6c35d6", texto: "#ffffff",
    acento: AMARILLO, sobreAcento: "#25095a", boton: CORAL, botonWhatsapp: "#8df0b4", sobreBoton: "#1a0633",
  },
};
