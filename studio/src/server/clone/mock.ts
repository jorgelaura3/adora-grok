// Análisis del motor simulado: una estructura creíble con la duración y los cortes medidos.
import { registrarRespuestaMock } from "../engines/mock/respuestas.ts";
import { leerBloque } from "../script/pedir.ts";
import { TAREA_ANALISIS, type Respuesta } from "./analizar.ts";
import type { EscenaAnuncio } from "./esquema.ts";
import type { Medidas } from "./medir.ts";

const HILO: Omit<EscenaAnuncio, "segundos" | "inicio">[] = [
  { objetivo: "gancho", encuadre: "primer plano a la altura de los ojos", movimiento: "acercamiento rápido", queSeVe: "Una persona se detiene de golpe al notar algo que no esperaba" },
  { objetivo: "problema", encuadre: "plano medio", movimiento: "cámara en mano", queSeVe: "La persona intenta resolver la tarea como siempre y se frustra" },
  { objetivo: "producto", encuadre: "plano detalle desde arriba", movimiento: "cámara fija", queSeVe: "Unas manos toman el producto y empiezan a usarlo" },
  { objetivo: "resultado", encuadre: "plano medio frontal", movimiento: "alejamiento suave", queSeVe: "La persona termina antes de lo previsto y sonríe" },
  { objetivo: "oferta", encuadre: "plano frontal centrado", movimiento: "acercamiento lento", queSeVe: "El producto queda solo en el centro, listo para pedirlo" },
];

registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_ANALISIS), ({ prompt, inputs = [] }): Respuesta => {
  const { duracion, planos } = leerBloque<Pick<Medidas, "duracion" | "planos">>(prompt, "medidas")!;
  const n = Math.min(15, Math.max(3, planos.length));
  const seEscucho = inputs.some((e) => e.label === "sonido");
  return {
    formato: "Demostración con historia corta", gancho: "Una reacción de sorpresa antes de explicar nada",
    ritmo: "Cortes rápidos al inicio y más calma al mostrar el producto", tono: "Cercano y con humor", estiloVisual: "Luz natural, colores cálidos y casa real",
    voz: "narrador", llamado: "comprar", seEscucho,
    escenas: Array.from({ length: n }, (_, i) => ({ ...HILO[Math.round((i * (HILO.length - 1)) / (n - 1))]!, segundos: planos.length === n ? planos[i]!.fin - planos[i]!.inicio : duracion / n })),
    ajeno: { marcas: ["Trapex"], personas: [], frases: seEscucho ? ["Yo barría tres veces y el piso seguía igual.", "Con Trapex el polvo ya no tiene dónde esconderse."] : [], lemas: [] },
  };
});
