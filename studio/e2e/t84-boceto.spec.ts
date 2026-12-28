import { expect, test, type Page } from "@playwright/test";

// El borrador animado, contra el servidor real con el motor simulado.
test.setTimeout(150_000);
const LARGO = { timeout: 90_000 };
const campo = (page: Page, name: string) => page.getByRole("textbox", { name });
const boton = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const estado = (page: Page) => page.getByRole("region", { name: "Estado del video" });
const aprobacion = (page: Page) => page.getByRole("region", { name: "Esperando tu aprobación" });
const ver = async (page: Page, id: string) => (await page.request.get(`/api/videos/${id}`)).json();
const clips = async (page: Page, id: string) =>
  (await (await page.request.get(`/api/usos/${id}`)).json()).motores.reduce((n: number, m: { pedidos: { video?: number } }) => n + (m.pedidos.video ?? 0), 0);
async function cabe(page: Page, nombre: string) {
  for (const colorScheme of ["light", "dark"] as const) for (const width of [320, 390, 1280]) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `a ${width} px`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath(`${nombre}-${colorScheme}-${width}.png`), fullPage: true });
  }
}
async function pedir(page: Page, tematica: string) {
  const r = await page.request.post("/api/videos", { data: {
    brief: { marca: "LicuaMás", queVende: "Licuadora portátil USB", publico: "Personas apuradas", dolor: "Salen sin desayunar", oferta: "Envío gratis" }, carrito: [{ tematica, clips: 3 }], boceto: true,
  } });
  const id = (await r.json()).videos[0].id as string;
  await expect.poll(async () => (await ver(page, id)).estado, LARGO).toBe("por_aprobar");
  return id;
}

test("se crea con la opción marcada, se corrige en el borrador y los clips salen al aprobar", async ({ page }) => {
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await page.goto("/v1");
  await page.getByRole("checkbox", { name: "Mundo tejido" }).check();
  await boton(page, "Siguiente").click();
  await boton(page, "Siguiente").click();
  for (const [nombre, valor] of [["Marca o producto", "LicuaMás"], ["Qué vendes", "Licuadora portátil USB"], ["A quién le hablas", "Personas apuradas"], ["Qué problema tienen", "Salen sin desayunar"], ["Qué ofreces", "Envío gratis"]] as const)
    await campo(page, nombre).fill(valor);
  await boton(page, "Siguiente").click();
  await page.getByRole("radio", { name: "Corta" }).check();
  await boton(page, "Siguiente").click();
  await page.getByRole("checkbox", { name: "Por dentro" }).check();
  await boton(page, "Siguiente").click();
  const opcion = page.getByRole("checkbox", { name: "Ver un borrador animado antes de crear los clips" });
  await expect(opcion).toBeChecked();
  await expect(opcion).toHaveAccessibleDescription(/se pagan solo si lo apruebas/);
  // Con el teclado, y lo elegido sobrevive a recargar.
  await opcion.focus();
  await page.keyboard.press("Space");
  await page.reload();
  await expect(opcion).not.toBeChecked();
  await opcion.check();
  await cabe(page, "resumen");
  const creado = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/videos");
  await boton(page, "Crear 1 video").click();
  const respuesta = await creado, { videos: [{ id }] } = await respuesta.json();
  expect(respuesta.request().postDataJSON().boceto).toBe(true);

  await expect(page.getByText("0 de 1 listo, 1 por aprobar.")).toBeVisible(LARGO);
  await cabe(page, "lote");
  await page.getByRole("link", { name: /^Ver y aprobar el borrador/ }).click();
  const video = page.getByLabel("Borrador animado de LicuaMás");
  await expect(aprobacion(page)).toBeVisible();
  await expect(video).toHaveJSProperty("error", null);
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.duration)).toBeGreaterThan(5);
  await expect(page.getByText("El movimiento real de cada clip se conoce solo al crearlo.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Otro clip/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Descargar video" })).toHaveCount(0);

  const primero = await video.getAttribute("src");
  await boton(page, "Editar la escena 1").click();
  await campo(page, "Qué se dice").fill("Mira lo que hay dentro de LicuaMás.");
  const escena = page.getByRole("listitem", { name: /^Escena 1\b/ });
  await expect(escena).toContainText("Se vuelve a hacer la voz de esta escena.");
  await expect(escena).not.toContainText("clip se aprovecha");
  await boton(page, "Guardar y rehacer").click();
  await expect(estado(page)).toBeFocused();
  await expect(aprobacion(page)).toBeVisible(LARGO);
  await expect(video).not.toHaveAttribute("src", primero!);
  await boton(page, "Otra imagen para la escena 2").click();
  await expect(page.getByRole("dialog")).toContainText("Con ella se vuelve a montar el borrador animado.");
  await page.getByRole("dialog").getByRole("button", { name: "Crear imagen" }).click();
  await expect(estado(page)).toBeVisible();
  await expect(aprobacion(page)).toBeVisible(LARGO);
  expect(await clips(page, id)).toBe(0);

  await page.goto("/videos?estado=por_aprobar");
  await expect(page.locator(".vid-tarjeta").filter({ has: page.locator(`a[href="/videos/${id}"]`) })).toContainText("Esperando tu aprobación");
  await page.goto(`/videos/${id}`);
  const listas = (await ver(page, id)).escenas.map((e: { imagenKey: string }) => e.imagenKey);
  await boton(page, "Aprobar y crear los clips").click();
  await expect(estado(page)).toBeFocused();
  await expect(page.getByRole("link", { name: "Descargar video" })).toBeVisible(LARGO);
  await expect(video).toHaveCount(0);
  expect((await ver(page, id)).escenas.map((e: { imagenKey: string }) => e.imagenKey)).toEqual(listas);
  expect(await clips(page, id)).toBeGreaterThan(0);
  expect(errores).toEqual([]);
});

test("dice cuánto falta y cuánto se gastó, explica quién no se oye, y cancelar no crea clips", async ({ page }) => {
  // El simulado no cobra: los precios se ponen aquí, con la forma de la respuesta real.
  await page.route("**/api/videos/*/aprobar?estimar=1", async (ruta) => {
    const r = await (await ruta.fetch()).json(), usd = (n: number) => ({ minimo: n, maximo: n + 0.2 });
    r.calidades = [{ id: "480p", usd: usd(0.4) }, { id: "720p", usd: usd(0.84) }, { id: "1080p", usd: usd(1.9) }, { id: "2k", usd: null, motivo: "Los clips sin voz llegan hasta 1080p con lo que está elegido ahora." }];
    await ruta.fulfill({ json: r });
  });
  await page.route("**/api/usos/*", (ruta) => ruta.fulfill({ json: { motores: [{ motor: "runware", nombre: "Runware", pedidos: { text: 4, image: 3, voice: 1 }, usd: 0.31 }] } }));
  const id = await pedir(page, "entrevista-callejera");
  await page.goto(`/videos/${id}`);
  const falta = page.getByRole("region", { name: "Falta gastar" });
  await expect(falta).toContainText("de US$ 0.84 a 1.04");
  await expect(page.getByRole("region", { name: "Motor y gasto" })).toContainText("US$ 0.31");
  await expect(page.getByText(/alguien habla a cámara\. Su voz se crea junto con el clip/)).toBeVisible();
  await page.getByRole("radio", { name: "1080p" }).check();
  await expect(falta).toContainText("de US$ 1.90 a 2.10");
  await cabe(page, "aprobar");
  await page.unroute("**/api/usos/*");
  await boton(page, "Cancelar el video").click();
  await expect(page.getByText("Cancelaste este video.")).toBeVisible();
  await expect(aprobacion(page)).toHaveCount(0);
  await boton(page, "Continuar").click();
  await expect(page.getByRole("dialog")).toContainText("vuelve a esperar tu aprobación");
  await page.getByRole("dialog").getByRole("button", { name: "Continuar" }).click();
  await expect(aprobacion(page)).toBeFocused();
  expect(await clips(page, id)).toBe(0);
  await page.request.delete(`/api/videos/${id}`);
});
