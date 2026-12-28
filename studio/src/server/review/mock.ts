// El motor simulado aprueba todo; una prueba puede registrar después otra respuesta, que tiene prioridad.
import { registrarRespuestaMock } from "../engines/mock/respuestas.ts";
import { TAREA_CLIP } from "./clip.ts";
import { TAREA_REVISION, type Revision } from "./imagen.ts";

registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_REVISION),
  (): Revision => ({ problemas: [], motivo: "", puntaje: 9 }));
registrarRespuestaMock((p) => p.prompt.startsWith(TAREA_CLIP), () => ({ problemas: [] }));
