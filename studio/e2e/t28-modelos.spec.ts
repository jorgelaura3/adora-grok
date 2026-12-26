import { expect, test } from "@playwright/test";

// La tabla es una sola para todo el servidor: a la vez se pisarían.
test.describe.configure({ mode: "serial" });

for (const [pantalla, width] of [["escritorio", 1280], ["movil", 375]] as const) {
  test(`${pantalla}: se elige modelo y proveedor, y queda guardado`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/modelos");
    const proveedor = page.getByRole("combobox", { name: "Proveedor de Nano Banana 2" }), clips = page.getByRole("combobox", { name: "Clips sin voz" });
    await expect(proveedor).toHaveValue("runware");
    await expect(page.getByText(/Runware no está listo: falta configurar RUNWARE_API_KEY/)).toBeVisible();
    await proveedor.selectOption("replicate");
    await expect(page.getByText("Nano Banana 2: ahora con Replicate.")).toBeVisible();
    await clips.selectOption("h3-lite");
    await expect(page.getByText("Clips sin voz: ahora con MiniMax H3 Lite.")).toBeVisible();
    await page.reload();
    await expect(proveedor).toHaveValue("replicate");
    await expect(clips).toHaveValue("h3-lite");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/modelos-${pantalla}.png`, fullPage: true });
    // Se deja como estaba para la siguiente pantalla.
    await proveedor.selectOption("runware");
    await expect(page.getByText("Nano Banana 2: ahora con Runware.")).toBeVisible();
    await clips.selectOption("seedance-1-pro-fast");
    await expect(page.getByText("Clips sin voz: ahora con Seedance 1 Pro Fast.")).toBeVisible();
  });
}
