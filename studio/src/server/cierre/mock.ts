// Diseño de prueba: cambia con lo que pide la persona, sin red.
import { registrarRespuestaMock } from "../engines/mock/respuestas.ts";
import type { DisenoCierre } from "../montage/diseno.ts";
import { leerBloque } from "../script/pedir.ts";
import { TAREA_CIERRE } from "./prompt.ts";

const COLORES: [RegExp, string][] = [[/roj[oa]/i, "#b3001b"], [/amarill[oa]/i, "#ffd400"], [/verde/i, "#0b6e4f"], [/azul/i, "#12355b"], [/negr[oa]/i, "#111111"], [/blanc[oa]/i, "#ffffff"]];

registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_CIERRE), ({ prompt }): DisenoCierre => {
  const pide = leerBloque<string>(prompt, "instrucciones") ?? "", [titular = "", ...extras] = leerBloque<string[]>(prompt, "pedidos") ?? [];
  const conFoto = !prompt.includes("no hay foto del producto"), escena = /ilustr|paisaje|playa|bosque|ciudad/i.test(pide);
  const color = COLORES.find(([r]) => r.test(pide))?.[1] ?? "#5b2be0", claro = ["#ffd400", "#ffffff"].includes(color);
  const tinta = claro ? "#111111" : "#ffffff";
  const base = { texto: "", x: 8, ancho: 84, alinear: "centro", tamano: 6, peso: "fuerte", mayusculas: false, color: tinta, giro: 0, icono: "ninguno", placa: null } as const;
  return {
    fondo: {
      tipo: escena ? "escena" : "liso", colores: [color], angulo: 0, escena: escena ? pide : "",
      velo: { color, opacidad: 0.4 }, patron: "ninguno", colorPatron: tinta,
    },
    formas: [],
    bloques: [
      { ...base, que: "marca", y: 11, alto: 4, tamano: 2.5 }, { ...base, que: "titular", texto: titular, y: 16, alto: 14 },
      ...(conFoto ? [{ ...base, que: "foto" as const, x: 20, ancho: 60, y: 32, alto: 22 }] : []),
      ...extras.slice(0, 1).map((texto) => ({ ...base, que: "extra" as const, texto, y: 55, alto: 4, tamano: 2.5 })),
      { ...base, que: "oferta", y: 60, alto: 8, tamano: 4 },
      { ...base, que: "boton", x: 12, ancho: 76, y: 71, alto: 7, tamano: 3, color, placa: { forma: "redondeada", relleno: tinta, borde: null } },
    ],
  };
});
