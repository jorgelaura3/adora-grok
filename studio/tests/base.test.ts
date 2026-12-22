import { expect, it } from "vitest";
import guion from "./fixtures/guion-licuamas.json" with { type: "json" };
import { Guion, PedidoV1 } from "../src/shared/schemas.ts";
import { appDePrueba } from "./helpers.ts";

it("responde en /api/health", async () => {
  const s = await appDePrueba();
  const r = await s.app.request("/api/health");
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true, db: true });
});
it("acepta el guion real de Licuamás", () => {
  const g = Guion.parse(guion);
  expect(g.escenas).toHaveLength(6);
  expect(g.cierre.llamado).toBe("Escríbenos por WhatsApp");
});
it("rechaza un guion sin escenas", () => expect(Guion.safeParse({ ...guion, escenas: [] }).success).toBe(false));
it("exige público, dolor y oferta salvo con guion propio", () => {
  const brief = { marca: "X", queVende: "Y" };
  expect(PedidoV1.safeParse({ brief, carrito: [{ tematica: "bloques" }] }).success).toBe(false);
  expect(PedidoV1.safeParse({ brief, carrito: [{ tematica: "bloques", guionPropio: "Hola." }] }).success).toBe(true);
});
