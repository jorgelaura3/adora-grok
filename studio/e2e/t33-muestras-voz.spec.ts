import { expect, test, type Page } from "@playwright/test";
import { VACIO } from "../src/web/v1/borrador.ts";

const boton = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** Directo al paso de la voz, con lo demás ya escrito. */
async function abrir(page: Page, cambio: object = {}) {
  await page.addInitScript((b) => localStorage.setItem("studio.v1.borrador", b), JSON.stringify({
    ...VACIO, tematicas: ["entrevista-callejera", "musical"], marca: "LicuaMás", queVende: "Licuadora", publico: "Apurados", dolor: "Sin desayuno", oferta: "Envío gratis", ...cambio,
  }));
  await page.goto("/v1?paso=voz");
  await expect(page.getByRole("heading", { level: 2, name: "Duración y voz" })).toBeVisible();
}

test("se escucha con el teclado, una a la vez, y se puede detener", async ({ page }) => {
  await abrir(page);
  await expect(page.getByText("la crea el video y puede sonar distinta")).toBeVisible();
  await expect(page.getByText("el tono solo orienta a quien canta")).toBeVisible();
  const estado = page.locator(".voz-estado [role=status]"), audio = page.locator("audio");
  await boton(page, "Escuchar la voz Cálida").focus();
  await page.keyboard.press("Enter");
  await expect(estado).toHaveText("Suena la voz Cálida.", { timeout: 20_000 });
  // El botón conserva el foco y ahora detiene. Escuchar no cambia lo elegido.
  await expect(boton(page, "Detener la voz Cálida")).toBeFocused();
  await expect(page.getByRole("radio", { name: "Cercana" })).toBeChecked();

  await boton(page, "Escuchar la voz Alegre").click();
  await expect(estado).toHaveText("Suena la voz Alegre.", { timeout: 20_000 });
  await expect(boton(page, "Escuchar la voz Cálida")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(estado).toBeEmpty();
  expect(await audio.evaluate((a: HTMLAudioElement) => a.paused)).toBe(true);

  await boton(page, "Escuchar la voz Alegre").click();
  await expect(estado).toHaveText("Suena la voz Alegre.");
  await audio.evaluate((a: HTMLAudioElement) => { a.currentTime = a.duration - 0.05; });
  await expect(boton(page, "Escuchar la voz Alegre")).toBeVisible();
});

test("si falla lo dice y se puede seguir", async ({ page }) => {
  await page.route("**/api/voces/*/muestra?*", (r) => r.fulfill({ status: 502, json: { error: "x" } }));
  await abrir(page);
  await boton(page, "Escuchar la voz Alegre").click();
  await expect(page.getByRole("alert")).toContainText("No se pudo escuchar la voz Alegre");
  await expect(boton(page, "Escuchar la voz Alegre")).toBeEnabled();
  await page.getByRole("radio", { name: "Alegre" }).check();
  await page.getByRole("button", { name: "Siguiente" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Elige los ángulos" })).toBeVisible();
});

test("con Grok Bot los botones se apagan y dicen por qué", async ({ page }) => {
  await abrir(page, { motor: "grokbot" });
  await expect(boton(page, "Escuchar la voz Alegre")).toBeDisabled();
  await expect(boton(page, "Escuchar la voz Alegre")).toHaveAccessibleDescription(/automática: no tiene muestra/);
});

for (const ancho of [320, 390, 1280]) test(`sin desborde a ${ancho} px`, async ({ page }) => {
  await page.setViewportSize({ width: ancho, height: 900 });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await abrir(page);
    await expect(boton(page, "Escuchar la voz Alegre")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/voz-${ancho}-${colorScheme}.png`, fullPage: true });
  }
});
