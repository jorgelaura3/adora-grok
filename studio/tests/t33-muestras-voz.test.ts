import { describe, expect, it } from "vitest";
import { FRASE } from "../src/server/audio/muestras.ts";
import { medirDuracion } from "../src/server/audio/sonido.ts";
import { pedidoVoz } from "../src/server/audio/voz.ts";
import type { Uso } from "../src/server/costs/tipos.ts";
import type { PedidoMotor, PedidoVoz } from "../src/shared/engine.ts";
import { appDePrueba } from "./helpers.ts";

/** «espia» hace la voz con el simulado, cobra 0,002 y dice con qué voz lee. */
async function montar(dir?: string) {
  const s = await appDePrueba({ ENGINE_POLL_MS: "5", JOBS_BACKOFF_MS: "5" }, dir);
  const mock = s.ctx.engines.list().find((m) => m.id === "mock")!;
  const pedidos: PedidoMotor[] = [];
  const espia = { modelo: "uno", fallar: false };
  s.ctx.engines.register({
    ...mock, id: "espia", nombre: "Marca Secreta", costo: () => 0.002, locutor: (p) => `${espia.modelo}:${p.voice}`,
    async start(p) { pedidos.push(p); if (espia.fallar) throw new Error("Marca Secreta no contesta"); return mock.start(p); },
  });
  s.start();
  const pedir = (voz: string, extra: Record<string, string> = {}) => s.app.request(`/api/voces/${voz}/muestra?${new URLSearchParams({ motor: "espia", ...extra })}`);
  const clave = async (r: Response | Promise<Response>) => {
    const x = await r;
    expect(x.status).toBe(302);
    return x.headers.get("location")!.replace("/api/files/", "");
  };
  const motivo = async (motor?: string) => ((await (await s.app.request(`/api/voces/muestras${motor ? `?motor=${motor}` : ""}`)).json()) as { motivo: string | null }).motivo;
  return { ...s, pedidos, espia, pedir, clave, motivo };
}

describe("muestras de voz", () => {
  it("se crea una sola vez, con el mismo pedido que el narrador, y queda en el registro de gastos", async () => {
    const s = await montar();
    const claves = await Promise.all([s.pedir("calida", { pais: "PE" }), s.pedir("calida", { pais: "PE" }), s.pedir("calida", { pais: "PE" })].map(s.clave));
    expect(new Set(claves).size).toBe(1);
    expect(await s.clave(s.pedir("calida", { pais: "PE" }))).toBe(claves[0]);
    expect(s.pedidos).toEqual([pedidoVoz(s.ctx, FRASE, { voz: "calida", pais: "PE" })]);
    const segundos = await medirDuracion(await s.storage.local(claves[0]!));
    expect(segundos).toBeGreaterThan(3);
    expect(segundos).toBeLessThan(7);
    const uso = (await (await s.app.request(`/api/usos/${claves[0]!.replace(".wav", "")}`)).json()) as Uso;
    expect(uso.motores).toEqual([{ motor: "espia", nombre: "Marca Secreta", pedidos: { voice: 1 }, usd: 0.002 }]);
  });

  it("tras reiniciar el estudio sigue guardada", async () => {
    const s = await montar(), clave = await s.clave(s.pedir("alegre"));
    await s.cerrar();
    const otro = await montar(s.dir);
    expect(await otro.clave(otro.pedir("alegre"))).toBe(clave);
    expect(otro.pedidos).toEqual([]);
  });

  it("otro tono, país o modelo de voz es otra muestra; volver al anterior no cuesta", async () => {
    const s = await montar();
    const pedir = async (voz: string, pais: string) => s.clave(s.pedir(voz, { pais }));
    const primera = await pedir("calida", "PE");
    const otras = [await pedir("alegre", "PE"), await pedir("calida", "MX")];
    s.espia.modelo = "dos";
    otras.push(await pedir("calida", "PE"));
    expect(new Set([primera, ...otras]).size).toBe(4);
    s.espia.modelo = "uno";
    expect(await pedir("calida", "PE")).toBe(primera);
    expect(s.pedidos).toHaveLength(4);
  });

  it("con una persona, la voz es del género de su descripción, y dos iguales comparten muestra", async () => {
    const s = await montar();
    const quien: Record<string, string> = { a: "Mujer de 35 años", b: "Una señora de 60", c: "Hombre de 40 años", d: "Persona de 30 años" };
    s.ctx.services.avatares.persona = (id) => ({ label: "A", descripcion: quien[id]!, keys: [] });
    const claves: Record<string, string> = {};
    for (const persona of Object.keys(quien)) claves[persona] = await s.clave(s.pedir("cercano", { persona }));
    expect(claves.a).toBe(claves.b);
    expect(new Set(Object.values(claves)).size).toBe(3);
    expect(claves.d).toBe(await s.clave(s.pedir("cercano")));
    expect((s.pedidos as PedidoVoz[]).map((p) => p.style!.split("Es la voz de esta persona: ")[1])).toEqual(["Una mujer adulta.", "Un hombre adulto.", undefined]);
  });

  it("si falla lo dice sin nombrar al proveedor, y al pedirla otra vez sale", async () => {
    const s = await montar();
    s.espia.fallar = true;
    const r = await s.pedir("energico"), cuerpo = await r.text();
    expect(r.status).toBe(502);
    expect(cuerpo).toContain("Puedes elegir el tono y seguir");
    expect(cuerpo).not.toContain("Secreta");
    s.espia.fallar = false;
    await s.clave(s.pedir("energico"));
    expect((await s.pedir("inventada")).status).toBe(400);
    expect((await s.pedir("energico", { persona: "no-existe" })).status).toBe(404);
  });

  it("con Grok Bot no gasta cuota, aunque lo elija la tabla de modelos", async () => {
    const s = await montar();
    expect(await s.motivo()).toBeNull();
    expect(await s.motivo("espia")).toBeNull();
    expect(await s.motivo("grokbot")).toMatch(/automática/);
    expect((await s.pedir("calida", { motor: "grokbot" })).status).toBe(409);

    const m = await appDePrueba({ MOTOR: "modelos", RUNWARE_API_KEY: "x", GROK_BOT_WEBHOOK_URL: "http://localhost:1/x", GROK_BOT_SIGNING_SECRET: "x".repeat(40) });
    const motivo = async () => ((await (await m.app.request("/api/voces/muestras")).json()) as { motivo: string | null }).motivo;
    expect(await motivo()).toBeNull();
    expect((await m.json("/api/modelos/uso", { uso: "voice", modelo: "grok" }, "PUT")).status).toBe(200);
    expect(await motivo()).toMatch(/automática/);
    expect((await m.app.request("/api/voces/calida/muestra")).status).toBe(409);
    const sinClave = await appDePrueba({ MOTOR: "modelos" });
    expect((await sinClave.app.request("/api/voces/calida/muestra")).status).toBe(409);
  });

  it("la tabla de modelos dice qué voz de qué modelo leerá", async () => {
    const s = await appDePrueba({ MOTOR: "modelos", RUNWARE_API_KEY: "x" });
    const locutor = (voz: string, quien?: string) => s.engines.resolve("voice").locutor!(pedidoVoz(s.ctx, FRASE, { voz, pais: "LA", quien }));
    expect([locutor("cercano"), locutor("calida"), locutor("cercano", "Una mujer adulta.")])
      .toEqual(["runware:gemini-3.8-flash-tts:Achird", "runware:gemini-3.8-flash-tts:Sulafat", "runware:gemini-3.8-flash-tts:Callirrhoe"]);
    await s.json("/api/modelos/uso", { uso: "voice", modelo: "minimax-speech-2.8" }, "PUT");
    expect(locutor("cercano")).toBe("runware:minimax-speech-2.8:Spanish_ReliableMan");
  });
});
