// «Entrevista en la calle»: quien lleva el micrófono pregunta y la otra persona responde.
import type { Tematica } from "../../shared/catalog.ts";
import type { Guion } from "../../shared/schemas.ts";
import { repartirMomentos, type Momento } from "./reparto.ts";

export const ENTREVISTA = "entrevista-callejera";
export const TITULO_ENTREVISTA = "# Quién habla en la entrevista";
/** Desde aquí hay lugar para otra pregunta. */
const CON_REPREGUNTA = 5;

/** La pregunta va sola: junto con la respuesta en una escena, donde habla uno solo, se perdía. */
export const momentosDeEntrevista = ([pregunta, ...resto]: Tematica["estructura"], escenas: number): Momento[] => [
  ...repartirMomentos([pregunta!], 1),
  ...repartirMomentos(resto, escenas - 1).map((m) => ({ ...m, numero: m.numero + 1 })),
];

export const reglasDeEntrevista = (escenas: number) => `${TITULO_ENTREVISTA}
- Son dos personajes: quien pregunta, con \`nombre\` «Reportero» o «Reportera», y quien responde, con un nombre propio.
- Escena 1: habla quien reporta, con el micrófono en la mano, y su \`voz\` es una sola pregunta entre signos (¿ ?). Si el gancho del ángulo no es una pregunta, conviértelo en una. Escena 2: responde la otra persona.
- ${escenas >= CON_REPREGUNTA ? "Más adelante quien reporta hace al menos otra pregunta en su propia escena. " : ""}Quien reporta no vende: el problema, el producto y la oferta los cuenta la persona entrevistada.`;

const esReportero = (nombre: string) => /report[ea]|entrevistador|periodista/i.test(nombre);

export function avisosDeEntrevista({ escenas }: Guion): string[] {
  const pregunta = (e?: Guion["escenas"][number]) => !!e && esReportero(e.hablante) && e.voz.includes("?");
  const minimo = escenas.length >= CON_REPREGUNTA ? 2 : 1;
  return [
    ...(pregunta(escenas[0]) ? [] : ["Entrevista: en la primera escena debe preguntar quien reporta."]),
    ...(escenas[1] && esReportero(escenas[1].hablante) ? ["Entrevista: en la segunda escena debe responder la persona entrevistada."] : []),
    ...(minimo > 1 && escenas.filter(pregunta).length < minimo ? ["Entrevista: quien reporta debe hacer al menos otra pregunta."] : []),
  ];
}
