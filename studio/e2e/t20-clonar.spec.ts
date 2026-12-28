import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const dir = mkdtempSync(join(tmpdir(), "t20-e2e-"));
const anuncio = join(dir, "anuncio.mp4");
const corto = join(dir, "corto.mp4");
const capturas = process.env.CAPTURAS;
test.beforeAll(() => {
  const ff = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
  const tonos = ["blue", "yellow", "green", "white", "red"].flatMap((c) => ["-f", "lavfi", "-i", `color=${c}:s=270x480:d=3:r=15`]);
  ff(...tonos, "-f", "lavfi", "-i", "sine=300:d=15", "-filter_complex", "[0][1][2][3][4]concat=n=5:v=1[v]", "-map", "[v]", "-map", "5:a", "-pix_fmt", "yuv420p", anuncio);
  ff("-f", "lavfi", "-i", "color=red:s=90x160:d=1", "-pix_fmt", "yuv420p", corto);
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("de un anuncio subido al video terminado con su estructura", async ({ page }) => {
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  const captura = async (nombre: string) => {
    if (!capturas) return;
    for (const ancho of [1280, 390]) {
      await page.setViewportSize({ width: ancho, height: 850 });
      await page.screenshot({ path: join(capturas, `${nombre}-${ancho}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 1280, height: 720 });
  };
  const seguir = () => page.getByRole("button", { name: "Siguiente" }).click();
  const campo = (nombre: string) => page.getByRole("textbox", { name: nombre });

  await page.goto("/v1");
  await captura("0-tematicas");
  await page.getByRole("link", { name: "Subir un anuncio" }).click();
  const archivo = page.getByLabel("Elegir video");
  await archivo.setInputFiles({ name: "notas.txt", mimeType: "text/plain", buffer: Buffer.from("hola") });
  await expect(page.getByRole("alert")).toContainText("«notas.txt» no se puede usar. Sube un video MP4, MOV o WebM.");
  await archivo.setInputFiles(corto);
  await expect(page.getByRole("alert")).toContainText("muy corto");
  await expect(page.getByRole("button", { name: "Intentar otra vez" })).toHaveCount(0);
  await captura("1-rechazo");

  // El avance de la subida se ve y se puede cancelar.
  await page.route("**/api/files", async (r) => { await new Promise((ok) => setTimeout(ok, 700)); await r.continue().catch(() => {}); }, { times: 1 });
  await archivo.setInputFiles(anuncio);
  await expect(page.getByRole("progressbar", { name: "Subida del video" })).toBeVisible();
  await captura("2-subiendo");
  await expect(page.getByRole("button", { name: "Usar esta estructura" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("tiene 4 cortes")).toBeVisible();
  await captura("3-analisis");

  await page.reload();
  await page.getByRole("button", { name: "Editar escena 2" }).click();
  await campo("Qué pasa").fill("Alguien corre al trabajo con hambre");
  await captura("4-editar");
  await campo("Tono").fill("Divertido y directo");
  await page.setViewportSize({ width: 375, height: 700 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "Usar esta estructura" }).click();

  await expect(page.getByRole("heading", { level: 2, name: "Define el guion" })).toBeVisible();
  await page.getByRole("button", { name: "Atrás" }).click();
  await expect(page.getByRole("checkbox", { name: "Inspirado en un anuncio" })).toBeChecked();
  await captura("5-tematica-elegida");
  await seguir();
  await seguir();
  await campo("Marca o producto").fill("LicuaMás");
  await campo("Qué vendes").fill("Licuadora portátil USB");
  await campo("A quién le hablas").fill("Personas apuradas");
  await campo("Qué problema tienen").fill("Salen sin desayunar");
  await campo("Qué ofreces").fill("Envío gratis");
  await seguir();
  await expect(page.getByText("sigue al anuncio que subiste")).toBeVisible();
  await captura("6-duracion");
  await seguir();
  await page.getByRole("checkbox", { name: "Por dentro" }).check();
  await seguir();
  await captura("7-resumen");
  const pedido = page.waitForRequest((r) => r.url().endsWith("/api/videos") && r.method() === "POST");
  await page.getByRole("checkbox", { name: /borrador animado/ }).uncheck();
  await page.getByRole("button", { name: /^Crear 1/ }).click();
  const [item] = (await pedido).postDataJSON().carrito;
  expect(item).toMatchObject({ tematica: "clonar", referencia: expect.stringMatching(/\.json$/) });
  const analisis = await (await page.request.get(`/api/files/${item.referencia}`)).text();
  expect(analisis).toContain("Alguien corre al trabajo con hambre");
  expect(analisis).not.toMatch(/trapex/i);
  await expect(page.getByRole("link", { name: "Descargar" })).toBeVisible({ timeout: 45_000 });
  await captura("8-listo");
  expect(errores).toEqual([]);
});
