// Quién está pidiendo. Lo pone el acceso en cada visita y la cola en cada trabajo, así el gasto siempre tiene a quién cobrarse.
import { AsyncLocalStorage } from "node:async_hooks";

export type Modo = "administrador" | "invitado";
export interface Persona {
  modo: Modo;
  /** El nombre normalizado de un invitado; vacío = administrador. Es lo que se guarda junto a cada trabajo y cada gasto. */
  id: string;
  /** Como lo escribió. */
  nombre: string;
}
/** `GET /api/sesion`. */
export interface VistaSesion { modo: Modo; nombre: string; /** Se entró con contraseña: se puede salir. */ salir: boolean }

const ADMIN: Persona = { modo: "administrador", id: "", nombre: "Administrador" };
const enCurso = new AsyncLocalStorage<Persona>();

export const quien = (): Persona => enCurso.getStore() ?? ADMIN;
export const como = <T>(p: Persona, fn: () => T): T => enCurso.run(p, fn);
export const personaDe = (id: string, nombre = id): Persona => (id ? { modo: "invitado", id, nombre } : ADMIN);

const MAX_NOMBRE = 60;
/** null si no es un nombre. «Ana  María» y «ana maria» son la misma persona; la ñ no es una tilde. */
export function invitado(escrito: unknown): Persona | null {
  if (typeof escrito !== "string") return null;
  const nombre = escrito.normalize("NFC").replace(/\p{C}/gu, "").replace(/\s+/g, " ").trim();
  const id = nombre.toLowerCase().normalize("NFD").replace(/n\u0303/g, "ñ").replace(/\p{M}/gu, "");
  return nombre.length <= MAX_NOMBRE && (id.match(/\p{L}/gu)?.length ?? 0) >= 2 ? personaDe(id, nombre) : null;
}

/** Un invitado usa siempre el motor por defecto, y su id de pedido no puede coincidir con el de otra persona. */
export function comoInvitado<T extends { motor?: string; pedidoId?: string }>(pedido: T): T {
  const { id } = quien();
  return id ? { ...pedido, motor: undefined, ...(pedido.pedidoId && { pedidoId: `${id}|${pedido.pedidoId}` }) } : pedido;
}
