import { expect, test } from "@playwright/test";

// Sin respuestas simuladas en el navegador: del asistente al video terminado, con el motor simulado del servidor.
test("un video creado en el asistente se produce y se puede descargar", async ({ page }) => {
  const seguir = () => page.getByRole("button", { name: "Siguiente" }).click();
  const campo = (nombre: string) => page.getByRole("textbox", { name: nombre });
  await page.goto("/v1");
  await page.getByRole("checkbox", { name: "Mundo tejido" }).check();
  await seguir();
  await seguir();
  await campo("Marca o producto").fill("LicuaMás");
  await campo("Qué vendes").fill("Licuadora portátil USB");
  await campo("A quién le hablas").fill("Personas apuradas");
  await campo("Qué problema tienen").fill("Salen sin desayunar");
  await campo("Qué ofreces").fill("Envío gratis");
  await seguir();
  await page.getByRole("radio", { name: "Corta" }).check();
  await seguir();
  await page.getByRole("checkbox", { name: "Por dentro" }).check();
  await seguir();
  await page.getByRole("checkbox", { name: /borrador animado/ }).uncheck();
  await page.getByRole("button", { name: /^Crear/ }).click();
  await expect(page).toHaveURL(/\/v1\/lote\/.+/);
  await expect(page.getByRole("link", { name: "Descargar" })).toBeVisible({ timeout: 50_000 });
  const src = await page.locator("video").first().getAttribute("src");
  const r = await page.request.get(src!);
  expect(r.headers()["content-type"]).toBe("video/mp4");
  expect((await r.body()).length).toBeGreaterThan(50_000);
});
