import { expect, test, type Page } from "@playwright/test";

// Todo contra el servidor real con el motor simulado. La base se conserva entre corridas: cada prueba usa su propia marca.
const unica = (nombre: string) => `${nombre} ${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

async function pedir(page: Page, marca: string, item: object = {}, extra: object = {}) {
  const r = await page.request.post("/api/videos", { data: {
    brief: { marca, queVende: "Licuadora portátil USB", publico: "Personas apuradas", dolor: "Salen sin desayunar", oferta: "Envío gratis", ...extra },
    carrito: [{ tematica: "crochet", clips: 3, ...item }],
  } });
  expect(r.status()).toBe(201);
  return (await r.json()).videos.map((v: { id: string }) => v.id) as string[];
}
const listo = async (page: Page, id: string) =>
  expect.poll(async () => (await (await page.request.get(`/api/videos/${id}`)).json()).estado, { timeout: 40_000 }).toBe("completado");
const escena = (page: Page, n: number) => page.getByRole("listitem", { name: new RegExp(`^Escena ${n}\\b`) });
const player = (page: Page, marca: string) => page.getByLabel(`Video de ${marca}`);
const cabe = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

test("ver el avance, descargar, copiar, rehacer una escena, editar un texto y borrar", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  const marca = unica("LicuaMás");
  const [id] = await pedir(page, marca, { angulos: [{ nombre: "Por dentro", gancho: "Mira adentro" }] });

  // La lista se actualiza sola.
  await page.goto("/videos");
  const tarjeta = page.getByRole("listitem").filter({ hasText: marca });
  await expect(tarjeta.getByRole("progressbar")).toBeVisible();
  // En «Listos» para que los pedidos de otras pruebas no la saquen de la primera página.
  await page.getByRole("button", { name: "Listos" }).click();
  await expect(tarjeta.getByText("Listo", { exact: true })).toBeVisible({ timeout: 40_000 });
  await expect(tarjeta.locator("img")).toHaveJSProperty("complete", true);
  await page.getByRole("button", { name: "Con error" }).click();
  await expect(page).toHaveURL(/estado=fallido/);
  await expect(tarjeta).toHaveCount(0);
  await page.getByRole("button", { name: "Listos" }).click();
  await tarjeta.getByRole("link").click();
  await expect(page).toHaveURL(`/videos/${id}`);

  const descarga = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar video" }).click();
  expect((await descarga).suggestedFilename()).toMatch(/^licuamas-[a-z0-9]+-crochet-por-dentro-\d{4}-\d\d-\d\d\.mp4$/);
  const primero = (await player(page, marca).getAttribute("src"))!;
  const mp4 = await page.request.get(primero);
  expect(mp4.headers()["content-type"]).toBe("video/mp4");
  expect((await mp4.body()).subarray(4, 8).toString()).toBe("ftyp");

  await page.getByRole("button", { name: "Copiar texto principal" }).click();
  await expect(page.getByText("Copiado")).toBeVisible();
  const { textoAnuncio } = await (await page.request.get(`/api/videos/${id}`)).json();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(textoAnuncio);

  // Rehacer: avisa el costo, un doble clic lo pide una vez y el video anterior sigue a la vista.
  const envios: string[] = [];
  page.on("request", (r) => { if (r.method() !== "GET" && !r.url().includes("estimar=")) envios.push(`${r.method()} ${new URL(r.url()).pathname.split("/").slice(4).join("/")}`); });
  await escena(page, 2).getByRole("button", { name: "Otro clip" }).click();
  const dialogo = page.getByRole("dialog");
  await expect(dialogo).toContainText("Simulado: 2 ejecuciones.");
  await page.keyboard.press("Escape");
  await expect(dialogo).toHaveCount(0);
  await expect(escena(page, 2).getByRole("button", { name: "Otro clip" })).toBeFocused();
  await page.keyboard.press("Enter");
  const clip2 = await escena(page, 2).locator("video").getAttribute("src");
  const clip1 = await escena(page, 1).locator("video").getAttribute("src");
  await dialogo.getByRole("button", { name: "Crear clip" }).dblclick();
  const estado = page.getByRole("region", { name: "Estado del video" });
  await expect(estado).toBeFocused();
  await expect(estado.getByRole("progressbar")).toBeVisible();
  await expect(player(page, marca)).toHaveAttribute("src", primero);
  await expect(estado).toHaveCount(0, { timeout: 40_000 });
  await expect(player(page, marca)).not.toHaveAttribute("src", primero);
  await expect(escena(page, 2).locator("video")).not.toHaveAttribute("src", clip2!);
  await expect(escena(page, 1).locator("video")).toHaveAttribute("src", clip1!);
  expect(envios).toEqual(["POST escenas/2/rehacer"]);

  // Editar el texto de una escena.
  const segundo = (await player(page, marca).getAttribute("src"))!;
  await escena(page, 3).getByRole("button", { name: "Editar" }).click();
  const texto = page.getByRole("textbox", { name: "Qué se dice" });
  await expect(texto).toBeFocused();
  const guardar = page.getByRole("button", { name: "Guardar y rehacer" });
  await expect(guardar).toBeDisabled();
  await texto.fill("");
  await expect(page.getByText("Escribe lo que se dice.")).toBeVisible();
  const nuevo = "Pídela hoy y recíbela en tu casa sin pagar el envío, así de fácil y sin complicarte la mañana";
  await texto.fill(nuevo);
  await expect(page.getByText("Se vuelve a hacer la voz de esta escena.")).toBeVisible();
  await guardar.dblclick();
  await expect(estado).toBeFocused();
  await expect(escena(page, 3)).toContainText(nuevo);
  await expect(estado).toHaveCount(0, { timeout: 40_000 });
  await expect(player(page, marca)).not.toHaveAttribute("src", segundo);
  await expect(escena(page, 1).locator("video")).toHaveAttribute("src", clip1!);
  expect(envios.slice(1)).toEqual(["PATCH escenas/3"]);

  await page.getByRole("button", { name: "Borrar este video" }).click();
  await expect(dialogo).toContainText("No se puede recuperar");
  await dialogo.getByRole("button", { name: "Borrar video" }).dblclick();
  await expect(page).toHaveURL("/videos");
  await expect(page.getByRole("button", { name: "Todos" })).toBeVisible();
  await expect(tarjeta).toHaveCount(0);
  expect(envios).toHaveLength(3);
  await page.goto(`/videos/${id}`);
  await expect(page.getByRole("heading", { name: "No encontramos este video" })).toBeVisible();
  expect(errores).toEqual([]);
});

test("un video que falla muestra el motivo y se puede reintentar", async ({ page }) => {
  const marca = unica("Rota");
  const [id] = await pedir(page, marca, {}, { queVende: "Licuadora [[fallo]]" });
  await page.goto("/videos?estado=fallido");
  await page.getByRole("link", { name: new RegExp(marca) }).click();
  await expect(page.getByText(/No se pudo crear\. No se pudo escribir el guion: .*fallo simulado/)).toBeVisible();
  const pedido = page.waitForRequest(`**/api/videos/${id}/reintentar`);
  await page.getByRole("button", { name: "Intentar otra vez" }).click();
  const dialogo = page.getByRole("dialog", { name: "¿Intentar otra vez este video?" });
  await expect(dialogo).toContainText(/Simulado: \d+ a \d+ ejecuciones\./);
  await dialogo.getByRole("button", { name: "Intentar otra vez" }).click();
  await pedido;
  await expect(dialogo).toHaveCount(0);
  await expect(page.getByText(/fallo simulado/)).toBeVisible();
});

test("un cambio que no sale conserva el video, explica el motivo y se corrige editando", async ({ page }) => {
  const marca = unica("Fresca");
  const [id] = await pedir(page, marca);
  await listo(page, id!);
  await page.goto(`/videos/${id}`);
  const src = (await player(page, marca).getAttribute("src"))!;
  const ve = page.getByRole("textbox", { name: "Qué se ve" });
  await escena(page, 1).getByRole("button", { name: "Editar" }).click();
  await ve.fill("Una mesa [[fallo]]");
  await expect(page.getByText("Simulado: 4 a 8 ejecuciones.")).toBeVisible();
  await page.getByRole("button", { name: "Guardar y rehacer" }).click();
  await expect(page.getByText(/video anterior sigue disponible\. .*imagen de la escena 1.*fallo simulado/)).toBeVisible({ timeout: 20_000 });
  await expect(player(page, marca)).toHaveAttribute("src", src);

  // Otra escena arrastra el cambio que quedó a medias, y se avisa antes de guardar.
  await escena(page, 2).getByRole("button", { name: "Editar" }).click();
  await ve.fill("Una ventana abierta");
  await expect(page.getByText("También se aplican cambios anteriores que no se terminaron: escena 1.")).toBeVisible();
  await expect(page.getByText("Simulado: 8 a 16 ejecuciones.")).toBeVisible();
  await page.getByRole("button", { name: "Descartar" }).click();

  await escena(page, 1).getByRole("button", { name: "Editar" }).click();
  await ve.fill("Una mesa de madera clara");
  await page.getByRole("button", { name: "Guardar y rehacer" }).click();
  await expect(player(page, marca)).not.toHaveAttribute("src", src, { timeout: 40_000 });
  await expect(page.getByRole("region", { name: "Estado del video" })).toHaveCount(0);
});

test("cancelar, filtrar cancelados y ver más", async ({ page }) => {
  const marca = unica("Muchos");
  const ids = await pedir(page, marca, { cantidad: 10 });
  ids.push(...await pedir(page, marca, { cantidad: 4 }));
  for (const id of ids.slice(1)) await page.request.post(`/api/videos/${id}/cancelar`);
  await page.goto(`/videos/${ids[0]}`);
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Continuar" })).toBeVisible();

  await page.getByRole("link", { name: "Mis videos" }).first().click();
  await page.getByRole("button", { name: "Cancelados" }).click();
  const mios = page.getByRole("listitem").filter({ hasText: marca });
  await expect(mios).toHaveCount(12);
  await page.getByRole("button", { name: "Ver más videos" }).click();
  await expect(mios).toHaveCount(14);
});

test("sin videos invita a crear el primero, y si el servidor cae lo dice y se recupera", async ({ page }) => {
  let caido = false;
  await page.route("**/api/videos?**", (r) => (caido ? r.abort() : r.fulfill({ json: { videos: [], siguiente: null } })));
  await page.goto("/videos");
  await expect(page.getByRole("heading", { name: "Aún no has creado videos" })).toBeVisible();
  caido = true;
  await page.getByRole("button", { name: "Listos" }).click();
  await expect(page.getByRole("alert")).toContainText("No hay conexión");
  caido = false;
  await expect(page.getByText("Todavía no hay videos listos.")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Todos" }).click();
  await page.getByRole("link", { name: "Crear mi primer video" }).click();
  await expect(page).toHaveURL("/v1");
});

test("cabe en un teléfono y en escritorio, claro y oscuro", async ({ page }) => {
  const marca = unica("Licuadora portátil Extraordinaria");
  const [id] = await pedir(page, marca, { tematica: "entrevista-callejera", angulos: [{ nombre: "La señora que nunca desayuna", gancho: "¿Y tú?" }] }, { precio: "S/ 80", prohibido: "tiempo" });
  await listo(page, id!);
  const fotos = process.env.CAPTURAS;
  for (const width of [Number(process.env.ANCHO) || 375, 1280]) for (const colorScheme of ["light", "dark"] as const) {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme });
    const foto = (n: string) => (fotos ? page.screenshot({ path: `${fotos}/${n}-${width}-${colorScheme}.png`, fullPage: n !== "dialogo" }) : undefined);
    await page.goto("/videos");
    await expect(page.getByRole("link", { name: new RegExp(marca) })).toBeVisible();
    await cabe(page);
    await page.waitForLoadState("networkidle");
    await foto("lista");
    await page.goto(`/videos/${id}`);
    await escena(page, 2).getByRole("button", { name: "Editar" }).click();
    await page.getByRole("textbox", { name: "Qué se dice" }).fill("Otra respuesta muy distinta");
    await cabe(page);
    await page.waitForLoadState("networkidle");
    await foto("detalle");
    await page.getByRole("button", { name: "Descartar" }).click();
    await escena(page, 1).getByRole("button", { name: "Otra imagen" }).click();
    await cabe(page);
    await foto("dialogo");
  }
});

test("con un filtro, lo que termina aparece sin recargar; una pestaña atrasada muestra el avance", async ({ page }) => {
  const marca = unica("Tarde");
  await page.goto("/videos?estado=completado");
  await expect(page.getByRole("status")).not.toContainText("Buscando");
  // Todo lo que se ve ya está terminado cuando se crea este.
  const [id] = await pedir(page, marca);
  await expect(page.getByRole("link", { name: new RegExp(marca) })).toBeVisible({ timeout: 40_000 });
  await page.getByRole("link", { name: new RegExp(marca) }).click();
  await escena(page, 1).getByRole("button", { name: "Editar" }).click();
  await page.getByRole("textbox", { name: "Qué se ve" }).fill("Una mesa verde");
  const guardar = page.getByRole("button", { name: "Guardar y rehacer" });
  await expect(guardar).toBeEnabled();
  // Mientras tanto, desde otra pestaña.
  expect((await page.request.patch(`/api/videos/${id}/escenas/3`, { data: { queSeVe: "Una mesa roja" } })).status()).toBe(200);
  await guardar.click();
  const estado = page.getByRole("region", { name: "Estado del video" });
  await expect(estado.getByRole("progressbar")).toBeVisible();
  await expect(estado.getByRole("alert")).toContainText("Hay un cambio en marcha");
  // Lo escrito no se pierde.
  await expect(page.getByRole("textbox", { name: "Qué se ve" })).toHaveValue("Una mesa verde", { timeout: 40_000 });
  await expect(escena(page, 3)).toContainText("Una mesa roja");
});

test("un nombre larguísimo sin espacios cabe en 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const marca = `Larga${Date.now()}${"ExtraordinariaLicuadora".repeat(3)}`;
  const [id] = await pedir(page, marca, { angulos: [{ nombre: "SinEspacios".repeat(8), gancho: "Hola" }] });
  await listo(page, id!);
  await page.goto("/videos");
  await expect(page.getByRole("link", { name: new RegExp(marca) })).toBeVisible();
  await cabe(page);
  await page.goto(`/videos/${id}`);
  await expect(player(page, marca)).toBeVisible();
  await cabe(page);
  await page.getByRole("button", { name: "Borrar este video" }).click();
  await cabe(page);
  expect(await page.getByRole("dialog").evaluate((d) => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().right <= innerWidth)).toBe(true);
  if (process.env.CAPTURAS) await page.screenshot({ path: `${process.env.CAPTURAS}/largo-320.png` });
});
