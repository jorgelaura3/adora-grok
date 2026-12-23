// Respuestas del motor simulado: cuatro puntajes distintos y vistas siempre correctas.
import { registrarRespuestaMock } from "../../engines/mock/respuestas.ts";
import { leerBloque } from "../../script/pedir.ts";
import { TAREA_COMPROBAR, TAREA_PUNTAJE, type Comprobacion, type Puntajes } from "./prompts.ts";

const EJEMPLOS: [puntaje: number, motivo: string, descripcion: string][] = [
  [7.5, "Se ve cercana, aunque la luz es algo plana.", "Mujer de unos 30 años, piel trigueña, cara alargada, pelo castaño suelto y blusa clara."],
  [9, "Parece una foto real y encaja con el público.", "Mujer de unos 35 años, piel morena, cara redonda, pelo negro recogido y polo verde."],
  [8, "Transmite confianza, con un gesto un poco serio.", "Mujer de unos 40 años, piel clara, cara angulosa, pelo corto y camisa azul."],
  [6.5, "Tiene personalidad, pero la sonrisa se ve forzada.", "Mujer de unos 32 años, con pecas, pelo ondulado y suéter tejido."],
];

registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_PUNTAJE), ({ prompt }): Puntajes => {
  const opciones = leerBloque<number[]>(prompt, "opciones")!.map((opcion) => {
    const [puntaje, motivo, descripcion] = EJEMPLOS[(opcion - 1) % EJEMPLOS.length]!;
    return { opcion, puntaje, motivo, descripcion, descarte: "ninguno" as const };
  });
  return { opciones, recomendada: opciones.reduce((a, b) => (b.puntaje > a.puntaje ? b : a)).opcion };
});

registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_COMPROBAR), ({ prompt }): Comprobacion => ({
  vistas: leerBloque<Comprobacion["vistas"][number]["vista"][]>(prompt, "vistas")!.map((vista) => ({ vista, problemas: "", sirve: true })),
  adulta: true,
  descripcion: "Persona adulta de unos 35 años, piel trigueña, cara redonda, ojos cafés, pelo negro y ropa sencilla.",
}));
