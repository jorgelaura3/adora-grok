import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const dir = process.env.CAPTURAS;
const captura = async (page: Page, nombre: string) => {
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${nombre}.png`), fullPage: true });
};
const cabe = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const seguir = (page: Page) => page.getByRole("button", { name: "Siguiente" }).click();
/** Cada segundo cuesta 0,10 USD: basta para ver que el precio sigue a la duración. */
const cotizar = (segundos: number) => {
  const usd = { minimo: segundos / 10, maximo: segundos / 10 + 1 };
  return { videos: 1, calidad: "720p", costo: { motores: [{ motor: "runware", nombre: "Runware", pedidos: { minimo: 10, maximo: 20 }, usd }] }, desglose: [], calidades: [{ id: "720p", usd }] };
};
const negocio = async (page: Page) => {
  for (const [campo, texto] of [["Marca o producto", "LicuaMás"], ["Qué vendes", "Licuadora portátil USB"], ["A quién le hablas", "Personas apuradas"], ["Qué problema tienen", "Salen sin desayunar"], ["Qué ofreces", "Envío gratis"]] as const)
    await page.getByRole("textbox", { name: campo }).fill(texto);
};

for (const [pantalla, width, colorScheme] of [["escritorio", 1280, "light"], ["movil", 390, "dark"], ["chico", 320, "light"]] as const) {
  test.describe(pantalla, () => {
    test.use({ viewport: { width, height: 812 }, colorScheme });

    test("«Crear video»: escribir los segundos, ver las escenas y el precio, y pedirlo", async ({ page }) => {
      const cotizados: (number | undefined)[] = [];
      await page.route("**/api/costos/videos", (r) => {
        const [a] = r.request().postDataJSON().carrito;
        cotizados.push(a.segundos);
        return r.fulfill({ json: cotizar(a.segundos ?? 25) });
      });
      let pedido: any;
      await page.route(/\/api\/videos(\?|$)/, (r) => {
        if (r.request().method() !== "POST") return r.fallback();
        pedido = r.request().postDataJSON();
        return r.fulfill({ status: 503, json: { error: "Prueba terminada" } });
      });
      await page.goto("/v1");
      await expect(page.getByText("La duración de cada tarjeta es una sugerencia")).toBeVisible();
      await expect(page.getByText(/^Sugerido: \d+ a \d+ s$/).first()).toBeVisible();
      await captura(page, `v1-tematicas-${pantalla}`);
      await page.getByRole("checkbox", { name: "Mundo tejido" }).check();
      await page.getByRole("checkbox", { name: "Anuncio con coro" }).check();
      await seguir(page);
      await seguir(page);
      await negocio(page);
      await seguir(page);

      const grupo = page.getByRole("group", { name: "Duración de «Mundo tejido»" }), campo = grupo.getByLabel("¿Cuántos segundos?");
      const precio = page.getByRole("region", { name: "Precio estimado" });
      await expect(campo).toHaveCount(0);
      // Con el teclado: desde la última sugerida se pasa a la propia y de ahí al campo.
      await grupo.getByRole("radio", { name: "Larga" }).check();
      await page.keyboard.press("ArrowRight");
      await expect(grupo.getByRole("radio", { name: "Personalizada" })).toBeChecked();
      await page.keyboard.press("Tab");
      await expect(campo).toBeFocused();
      await campo.fill("180");
      await expect(grupo.getByRole("status")).toHaveText("Saldrán 35 escenas y la tarjeta final.");
      await expect(precio).toContainText("de US$ 18.00 a 19.00");
      await campo.fill("10");
      await expect(grupo.getByRole("status")).toHaveText("Saldrán 2 escenas y la tarjeta final.");
      await expect(precio).toContainText("de US$ 1.00 a 2.00");

      // Fuera del rango no se pregunta el precio ni se avanza.
      const van = cotizados.length;
      await campo.fill("181");
      await expect(precio).toContainText("Aún no se puede calcular.");
      await expect(grupo.getByText("Escribe un número de 10 a 180 segundos.")).toHaveCount(0);
      await seguir(page);
      await expect(campo).toBeFocused();
      await expect(campo).toHaveAccessibleDescription(/Escribe un número de 10 a 180 segundos\./);
      expect(cotizados.length).toBe(van);

      const cantado = page.getByRole("group", { name: "Duración de «Anuncio con coro»" });
      await cantado.getByRole("radio", { name: "Personalizada" }).check();
      await expect(cantado).toContainText("Cantado dura al menos 30 segundos");
      await cantado.getByLabel("¿Cuántos segundos?").fill("20");
      await cantado.getByLabel("¿Cuántos segundos?").blur();
      await expect(cantado).toContainText("Escribe un número de 30 a 180 segundos.");
      await cabe(page);
      await captura(page, `v1-duracion-${pantalla}`);
      await cantado.getByLabel("¿Cuántos segundos?").fill("60");
      await campo.fill("150");
      await expect(page.locator("main")).not.toContainText(/ACE|Seedance|Runware/);

      await page.reload();
      await expect(campo).toHaveValue("150");
      await seguir(page);
      await page.getByRole("button", { name: "Escribir el mío" }).click();
      await page.getByRole("textbox", { name: "Frase inicial" }).fill("Mira lo que hay dentro");
      await seguir(page);
      await expect(page.getByText("Unos 150 segundos, 29 escenas")).toBeVisible();
      await cabe(page);
      await page.getByRole("button", { name: /^Crear 2/ }).click();
      await expect(page.getByText("Prueba terminada")).toBeVisible();
      expect(pedido.carrito.map((i: any) => i.segundos)).toEqual([150, 60]);
    });

    test("«Paso a paso»: la misma opción, y se conserva al volver a los datos", async ({ page }) => {
      await page.route("**/api/costos/proyectos", (r) => r.fulfill({ json: cotizar(r.request().postDataJSON().duracion) }));
      await page.goto("/v2");
      await expect(page.getByText("La duración de cada formato es una sugerencia")).toBeVisible();
      await expect(page.getByText(/^Sugerido: \d+ a \d+ s$/).first()).toBeVisible();
      await page.goto("/v2/nuevo?formato=voz-en-off");
      const grupo = page.getByRole("group", { name: "Duración" }), campo = grupo.getByLabel("¿Cuántos segundos?");
      await grupo.getByRole("radio", { name: "Personalizada" }).check();
      await campo.fill("180");
      await expect(grupo.getByRole("status")).toHaveText("Saldrán 35 escenas y la tarjeta final.");
      await expect(page.getByRole("region", { name: "Precio estimado" })).toContainText("de US$ 18.00 a 19.00");
      await page.getByRole("textbox", { name: "Marca o producto" }).fill("LicuaMás");
      await page.getByRole("textbox", { name: "Qué vendes" }).fill("Licuadora portátil USB");
      await campo.fill("5");
      await page.locator("form button.primary").click();
      await expect(campo).toBeFocused();
      await expect(grupo).toContainText("Escribe un número de 10 a 180 segundos.");
      await cabe(page);
      await captura(page, `v2-duracion-${pantalla}`);
      await campo.fill("95");
      await page.locator("form button.primary").click();
      await expect(page).toHaveURL(/\/v2\/[\w-]{8,}/);
      const id = page.url().split("/v2/")[1]!.split(/[/?#]/)[0]!;
      const datos = async () => ((await (await page.request.get(`/api/proyectos/${id}`)).json()) as any).pasos[0].datos;
      expect((await datos()).duracion).toBe(95);
      // Al volver a los datos sigue ahí; cambiarla por una sugerida aguanta una recarga.
      await page.getByRole("button", { name: /^Datos/ }).click();
      await page.getByRole("button", { name: "Hacer cambios" }).click();
      await expect(campo).toHaveValue("95");
      await grupo.getByRole("radio", { name: "Corto" }).check();
      await expect(campo).toHaveCount(0);
      await page.reload();
      await page.getByRole("button", { name: /^Datos/ }).click();
      await expect(grupo.getByRole("radio", { name: "Corto" })).toBeChecked();
    });
  });
}

test("un borrador de antes, sin segundos propios, abre con la duración que tenía", async ({ page }) => {
  await page.goto("/v1");
  await page.getByRole("checkbox", { name: "Mundo tejido" }).check();
  await seguir(page);
  await seguir(page);
  await negocio(page);
  await seguir(page);
  const grupo = page.getByRole("group", { name: "Duración de «Mundo tejido»" });
  await grupo.getByRole("radio", { name: "Larga" }).check();
  await page.goto("/");
  await page.evaluate(() => { const c = "studio.v1.borrador", b = JSON.parse(localStorage.getItem(c)!); delete b.segundos; localStorage.setItem(c, JSON.stringify(b)); });
  await page.goto("/v1");
  await expect(grupo.getByRole("radio", { name: "Larga" })).toBeChecked();
  await expect(grupo.getByLabel("¿Cuántos segundos?")).toHaveCount(0);
});

test("un texto propio de más de 3 minutos se frena al escribirlo", async ({ page }) => {
  await page.goto("/v1");
  await page.getByRole("checkbox", { name: "Mundo tejido" }).check();
  await seguir(page);
  await page.getByRole("radio", { name: "Ya tengo mi texto" }).check();
  await page.getByRole("textbox", { name: "Tu guion" }).fill(Array(500).fill("hola").join(" "));
  await seguir(page);
  await expect(page.getByText(/^Tu texto dura unos \d+ segundos en «Mundo tejido» y un video llega a 180\. Acórtalo\.$/)).toBeVisible();
});
