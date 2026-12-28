import { describe, expect, it } from "vitest";
import { cargarCatalogo } from "../src/server/catalog/module.ts";
import { PedidoV1 } from "../src/shared/schemas.ts";
import { armarPedido, combinar, desactualizado, disponibles, duraciones, lineas, medirGuion, negocioDe, pasosDe, prepararEnvio, segundos, totalVideos, VACIO, validar, type Borrador } from "../src/web/v1/borrador.ts";

const cat = cargarCatalogo();
const angulo = (id: string, elegido = true) => ({ id, elegido, nombre: `Nombre ${id}`, gancho: `Gancho ${id}`, motivacion: "", situacion: "" });
const lleno: Borrador = {
  ...VACIO, tematicas: ["crochet", "bloques"], marca: "LicuaMás", queVende: "Licuadora", publico: "Oficina", dolor: "Prisa", oferta: "Envío gratis",
  angulos: [angulo("a"), angulo("b"), angulo("c", false)],
};

describe("borrador del asistente", () => {
  it("cruza ángulos y temáticas, y repite el ángulo según la cantidad", () => {
    const b = { ...lleno, cantidades: { "crochet|a": 3, "bloques|b": 0 } };
    const { carrito } = PedidoV1.parse(armarPedido(b, cat));
    expect(carrito.map((i) => [i.tematica, i.angulos.map((a) => a.nombre)])).toEqual([
      ["crochet", ["Nombre a", "Nombre a", "Nombre a", "Nombre b"]], ["bloques", ["Nombre a"]],
    ]);
    expect(totalVideos(lineas(b, cat))).toBe(5);
  });

  it("reparte en varios grupos cuando una temática pasa de diez videos", () => {
    const { carrito } = PedidoV1.parse(armarPedido({ ...lleno, tematicas: ["crochet"], cantidades: { "crochet|a": 10, "crochet|b": 4 } }, cat));
    expect(carrito.map((i) => i.angulos.length)).toEqual([10, 4]);
  });

  it("con guion propio no hay ángulos y público, problema y oferta son opcionales", () => {
    const b: Borrador = { ...lleno, modo: "propio", guionPropio: "Hola.\n\nEsto es nuevo.\n\nPídelo.\n\nChau.", publico: "", dolor: "", oferta: "", cantidades: { "crochet|propio": 2 } };
    expect(pasosDe(b).map((p) => p.id)).not.toContain("angulos");
    expect(validar("negocio", b, cat)).toEqual({});
    const { carrito } = PedidoV1.parse(armarPedido(b, cat));
    expect(carrito).toMatchObject([{ cantidad: 2, clips: 4, angulos: [], guionPropio: b.guionPropio }, { cantidad: 1 }]);
  });

  it("señala lo que falta en cada paso", () => {
    expect(Object.keys(validar("negocio", VACIO, cat))).toEqual(["marca", "queVende", "publico", "dolor", "oferta"]);
    expect(validar("negocio", { ...lleno, mostrarPrecio: true }, cat)).toHaveProperty("precio");
    expect(validar("negocio", { ...lleno, beneficios: "a\nb\nc\nd\ne\nf\ng" }, cat)).toHaveProperty("beneficios");
    expect(validar("angulos", { ...lleno, angulos: [{ ...angulo("x"), gancho: " " }] }, cat)).toHaveProperty("gancho-x");
    expect(validar("resumen", { ...lleno, angulos: [angulo("a")], cantidades: { "crochet|a": 0, "bloques|a": 0 } }, cat)).toHaveProperty("carrito");
  });

  it("ofrece duraciones dentro de la ideal de cada temática", () => {
    for (const t of disponibles(cat)) for (const { clips } of duraciones(t)) {
      expect(segundos(clips)).toBeGreaterThanOrEqual(t.duracionIdeal![0]);
      expect(segundos(clips)).toBeLessThanOrEqual(t.duracionIdeal![1]);
    }
    // Hasta 75 s, 15 escenas como mucho; un texto más largo se reparte en más, para que ninguna se haga eterna.
    expect([150, 180, 400].map((n) => medirGuion("palabra ".repeat(n)).clips)).toEqual([15, 15, 34]);
  });

  it("descarta campos dañados de un borrador guardado", () => {
    expect(combinar({ marca: "Mía", tematicas: "crochet", paso: 3, consulta: "c1", otra: 1 })).toEqual({ ...VACIO, marca: "Mía", consulta: "c1" });
    expect(combinar(null)).toEqual(VACIO);
  });

  it("de un ángulo, una foto o una cantidad rota se pierde solo eso", () => {
    const b = combinar({
      ...lleno, angulos: [null, { id: "x", elegido: true }, "texto", angulo("a")], fotos: [{ nombre: "sin clave" }, null, { key: "a.png", nombre: "a" }],
      cantidades: { "crochet|a": 2, "bloques|a": "3", "crochet|x": -1 }, clips: null, tematicas: ["crochet", 7], envio: { id: 1 },
    });
    expect(b.angulos).toEqual([{ id: "x", elegido: true, nombre: "", gancho: "", motivacion: "", situacion: "" }, angulo("a")]);
    expect(b).toMatchObject({ marca: "LicuaMás", fotos: [{ key: "a.png", nombre: "a" }], cantidades: { "crochet|a": 2 }, clips: {}, tematicas: ["crochet"], envio: null });
    expect(validar("angulos", b, cat)).toHaveProperty("gancho-x");
    expect(combinar(JSON.parse(JSON.stringify(lleno)))).toEqual(lleno);
  });

  it("marca los ángulos pensados para otro negocio", () => {
    const de = (b: Borrador): Borrador => ({ ...b, angulos: [{ ...angulo("a"), para: negocioDe(b) }, angulo("mio")] });
    const b = de(lleno);
    expect(validar("angulos", b, cat)).toEqual({});
    expect(validar("angulos", { ...b, precio: "S/ 5" }, cat)).toEqual({});
    for (const cambio of [{ marca: "Zapatos Rex" }, { queVende: "Zapatos" }, { publico: "Corredores" }]) {
      const otro = { ...b, ...cambio };
      expect(otro.angulos.map((a) => desactualizado(a, otro))).toEqual([true, false]);
      expect(validar("angulos", otro, cat)).toHaveProperty("angulos");
    }
  });

  it("limita el pedido a 30 videos", () => {
    const b = { ...lleno, cantidades: { "crochet|a": 10, "crochet|b": 10, "bloques|a": 10, "bloques|b": 1 } };
    expect(validar("resumen", b, cat).carrito).toContain("hasta 30 videos. Quita 1.");
    expect(validar("resumen", { ...b, cantidades: { ...b.cantidades, "bloques|b": 0 } }, cat)).toEqual({});
  });

  it("el mismo pedido conserva su id; uno distinto recibe otro", () => {
    const envio = prepararEnvio(lleno, cat);
    const guardado = combinar(JSON.parse(JSON.stringify({ ...lleno, envio })));
    expect(prepararEnvio(guardado, cat)).toEqual(envio);
    expect(prepararEnvio({ ...guardado, marca: "Otra" }, cat).id).not.toBe(envio.id);
  });
});
