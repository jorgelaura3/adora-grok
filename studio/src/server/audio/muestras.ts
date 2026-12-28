// Una frase corta en cada tono, para oírlo antes de pagar un video. Se crea la primera vez que alguien la pide y se guarda para siempre.
import { createHash } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { PAISES, VOCES } from "../../shared/schemas.ts";
import { comoInvitado, quien as quienPide } from "../access/sesion.ts";
import type { ContextoTrabajo, Ctx } from "../contracts.ts";
import { COMPLETO } from "../engines/registry.ts";
import { generoDe } from "../engines/runware/tarea.ts";
import { pedidoVoz, vozEscena, type PedidoVozEscena } from "./voz.ts";

/** Afirma, pregunta y exclama: ahí se notan los tonos. Cambiarla rehace todas las muestras. */
export const FRASE = "Así suena tu anuncio. ¿Qué pasó después? ¡Todo cambió en un solo día!";
const TIPO = "voz.muestra";
const ESPERA_MS = 90_000;

const Quien = z.object({
  motor: z.string().optional(), pais: z.enum(PAISES, "País no válido").default("LA"),
  /** La persona que hablará y su opción elegida: deciden si la voz es de hombre o de mujer. */
  persona: z.string().optional(), opcion: z.coerce.number().int().positive().optional(),
});
interface Carga { clave: string; pedido: PedidoVozEscena }

export function rutasMuestras(ctx: Ctx) {
  /** Por qué no hay muestra con ese motor; null si la hay. No nombra modelos ni proveedores. */
  function impedimento(motor?: string): string | null {
    const automatica = "Este motor hace la voz de forma automática: no tiene muestra.";
    if (motor === COMPLETO) return automatica;
    try {
      const m = ctx.engines.resolve("voice", motor);
      const id = m.quien?.({ kind: "voice", prompt: FRASE, language: "es-MX", voice: "cercano" }).id ?? m.id;
      // Gasta una cuota semanal que hace falta para los videos.
      return id === COMPLETO ? automatica : null;
    } catch { return "Por ahora no se pueden crear muestras: el servicio de voz no está listo."; }
  }

  function preparar(voz: string, { motor, pais, persona, opcion }: z.output<typeof Quien>): Carga {
    // Del narrador sin persona no se sabe el género: queda el que ese tono trae, igual que en el video.
    const genero = persona && generoDe(ctx.services.avatares.persona(persona, undefined, opcion).descripcion);
    const pedido = { texto: FRASE, voz, pais, motor, ...(genero && { quien: genero === "mujer" ? "Una mujer adulta." : "Un hombre adulto." }) };
    const enviado = pedidoVoz(ctx, FRASE, pedido), m = ctx.engines.resolve("voice", motor);
    const huella = createHash("sha256").update(JSON.stringify([m.locutor?.(enviado) ?? m.id, enviado])).digest("hex").slice(0, 24);
    return { clave: `muestra-voz-${voz}-${huella}.wav`, pedido };
  }

  // Va por la cola para que quede en el registro de gastos y se retome tras un reinicio.
  ctx.queue.register(TIPO, async ({ clave, pedido }: Carga, contexto: ContextoTrabajo) => {
    // Pudo terminar otra igual justo antes de crear este trabajo.
    if (await ctx.storage.head(clave)) return;
    const audio = await vozEscena(ctx)(pedido, contexto);
    await ctx.storage.put(clave, { path: await ctx.storage.local(audio.key) }, "audio/wav");
    for (const k of [audio.key, audio.original!]) await ctx.storage.delete(k).catch((e) => console.warn(`No se pudo borrar ${k}: ${(e as Error).message}`));
  });

  async function crear(carga: Carga): Promise<void> {
    const grupo = carga.clave.replace(/\.wav$/, "");
    const previo = ctx.queue.group(grupo).at(-1);
    let id = previo?.id;
    if (previo?.status === "fallido") ctx.queue.retry(previo.id);
    else if (!previo || previo.status === "listo" || previo.status === "cancelado") {
      ctx.services.recursos.anotar(grupo, "muestra", "Muestras de voz");
      id = ctx.queue.enqueue({ type: TIPO, groupId: grupo, payload: carga, maxAttempts: 2 }).id;
    }
    await ctx.queue.idle(grupo, ESPERA_MS);
    const { status, error } = ctx.queue.get(id!)!;
    if (status !== "listo") throw new Error(error ?? status);
  }

  ctx.app.get("/api/voces/muestras", (c) => c.json({ motivo: impedimento(quienPide().id ? undefined : c.req.query("motor")) }));
  // Es GET para que el navegador la reproduzca en el mismo clic: después de esperar, el celular ya no lo permite.
  ctx.app.get("/api/voces/:voz/muestra", async (c) => {
    const voz = z.enum(VOCES, "Voz no válida").parse(c.req.param("voz")), quien = comoInvitado(Quien.parse(c.req.query()));
    if (quien.persona && !ctx.services.recursos.esVisible(`avatar-${quien.persona}`)) throw new HTTPException(404, { message: "No existe esa persona" });
    c.header("Cache-Control", "no-store");
    const motivo = impedimento(quien.motor);
    if (motivo) throw new HTTPException(409, { message: motivo });
    const carga = preparar(voz, quien);
    if (!(await ctx.storage.head(carga.clave))) {
      try { await crear(carga); }
      catch (e) {
        console.warn(`No se pudo crear la muestra de la voz «${voz}»: ${(e as Error).message}`);
        return c.json({ error: "No se pudo crear la muestra. Puedes elegir el tono y seguir." }, 502);
      }
    }
    return c.redirect(`/api/files/${carga.clave}`);
  });
}
