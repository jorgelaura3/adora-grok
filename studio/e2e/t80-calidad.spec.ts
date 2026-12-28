import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Los precios se fingen en la red, con la forma de la respuesta real: aquí nunca hay claves.
const dir = process.env.CAPTURAS;
const captura = async (page: Page, nombre: string) => {
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${nombre}.png`), fullPage: true });
};
const cabe = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
const seguir = (page: Page) => page.getByRole("button", { name: "Siguiente" }).click();
const MOTIVO = "Los clips sin voz llegan hasta 1080p con lo que está elegido ahora.";
const SEGUNDO: Record<string, number> = { "480p": 0.01, "720p": 0.02, "1080p": 0.05 };

/** 1 USD fijo por video más sus segundos de clip. */
function cotizar(videos: number, segundos: number, pedida = "720p") {
  const usd = (c: string) => ({ minimo: videos * (1 + segundos * SEGUNDO[c]!), maximo: videos * (2 + segundos * SEGUNDO[c]!) });
  const calidad = pedida === "2k" ? "720p" : pedida;
  return {
    videos, calidad, costo: { motores: [{ motor: "runware", nombre: "Runware", pedidos: { minimo: 10, maximo: 20 }, usd: usd(calidad) }] },
    desglose: [
      { tipo: "video", modelo: "Seedance 1.0 Pro Fast", proveedor: "Runware", pedidos: { minimo: 5, maximo: 5 }, usd: usd(calidad) },
      { tipo: "text", modelo: "Gemini 3.5 Flash", proveedor: "Runware", pedidos: { minimo: 5, maximo: 15 }, usd: { minimo: 0.2, maximo: 0.8 } },
    ],
    calidades: [...["480p", "720p", "1080p"].map((id) => ({ id, usd: usd(id) })), { id: "2k", usd: null, motivo: MOTIVO }],
  };
}

for (const [pantalla, width, colorScheme] of [["escritorio", 1280, "light"], ["movil", 390, "dark"], ["chico", 320, "light"]] as const) {
  test.describe(pantalla, () => {
    test.use({ viewport: { width, height: 812 }, colorScheme });

    test("la calidad se elige junto a la duración y la voz, con el precio al lado, y viaja en el pedido", async ({ page }) => {
      await page.route("**/api/costos/videos", (r) => {
        const { carrito, calidad } = r.request().postDataJSON();
        return r.fulfill({ json: cotizar(carrito.reduce((n: number, i: any) => n + (i.angulos.length || i.cantidad), 0), carrito[0].clips * 5, calidad) });
      });
      let pedido: { calidad?: string } | undefined;
      await page.route(/\/api\/videos(\?|$)/, (r) => {
        if (r.request().method() !== "POST") return r.fallback();
        pedido = r.request().postDataJSON();
        return r.fulfill({ status: 503, json: { error: "Prueba terminada" } });
      });
      await page.goto("/v1");
      await page.getByRole("checkbox", { name: "Mundo tejido" }).check();
      await seguir(page);
      await seguir(page);
      for (const [campo, texto] of [["Marca o producto", "LicuaMás"], ["Qué vendes", "Licuadora portátil USB"], ["A quién le hablas", "Personas apuradas"], ["Qué problema tienen", "Salen sin desayunar"], ["Qué ofreces", "Envío gratis"]] as const)
        await page.getByRole("textbox", { name: campo }).fill(texto);
      await seguir(page);

      const grupo = page.getByRole("group", { name: "Calidad del video" }), precio = page.getByRole("region", { name: "Precio estimado" });
      await expect(grupo.getByRole("radio", { name: "720p" })).toBeChecked();
      await expect(precio).toContainText(/de US\$ 1\.\d\d a 2\.\d\d/);
      await expect(precio).toContainText("por 1 video");
      await expect(precio).toContainText("Cuenta un video por temática");
      await expect(grupo.getByRole("radio", { name: "2K" })).toBeDisabled();
      await expect(grupo.getByRole("radio", { name: "2K" })).toHaveAccessibleDescription(`No disponible: l${MOTIVO.slice(1)}`);
      await expect(grupo).toContainText(/Para probar ideas, 480p: US\$ 0\.\d\d menos\./);
      await expect(grupo).toContainText(/Para anuncios pagados, 1080p: US\$ 0\.\d\d más\./);

      // Con el teclado, y el precio cambia en el mismo paso.
      const antes = await precio.locator(".precio-total").textContent();
      await grupo.getByRole("radio", { name: "720p" }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(grupo.getByRole("radio", { name: "1080p" })).toBeChecked();
      await expect(precio.locator(".precio-total")).not.toHaveText(antes!);
      const media = await precio.locator(".precio-total").textContent();
      await page.getByRole("group", { name: "Duración de «Mundo tejido»" }).getByRole("radio", { name: "Larga" }).check();
      await expect(precio.locator(".precio-total")).toHaveText(/US\$/);
      await expect(precio.locator(".precio-total")).not.toHaveText(media!);
      await page.getByText("Precio por modelo").click();
      await expect(page.getByText("Seedance 1.0 Pro Fast")).toBeVisible();
      await cabe(page);
      await captura(page, `v1-calidad-${pantalla}`);

      await seguir(page);
      await page.getByRole("button", { name: "Escribir el mío" }).click();
      await page.getByRole("textbox", { name: "Frase inicial" }).fill("Mira lo que hay dentro");
      await seguir(page);
      const costo = page.getByRole("region", { name: "Costo estimado" });
      await expect(costo).toContainText("por 1 video en 1080p");
      const uno = await costo.getByRole("definition").textContent();
      await page.getByRole("button", { name: "Uno más" }).click();
      await expect(costo).toContainText("por 2 videos en 1080p");
      expect(await costo.getByRole("definition").textContent()).not.toBe(uno);
      await cabe(page);
      await captura(page, `v1-resumen-${pantalla}`);
      await page.reload();
      await expect(grupo.getByRole("radio", { name: "1080p" })).toBeChecked();
      await page.getByRole("button", { name: /^Crear 2/ }).click();
      await expect(page.getByText("Prueba terminada")).toBeVisible();
      expect(pedido!.calidad).toBe("1080p");
    });

    test("«Paso a paso»: la calidad y el precio de un video antes de crear el proyecto", async ({ page }) => {
      let preguntas = 0;
      await page.route("**/api/costos/proyectos", (r) => {
        const { duracion, calidad } = r.request().postDataJSON();
        preguntas++;
        return r.fulfill({ json: cotizar(1, duracion, calidad) });
      });
      await page.goto("/v2/nuevo?formato=producto-solo");
      const grupo = page.getByRole("group", { name: "Calidad del video" }), precio = page.getByRole("region", { name: "Precio estimado" });
      await expect(precio).toContainText(/de US\$ 1\.\d\d a 2\.\d\d/);
      const inicial = await precio.locator(".precio-total").textContent(), van = preguntas;
      await page.getByRole("textbox", { name: "Marca o producto" }).fill("LicuaMás");
      await grupo.getByRole("radio", { name: "1080p" }).check();
      await expect(precio.locator(".precio-total")).not.toHaveText(inicial!);
      // Escribir la marca no cambia el precio: no se vuelve a preguntar.
      expect(preguntas).toBe(van + 1);
      await expect(precio).toContainText("por cada video");
      await cabe(page);
      await captura(page, `v2-calidad-${pantalla}`);
      await page.goto("/v2/nuevo?formato=explicado");
      await expect(precio).toBeVisible();
      await expect(grupo).toHaveCount(0);
    });
  });
}

test("si la calidad elegida deja de estar disponible, lo dice y se puede cambiar", async ({ page }) => {
  await page.route("**/api/costos/proyectos", (r) => r.fulfill({ json: cotizar(1, 25, r.request().postDataJSON().calidad) }));
  await page.addInitScript(() => localStorage.setItem("studio.v2.nuevo", JSON.stringify({ formato: "producto-solo", ficha: { calidad: "2k" } })));
  await page.goto("/v2/nuevo?formato=producto-solo");
  const grupo = page.getByRole("group", { name: "Calidad del video" });
  await expect(grupo.getByRole("alert")).toContainText(MOTIVO);
  await expect(page.getByRole("region", { name: "Precio estimado" })).toContainText("esa calidad no está disponible");
  await grupo.getByRole("radio", { name: "1080p" }).check();
  await expect(grupo.getByRole("alert")).toHaveCount(0);
});

test("con el motor simulado de verdad no se inventa un precio", async ({ page }) => {
  await page.goto("/v2/nuevo?formato=producto-solo");
  await expect(page.getByRole("region", { name: "Precio estimado" })).toContainText("No se cobra por pedido.");
  await expect(page.getByText("Para anuncios pagados")).toHaveCount(0);
});
