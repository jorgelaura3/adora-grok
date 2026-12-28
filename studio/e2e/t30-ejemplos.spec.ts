import { expect, test } from "@playwright/test";

const IMAGEN = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

for (const [pantalla, width] of [["escritorio", 1280], ["movil", 375]] as const) {
  test(`${pantalla}: se ven los ejemplos guardados, por grupos`, async ({ page, request }) => {
    for (const k of ["ejemplo-crochet.mp4", "ejemplo-nano-banana-2.jpg", "ejemplo-voz-grokbot.mp3"])
      expect((await request.put(`/api/files/${k}`, { data: IMAGEN })).ok()).toBe(true);
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/");
    await page.getByRole("link", { name: "Ejemplos" }).click();
    const videos = page.getByRole("region", { name: "Videos completos" });
    await expect(videos.getByRole("listitem")).toHaveCount(1);
    await expect(videos.getByText("Tardó 3 min · Costó 0,96 USD")).toBeVisible();
    await expect(videos.getByText("Seedance 1 Pro Fast")).toBeVisible();
    await expect(videos.getByLabel("Mundo tejido, con Runware", { exact: true })).toHaveAttribute("src", "/api/files/ejemplo-crochet.mp4");
    await expect(page.getByRole("img", { name: "Imagen de Nano Banana 2, con Runware" })).toBeVisible();
    await expect(page.getByLabel("Piper, voz mexicana, con Grok Bot")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Clips por modelo" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });
}
