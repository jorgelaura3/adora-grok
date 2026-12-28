import { expect, test, type Page } from "@playwright/test";

// La llamada a la acción a medida, contra el servidor real con el motor simulado.
test.setTimeout(150_000);
const LARGO = { timeout: 90_000 };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC", "base64");
const IMAGEN = { name: "cierre.png", mimeType: "image/png", buffer: PNG };
const campo = (page: Page, name: string) => page.getByRole("textbox", { name });
const boton = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const grupo = (page: Page) => page.getByText("Llamada a la acción a tu medida (opcional)");
const subir = (page: Page) => page.getByLabel("Agregar: Tu imagen");
const resumen = (page: Page) => page.locator("dl div").filter({ hasText: /^Cierre/ });
async function cabe(page: Page) {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `a ${width} px`).toBeLessThanOrEqual(0);
  }
}

test("Crear video: se pide con palabras, sale en el video y después se cambia por una imagen", async ({ page }) => {
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await page.goto("/v1");
  await page.getByRole("checkbox", { name: "Mundo tejido" }).check();
  await boton(page, "Siguiente").click();
  await boton(page, "Siguiente").click();
  for (const [nombre, valor] of [["Marca o producto", "LicuaMás"], ["Qué vendes", "Licuadora portátil USB"], ["A quién le hablas", "Personas apuradas"], ["Qué problema tienen", "Salen sin desayunar"], ["Qué ofreces", "Envío gratis"]] as const)
    await campo(page, nombre).fill(valor);

  // Plegado: quien no lo necesita no lo ve. Con teclado se abre.
  await expect(campo(page, "Texto del botón")).toBeHidden();
  await grupo(page).focus();
  await page.keyboard.press("Enter");
  await expect(campo(page, "Texto del botón")).toHaveAttribute("placeholder", /.+/);
  await campo(page, "Texto del botón").fill("Aparta la tuya");
  await campo(page, "Cómo la quieres").fill("Fondo rojo y arriba «Solo este sábado»");
  await subir(page).setInputFiles(IMAGEN);
  await expect(page.getByRole("radio", { name: /Copiar su diseño/ })).toBeChecked();
  await page.getByRole("radio", { name: /Usarla tal cual/ }).check();
  await expect(campo(page, "Cómo la quieres")).toHaveCount(0);
  await cabe(page);
  await page.getByRole("radio", { name: /Copiar su diseño/ }).check();
  await expect(campo(page, "Cómo la quieres")).toHaveValue(/Fondo rojo/);
  // Lo escrito sobrevive a recargar.
  await page.reload();
  await expect(campo(page, "Texto del botón")).toHaveValue("Aparta la tuya");
  await boton(page, "Siguiente").click();
  await boton(page, "Siguiente").click();
  await page.getByRole("checkbox").first().check();
  await boton(page, "Siguiente").click();
  await expect(resumen(page)).toContainText("Botón «Aparta la tuya». con el diseño de tu imagen. Fondo rojo");

  await page.getByRole("checkbox", { name: /borrador animado/ }).uncheck();
  const creado = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/videos");
  await page.getByRole("button", { name: /^Crear/ }).click();
  const dialogo = page.getByRole("dialog");
  if (await dialogo.isVisible()) await dialogo.getByRole("button", { name: /^Crear/ }).click();
  const respuesta = await creado, { videos: [{ id }] } = await respuesta.json();
  expect(respuesta.request().postDataJSON().brief.cierre).toMatchObject({ boton: "Aparta la tuya", usoImagen: "referencia", imagen: expect.any(String) });
  await expect.poll(async () => (await (await page.request.get(`/api/videos/${id}`)).json()).estado, LARGO).toBe("completado");

  await page.goto(`/videos/${id}`);
  const tarjeta = page.getByRole("listitem", { name: "Llamada a la acción" });
  await expect(tarjeta).toContainText("Aparta la tuya");
  const primero = await page.locator("video.vid-final").getAttribute("src");
  await boton(page, "Cambiar la llamada a la acción").click();
  const guardar = boton(page, "Guardar y rehacer");
  await expect(guardar).toBeDisabled();
  await page.getByRole("radio", { name: /Usarla tal cual/ }).check();
  await expect(tarjeta).toContainText("Tus escenas no se vuelven a hacer.");
  await cabe(page);
  await guardar.click();
  const estado = page.getByRole("region", { name: "Estado del video" });
  await expect(estado).toBeFocused();
  await expect(estado).toHaveCount(0, LARGO);
  await expect(page.locator("video.vid-final")).not.toHaveAttribute("src", primero!);
  await expect(tarjeta).toContainText("Tu imagen, tal cual");
  expect(errores).toEqual([]);
});

test("Paso a paso: se guarda con los datos y se puede corregir", async ({ page }) => {
  await page.goto("/v2");
  await page.getByRole("link", { name: "Persona a cámara", exact: true }).click();
  await campo(page, "Marca o producto").fill("LicuaMás");
  await campo(page, "Qué vendes").fill("Licuadora portátil USB");
  await grupo(page).click();
  await campo(page, "Texto del botón").fill("Aparta la tuya");
  await campo(page, "Cómo la quieres").fill("Fondo rojo");
  await subir(page).setInputFiles(IMAGEN);
  await expect(page.getByRole("radio", { name: /Copiar su diseño/ })).toBeChecked();
  await cabe(page);
  await boton(page, "Crear la estrategia").click();
  await expect(page.getByRole("heading", { level: 2, name: "Por qué te comprarían" })).toBeVisible(LARGO);
  const id = page.url().match(/proyectos?\/([\w-]+)|v2\/([\w-]+)/)!.slice(1).find(Boolean)!;
  const datos = (await (await page.request.get(`/api/proyectos/${id}`)).json()).pasos.find((p: { id: string }) => p.id === "datos").datos;
  expect(datos.brief.cierre).toMatchObject({ boton: "Aparta la tuya", instrucciones: "Fondo rojo", usoImagen: "referencia", imagen: expect.any(String) });
  await page.getByRole("button", { name: /^Datos/ }).click();
  await expect(resumen(page)).toContainText("Aparta la tuya");
});
