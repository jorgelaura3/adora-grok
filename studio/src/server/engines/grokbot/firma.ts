import { createHmac } from "node:crypto";

/** Cabecera X-Signature, igual a la de functions/_lib/sign.js: la rutina ya la valida. */
export function firmar(secreto: string, cuerpo: string, segundos = Math.floor(Date.now() / 1000)) {
  return `t=${segundos},v1=${createHmac("sha256", secreto).update(`${segundos}.${cuerpo}`).digest("hex")}`;
}
