// Algunas claves empiezan por el nombre del motor que hizo el archivo, y las de los ejemplos dicen el modelo. Un invitado ve otras que llevan al mismo sitio.
import { EJEMPLOS } from "../ejemplos/lista.ts";

const PREFIJOS = [["runware-", "pieza-a-"], ["fal-", "pieza-b-"]] as const;
/** El número es el lugar en la lista: basta mientras la página está abierta. */
const DE_EJEMPLOS = new Map(EJEMPLOS.flatMap((e, i) => [e.key, ...(e.portada ? [e.portada] : [])]
  .map((k): [string, string] => [k, `ejemplo-${i + 1}${k === e.key ? "" : "-portada"}${k.slice(k.lastIndexOf("."))}`])));
const REALES = new Map([...DE_EJEMPLOS].map(([real, visto]) => [visto, real]));

const cambiar = (key: string, [de, a]: readonly [string, string]) => (key.startsWith(de) ? a + key.slice(de.length) : undefined);
/** Cualquier otro texto queda igual. */
export function disfrazar(texto: string): string {
  if (!/^[\w-]+(\.[\w-]+)+$/.test(texto)) return texto;
  return DE_EJEMPLOS.get(texto) ?? PREFIJOS.map((p) => cambiar(texto, p)).find(Boolean) ?? texto;
}
export const claveReal = (key: string): string => REALES.get(key) ?? PREFIJOS.map(([de, a]) => cambiar(key, [a, de])).find(Boolean) ?? key;
