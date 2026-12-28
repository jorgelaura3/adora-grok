// Cómo se llama en pantalla cada dato que el servidor puede rechazar.
import { api as pedir, ApiError } from "../api.ts";

const NOMBRE: Record<string, string> = {
  marca: "Marca o producto", queVende: "Qué vendes", publico: "A quién le hablas", dolor: "Qué problema tienen", oferta: "Qué ofreces", precio: "Precio",
  comoFunciona: "Cómo funciona", beneficios: "Beneficios", prohibido: "Qué no decir", indicaciones: "Otras indicaciones", pais: "País del anuncio", destino: "A dónde lleva el anuncio",
  duracion: "Duración", fotosProducto: "Fotos", video: "Video",
  correccion: "Qué es lo correcto", problema: "Por qué le sigue pasando", solucion: "Por qué tu producto lo resuelve",
  gancho: "Frase inicial", nombre: "Nombre", motivacion: "Qué mueve a la persona", situacion: "Dónde ocurre",
  nota: "Qué quieres cambiar", titulo: "Título", hablante: "Quién habla", voz: "Qué se dice", queSeVe: "Qué se ve",
  descripcion: "Cómo es la persona", fotoInspiracion: "Foto de inspiración", fotosPropias: "Fotos de tu cara", consentimiento: "Permiso para usar tu imagen",
};
const DEL_FINAL: Record<string, string> = { boton: "Texto del botón", instrucciones: "Cómo la quieres", imagen: "Imagen de la llamada a la acción", voz: "Qué se dice al final", titular: "Titular", oferta: "Oferta", detalle: "Detalle", llamado: "Botón" };
const DEL_TEXTO: Record<string, string> = { titulo: "Título de la publicación", textoPrincipal: "Texto principal" };
const LISTA: Record<string, string> = { dolores: "Molestia", deseos: "Deseo", objeciones: "Duda" };

/** `guion.escenas.0.voz` → «Escena 1, Qué se dice». Vacío si no es un campo que se vea. */
export function nombreCampo(ruta: string): string {
  const partes = ruta.split("."), ultima = partes.findLast((x) => !/^\d+$/.test(x)) ?? "";
  const numero = (lista: string) => Number(partes[partes.indexOf(lista) + 1]) + 1;
  const lista = partes.find((x) => LISTA[x]);
  if (lista) return numero(lista) ? `${LISTA[lista]} ${numero(lista)}` : LISTA[lista]!;
  if (partes.includes("cierre")) return DEL_FINAL[ultima] ?? "Tarjeta final";
  if (partes.includes("copy")) return DEL_TEXTO[ultima] ?? "Texto para la publicación";
  const nombre = NOMBRE[ultima] ?? "";
  return nombre && partes.includes("escenas") ? `Escena ${numero("escenas")}, ${nombre}` : nombre;
}

/** Como `api`, pero los errores nombran los campos igual que la pantalla. */
export const api: typeof pedir = (ruta, init) => pedir<any>(ruta, init).catch((e) => {
  if (!(e instanceof ApiError) || !e.detalles.length) throw e;
  const textos = e.detalles.map(({ campo, mensaje }) => { const n = nombreCampo(campo); return `${n && `${n}: `}${mensaje.replace(/\.$/, "")}.`; });
  throw new ApiError(textos.join(" "), e.status);
});
