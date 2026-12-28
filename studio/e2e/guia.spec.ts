import { expect, test, type Page } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });
const guia = (page: Page) => page.locator("dialog.guia");
const boton = (page: Page, name: string) => guia(page).getByRole("button", { name, exact: true });

/** Lo iluminado y la tarjeta se ven enteros y ninguno tapa al otro, si caben. */
async function sinTapar(page: Page) {
  await page.waitForTimeout(350);
  const [luz, tarjeta] = await Promise.all([page.locator(".guia-luz").boundingBox(), page.locator(".guia-tarjeta").boundingBox()]);
  const { width, height } = page.viewportSize()!;
  expect(tarjeta!.x).toBeGreaterThanOrEqual(0); expect(tarjeta!.y).toBeGreaterThanOrEqual(0);
  expect(tarjeta!.x + tarjeta!.width).toBeLessThanOrEqual(width); expect(tarjeta!.y + tarjeta!.height).toBeLessThanOrEqual(height);
  expect(luz!.width * luz!.height).toBeGreaterThan(0);
  if (luz!.height < height * 0.4) {
    const separadas = luz!.x + luz!.width <= tarjeta!.x || tarjeta!.x + tarjeta!.width <= luz!.x || luz!.y + luz!.height <= tarjeta!.y || tarjeta!.y + tarjeta!.height <= luz!.y;
    expect(separadas).toBe(true);
  }
}

for (const [pantalla, width, height] of [["escritorio", 1280, 760], ["movil", 360, 640]] as const) {
  test(`${pantalla}: la guía sale sola una vez, lleva al primer video y se puede repetir`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await expect(guia(page).getByRole("heading")).toHaveText("Te damos la bienvenida a Adora AI");
    for (const titulo of ["Tres formas de empezar", "Mira ejemplos antes de gastar", "Aquí llegan tus videos", "Los modelos son opcionales"]) {
      await sinTapar(page);
      await boton(page, "Siguiente").click();
      await expect(guia(page).getByRole("heading")).toHaveText(titulo);
    }
    await boton(page, "Atrás").click();
    await expect(guia(page).getByRole("heading")).toHaveText("Aquí llegan tus videos");
    await boton(page, "Siguiente").click();
    await boton(page, "Crear mi primer video").click();
    await expect(page).toHaveURL(/\/v1$/);

    await expect(guia(page).getByRole("heading")).toHaveText("Son seis pasos cortos");
    for (let i = 0; i < 3; i++) { await sinTapar(page); await boton(page, "Siguiente").click(); }
    await sinTapar(page);
    await boton(page, "Entendido").click();
    await expect(guia(page)).toHaveCount(0);
    // Nada quedó marcado por la guía y el asistente funciona.
    await page.getByRole("checkbox", { name: "Mundo tejido" }).check();

    await page.reload();
    await expect(page.getByRole("checkbox", { name: "Mundo tejido" })).toBeVisible();
    await page.waitForTimeout(600);
    await expect(guia(page)).toHaveCount(0);
    if (pantalla === "movil") await page.getByRole("button", { name: "Menú" }).click();
    await page.getByRole("button", { name: "Ver la guía" }).click();
    await expect(guia(page).getByRole("heading")).toHaveText("Son seis pasos cortos");
  });
}

test("con el teclado se avanza y Escape la quita en todas las pantallas", async ({ page }) => {
  await page.goto("/");
  await expect(guia(page).getByRole("heading")).toBeFocused();
  // El foco no sale de la guía.
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest("dialog.guia"))).toBe(true);
  }
  await boton(page, "Siguiente").focus();
  await page.keyboard.press("Enter");
  await expect(guia(page).getByRole("heading")).toHaveText("Tres formas de empezar");
  await page.keyboard.press("Escape");
  await expect(guia(page)).toHaveCount(0);
  await page.goto("/v2");
  await expect(page.getByRole("link", { name: "Persona a cámara", exact: true })).toBeVisible();
  await page.waitForTimeout(600);
  await expect(guia(page)).toHaveCount(0);
});

test("desde una pantalla sin guía, el botón lleva al inicio y la abre", async ({ page }) => {
  await page.goto("/modelos");
  await page.getByRole("button", { name: "Ver la guía" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(guia(page).getByRole("heading")).toHaveText("Te damos la bienvenida a Adora AI");
});

test("en paso a paso y en el detalle de un video también sale sola, completa", async ({ page, request }) => {
  const recorrer = async (...titulos: string[]) => {
    for (const [i, titulo] of titulos.entries()) {
      await expect(guia(page).getByRole("heading")).toHaveText(titulo);
      await sinTapar(page);
      await boton(page, i < titulos.length - 1 ? "Siguiente" : "Entendido").click();
    }
    await expect(guia(page)).toHaveCount(0);
  };
  await page.goto("/v2");
  await recorrer("Elige quién cuenta tu anuncio", "Tú apruebas cada parte");

  // Con el motor simulado de estas pruebas.
  const r = await request.post("/api/videos", { data: {
    brief: { marca: "GuíaMás", queVende: "Licuadora portátil", publico: "Oficinistas", dolor: "Sin desayuno", oferta: "Envío gratis" },
    carrito: [{ tematica: "mecanismo-3d", clips: 3 }],
  } });
  const { videos: [v] } = await r.json() as { videos: { id: string }[] };
  await expect.poll(async () => (await (await request.get(`/api/videos/${v!.id}`)).json()).estado, { timeout: 40_000 }).toBe("completado");
  await page.goto(`/videos/${v!.id}`);
  await recorrer("Descarga tu video", "El texto también está listo", "Cambia solo lo que no te guste");
});
