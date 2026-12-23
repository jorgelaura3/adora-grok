import { clasico, type Estilo } from "./base.ts";
import { bloques } from "./bloques.ts";
import { contraste } from "./contraste.ts";
import { impacto } from "./impacto.ts";
import { limpio } from "./limpio.ts";
import { mano } from "./mano.ts";
import { minusculas } from "./minusculas.ts";

export const ESTILO_BASE = "clasico";
/** Las claves son los ids de `estilo` en el catálogo, más el básico. */
export const ESTILOS: Record<string, Estilo> = { clasico, casa: impacto, apple: limpio, metal: contraste, rotulador: mano, minusculas, collado2: bloques };
