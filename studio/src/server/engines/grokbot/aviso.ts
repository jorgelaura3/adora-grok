import { request as pedirHttp } from "node:http";
import { request as pedirHttps } from "node:https";

/** Lo que se espera la respuesta cuando ya se pidió parar; menos de lo que la cola da al apagar. */
const ESPERA_AL_PARAR_MS = 3000;

/**
 * Envía el aviso. Termina bien si el bot lo aceptó o si pudo recibirlo aunque no llegara la respuesta:
 * repetirlo haría generar dos veces. No usa `fetch` porque no dice si el envío llegó a salir.
 */
export function enviarAviso(url: string, cuerpo: string, firma: string, esperaMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((ok, no) => {
    const seguro = url.startsWith("https:");
    let conectado = false;
    const req = (seguro ? pedirHttps : pedirHttp)(url, {
      method: "POST", agent: false,
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(cuerpo), "X-Signature": firma },
    });
    const terminar = (error?: string) => {
      clearTimeout(reloj);
      signal?.removeEventListener("abort", alParar);
      // Los mensajes propios no llevan la causa: puede incluir la dirección del webhook.
      if (error) no(new Error(error)); else ok();
      req.destroy();
    };
    const sinRespuesta = () => terminar(conectado ? undefined : "No se pudo conectar con Grok Bot.");
    let reloj = setTimeout(sinRespuesta, esperaMs);
    const alParar = () => { clearTimeout(reloj); reloj = setTimeout(sinRespuesta, Math.min(esperaMs, ESPERA_AL_PARAR_MS)); };
    signal?.addEventListener("abort", alParar, { once: true });

    req.once("socket", (s) => s.once(seguro ? "secureConnect" : "connect", () => { conectado = true; }));
    req.on("error", sinRespuesta);
    req.once("response", (res) => {
      res.on("error", () => {});
      const { statusCode = 0 } = res;
      terminar(statusCode >= 200 && statusCode < 300 ? undefined : `Grok Bot rechazó el pedido (HTTP ${statusCode}).`);
    });
    req.end(cuerpo);
  });
}
