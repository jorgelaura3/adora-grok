// Respuesta del motor simulado para la estrategia: usa la ficha y declara lo que supuso.
import type { Brief } from "../../../shared/schemas.ts";
import { registrarRespuestaMock } from "../../engines/mock/respuestas.ts";
import { leerBloque } from "../../script/pedir.ts";
import { TAREA_ESTRATEGIA, type EstrategiaIA } from "./estrategia.ts";

registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_ESTRATEGIA), ({ prompt }): EstrategiaIA => {
  const f = leerBloque<Brief>(prompt, "ficha")!;
  const idea = (texto: string, ...supuestos: string[]) => ({ texto, supuestos });
  return {
    supuestos: [
      { id: "s1", texto: `${f.marca} se aprende a usar sin leer un manual` },
      { id: "s2", texto: "La compra suele decidirse en pareja" },
    ],
    dolores: [idea(f.dolor || "Lo de siempre no le funciona"), idea("Siente que pierde tiempo cada día"), idea("Ya probó otras cosas y las dejó")],
    deseos: [idea("Quiere resolverlo sin complicarse"), idea("Quiere empezar el mismo día, sin manual", "s1"), idea("Quiere sentir que eligió bien")],
    objeciones: [idea("¿Y si no lo uso?"), idea("Tengo que consultarlo en casa", "s2"), idea("¿Será difícil de usar?")],
    mecanismo: {
      problema: idea("Las soluciones habituales piden más tiempo del que tiene"),
      solucion: idea(f.comoFunciona || `${f.marca} es ${f.queVende} y se adapta a su rutina`),
    },
  };
});
