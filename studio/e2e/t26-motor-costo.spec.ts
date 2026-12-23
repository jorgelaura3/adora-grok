import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Servidor real con el motor simulado. El motor de pago listo se finge en la red: aquí nunca hay claves.
const dir = process.env.CAPTURAS;
const captura = async (page: Page, nombre: string) => {
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${nombre}.png`), fullPage: true });
};
const cabe = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const seguir = (page: Page) => page.getByRole("button", { name: "Siguiente" }).click();
const costo = (page: Page) => page.getByRole("region", { name: "Costo estimado" });

async function hastaResumen(page: Page) {
  await page.goto("/v1");
  await page.getByRole("checkbox", { name: "Mundo tejido" }).check();
  await seguir(page);
  await seguir(page);
  for (const [campo, texto] of [["Marca o producto", "LicuaMás"], ["Qué vendes", "Licuadora portátil USB"], ["A quién le hablas", "Personas apuradas"], ["Qué problema tienen", "Salen sin desayunar"], ["Qué ofreces", "Envío gratis"]] as const)
    await page.getByRole("textbox", { name: campo }).fill(texto);
  await seguir(page);
  await seguir(page);
  await page.getByRole("button", { name: "Escribir el mío" }).click();
  await page.getByRole("textbox", { name: "Frase inicial" }).fill("Mira lo que hay dentro");
  await seguir(page);
  await expect(page.getByRole("group", { name: "Con qué se hace" })).toBeVisible();
}

for (const [pantalla, width] of [["escritorio", 1280], ["movil", 375]] as const) {
  test(`${pantalla}: sin claves se usa el de siempre, y la página del video dice lo gastado`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await hastaResumen(page);
    await expect(page.getByRole("radio", { name: "Simulado" })).toBeChecked();
    const fal = page.getByRole("radio", { name: /fal/i });
    await expect(fal).toBeDisabled();
    await expect(fal).toHaveAccessibleDescription(/No disponible: falta.*FAL_KEY/);
    await expect(costo(page)).toContainText(/\d+ a \d+ ejecuciones/);
    await expect(costo(page)).not.toContainText("US$");
    await cabe(page);
    await captura(page, `resumen-sin-claves-${pantalla}`);

    const enviado = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/videos");
    await page.getByRole("button", { name: /^Crear/ }).click();
    const { videos: [{ id }] } = await (await enviado).json();
    await expect.poll(async () => (await (await page.request.get(`/api/videos/${id}`)).json()).estado, { timeout: 40_000 }).toBe("completado");
    await page.goto(`/videos/${id}`);
    const gasto = page.getByRole("region", { name: "Motor y gasto" });
    await expect(gasto).toContainText("Hecho con Simulado.");
    await expect(gasto).toContainText(/\d+ ejecuciones.*imágenes.*clips/s);
    await gasto.scrollIntoViewIfNeeded();
    await cabe(page);
    await captura(page, `video-${pantalla}`);
  });

  test(`${pantalla}: con un motor de pago muestra dólares y lo que hace Grok Bot, y viaja en el pedido`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.route("**/api/engines", (r) => r.fulfill({ json: [
      { id: "fal", nombre: "fal.ai", kinds: ["image", "video"], disponible: true, falta: null, porDefecto: false, completa: { nombre: "Grok Bot", falta: null } },
      { id: "grokbot", nombre: "Grok Bot", kinds: ["text", "image", "video", "voice", "music"], disponible: true, falta: null, porDefecto: true },
      { id: "replicate", nombre: "Replicate", kinds: ["image", "video"], disponible: false, falta: "falta configurar REPLICATE_API_TOKEN", porDefecto: false, completa: { nombre: "Grok Bot", falta: null } },
    ] }));
    const estimados: (string | undefined)[] = [];
    await page.route("**/api/costos/videos", (r) => {
      const { motor } = r.request().postDataJSON();
      estimados.push(motor);
      const grok = (minimo: number, maximo: number) => ({ motor: "grokbot", nombre: "Grok Bot", pedidos: { minimo, maximo }, usd: null });
      return r.fulfill({ json: { videos: 1, costo: { motores: motor === "fal"
        ? [{ motor: "fal", nombre: "fal.ai", pedidos: { minimo: 8, maximo: 16 }, usd: { minimo: 1.12, maximo: 1.761 } }, grok(6, 20)] : [grok(14, 36)] } } });
    });
    let pedido: { motor?: string } | undefined;
    await page.route(/\/api\/videos(\?|$)/, (r) => {
      if (r.request().method() !== "POST") return r.fallback();
      pedido = r.request().postDataJSON();
      return r.fulfill({ status: 503, json: { error: "Prueba terminada" } });
    });
    await hastaResumen(page);
    await expect(page.getByRole("radio").first()).toHaveAccessibleName("Grok Bot");
    await expect(costo(page)).toContainText("14 a 36 ejecuciones");
    // Con el teclado: la que no está lista se salta.
    await page.getByRole("radio", { name: "Grok Bot" }).focus();
    await page.keyboard.press("ArrowDown");
    const fal = page.getByRole("radio", { name: "fal.ai" });
    await expect(fal).toBeChecked();
    await expect(fal).toHaveAccessibleDescription("Hace las imágenes y los clips. Grok Bot se encarga de los textos y la revisión de imágenes, la voz y la música.");
    await expect(costo(page)).toContainText("de US$ 1.12 a 1.77");
    await expect(costo(page)).toContainText("8 a 16 pedidos");
    await expect(costo(page)).toContainText("6 a 20 ejecuciones");
    expect(estimados).toEqual([undefined, "fal"]);
    await cabe(page);
    await captura(page, `resumen-pago-${pantalla}`);
    await page.reload();
    await expect(fal).toBeChecked();
    await page.getByRole("button", { name: /^Crear/ }).click();
    await expect(page.getByText("Prueba terminada")).toBeVisible();
    expect(pedido!.motor).toBe("fal");
  });
}

for (const [pantalla, width] of [["escritorio", 1280], ["movil", 375]] as const)
  test(`${pantalla}: continuar un video cancelado dice antes lo que cuesta, y sin el cálculo también se puede`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.route("**/api/videos/v9", (r) => r.fulfill({ json: {
      id: "v9", lote: "l9", creado: new Date().toISOString(), estado: "cancelado", progreso: 0.4, avisos: [], escenas: [], motor: { id: "fal", nombre: "fal.ai", deducido: true },
      pedido: { brief: { marca: "LicuaMás" }, item: { tematica: "crochet", angulos: [] } },
    } }));
    let falla = false;
    await page.route(/\/v9\/reintentar\?estimar=1$/, (r) => (falla ? r.fulfill({ status: 409, json: { error: "No se sabe cuánto cobra fal.ai por cada clip." } }) : r.fulfill({ json: {
      minimo: 3, maximo: 5, puedeCorregir: true, escenas: [], costo: { motores: [
        { motor: "fal", nombre: "fal.ai", pedidos: { minimo: 2, maximo: 3 }, usd: { minimo: 0.8, maximo: 1.2 } }, { motor: "grokbot", nombre: "Grok Bot", pedidos: { minimo: 1, maximo: 2 }, usd: null },
      ] },
    } })));
    await page.goto("/videos/v9");
    await expect(page.getByRole("region", { name: "Motor y gasto" })).toContainText("No hay gastos registrados.");
    await page.getByRole("button", { name: "Continuar" }).click();
    const dialogo = page.getByRole("dialog", { name: "¿Continuar este video?" });
    await expect(dialogo).toContainText("fal.ai: de US$ 0.80 a 1.20 aproximados, 2 a 3 pedidos.");
    await expect(dialogo).toContainText("Grok Bot: 1 a 2 ejecuciones.");
    await cabe(page);
    await captura(page, `continuar-${pantalla}`);
    await dialogo.getByRole("button", { name: "Volver" }).click();
    falla = true;
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(dialogo).toContainText("No se pudo calcular el costo. No se sabe cuánto cobra fal.ai por cada clip.");
    await expect(dialogo.getByRole("button", { name: "Continuar" })).toBeEnabled();
  });

test("si no se puede calcular el costo, igual se puede crear", async ({ page }) => {
  await page.route("**/api/costos/videos", (r) => r.fulfill({ status: 500, json: { error: "No se pudo calcular" } }));
  await hastaResumen(page);
  await expect(costo(page)).toContainText("No se pudo calcular");
  await expect(page.getByRole("button", { name: /^Crear/ })).toBeEnabled();
});
