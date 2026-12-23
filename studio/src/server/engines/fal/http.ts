// Llamadas a la cola de fal.ai. Ningún mensaje de error lleva la clave ni la respuesta sin limpiar.
import { request as pedirHttp } from "node:http";
import { request as pedirHttps } from "node:https";

export interface Respuesta { status: number; headers: Headers; cuerpo: any }

/** El pedido no llegó a fal.ai: repetirlo es seguro. */
export class NoEnviado extends Error {}
/** Pudo llegar, pero no hay respuesta: repetirlo podría pagarse dos veces. */
export class EnvioIncierto extends Error {}

const leerJson = (texto: string): any => { try { return JSON.parse(texto); } catch { return undefined; } };

/** Consulta o anula; estas llamadas se pueden repetir sin costo. */
export async function llamar(url: string, clave: string, esperaMs: number, method = "GET"): Promise<Respuesta> {
  try {
    const r = await fetch(url, { method, headers: { Authorization: `Key ${clave}` }, redirect: "error", signal: AbortSignal.timeout(esperaMs) });
    return { status: r.status, headers: r.headers, cuerpo: leerJson(await r.text()) };
  } catch {
    throw new Error("No hubo respuesta de fal.ai al consultar el pedido.");
  }
}

/**
 * Crea el pedido, que es lo que se paga. No usa `fetch` porque no dice si el envío llegó a salir.
 * `signal` solo lo corta mientras aún no salió completo.
 */
export function crear(url: string, clave: string, cuerpo: string, esperaMs: number, signal?: AbortSignal): Promise<Respuesta> {
  return new Promise((ok, no) => {
    const seguro = url.startsWith("https:");
    let conectado = false;
    let entregado = false;
    const req = (seguro ? pedirHttps : pedirHttp)(url, {
      method: "POST", agent: false,
      headers: { Authorization: `Key ${clave}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(cuerpo) },
    });
    const terminar = (fin: () => void) => { clearTimeout(reloj); signal?.removeEventListener("abort", alParar); fin(); req.destroy(); };
    const cortar = () => terminar(() => no(conectado && entregado
      ? new EnvioIncierto("fal.ai no respondió al crear el pedido.")
      : new NoEnviado("No se pudo conectar con fal.ai.")));
    const reloj = setTimeout(cortar, esperaMs);
    const alParar = () => { if (!(conectado && entregado)) cortar(); };
    signal?.addEventListener("abort", alParar, { once: true });

    req.once("socket", (s) => s.once(seguro ? "secureConnect" : "connect", () => { conectado = true; }));
    req.once("finish", () => { entregado = true; });
    req.on("error", cortar);
    req.once("response", (res) => {
      // Una respuesta antes de terminar el envío (p. ej. 413) también cuenta.
      conectado = entregado = true;
      const partes: Buffer[] = [];
      const headers = new Headers();
      for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") headers.set(k, v);
      const responder = () => terminar(() => ok({ status: res.statusCode ?? 0, headers, cuerpo: leerJson(Buffer.concat(partes).toString("utf8")) }));
      res.on("data", (b: Buffer) => partes.push(b));
      res.on("end", responder);
      // Con las cabeceras ya se sabe el resultado, y pueden traer el id aunque se corte el cuerpo.
      res.on("error", responder);
    });
    req.end(cuerpo);
  });
}
