import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const CLAVE = "clave-de-administrador", INVITADO = "clave-de-los-invitados";
const VISTAS = JSON.stringify(["inicio", "rapido", "pasos", "detalle"]);
let servidor: ChildProcess, url = "", datos = "";
test.describe.configure({ mode: "serial" });
// El servidor de las demás pruebas no tiene contraseña: este sí, con sus propios datos y en un puerto libre.
test.beforeAll(async () => {
  // Publicada hace días: es cuando el navegador guardaría la página por su cuenta.
  utimesSync("dist/index.html", new Date("2026-01-01"), new Date("2026-01-01"));
  datos = mkdtempSync(join(tmpdir(), "t32-e2e-"));
  servidor = spawn("node_modules/.bin/tsx", ["src/server/main.ts"], {
    env: { PATH: process.env.PATH, HOME: datos, PORT: "0", DATA_DIR: datos, MOTOR: "mock", VIDEO_SALIDA: "180x320", ESTUDIO_CLAVE: CLAVE, ESTUDIO_CLAVE_INVITADO: INVITADO }, stdio: ["ignore", "pipe", "inherit"],
  });
  url = await new Promise((ok, mal) => {
    servidor.once("exit", () => mal(new Error("El servidor no arrancó")));
    servidor.stdout!.on("data", (d) => { const m = /http:\/\/localhost:\d+/.exec(String(d)); if (m) ok(m[0]); });
  });
});
test.afterAll(async () => {
  if (servidor.exitCode === null) { const fin = new Promise((ok) => servidor.once("exit", ok)); servidor.kill(); await fin; }
  rmSync(datos, { recursive: true, force: true });
});
async function entrar(page: Page, clave: string, nombre?: string) {
  await page.goto(url);
  await page.getByLabel("Contraseña").fill(clave);
  await page.getByRole("button", { name: "Entrar" }).click();
  if (!nombre) return;
  await page.getByLabel("Tu nombre").fill(nombre);
  await page.screenshot({ path: test.info().outputPath("nombre.png") });
  await page.getByRole("button", { name: "Entrar" }).click();
}
const desborde = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

/** Abre «Paso a paso» con precios puestos aquí: el simulado no cobra. Lo demás es la respuesta real, ya limpia si es un invitado. */
async function verPrecios(page: Page) {
  await page.route("**/api/costos/proyectos", async (ruta) => {
    const r = await (await ruta.fetch()).json();
    const usd = (n: number) => ({ minimo: n, maximo: n + 1 });
    r.calidades = ["480p", "720p", "1080p"].map((id, i) => ({ id, usd: usd(i + 1) })).concat({ id: "2k", usd: null, motivo: "Los clips sin voz llegan hasta 1080p con lo que está elegido ahora." } as never);
    await ruta.fulfill({ json: r });
  });
  await page.goto(`${url}/v2/nuevo?formato=producto-solo`);
  const grupo = page.getByRole("group", { name: "Calidad del video" }), precio = page.getByRole("region", { name: "Precio estimado" });
  await expect(precio).toContainText("de US$ 2.00 a 3.00");
  await grupo.getByRole("radio", { name: "1080p" }).check();
  await expect(precio).toContainText("de US$ 3.00 a 4.00");
  await expect(grupo).toContainText("de US$ 1.00 a 2.00");
  await expect(grupo).toContainText("Para probar ideas, 480p: US$ 2.00 menos.");
  await expect(grupo).toContainText("No disponible: los clips sin voz llegan hasta 1080p");
}

test("un invitado entra con su nombre, no ve los modelos y sale", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await entrar(page, INVITADO, "Ana María");
  // La guía sale sola la primera vez, sin la parada de los modelos.
  const guia = page.locator("dialog.guia");
  for (const titulo of ["Te damos la bienvenida a Adora AI", "Tres formas de empezar", "Mira ejemplos antes de gastar", "Aquí llegan tus videos"]) {
    await expect(guia.getByRole("heading")).toHaveText(titulo);
    await expect(guia).not.toContainText(/modelo/i);
    if (titulo !== "Aquí llegan tus videos") await guia.getByRole("button", { name: "Siguiente" }).click();
  }
  await guia.getByRole("button", { name: "Terminar" }).click();
  await page.evaluate((v) => localStorage.setItem("adora-guia", v), VISTAS);

  const menu = page.getByRole("navigation", { name: "Principal" });
  await expect(menu.getByRole("link", { name: /Modelos|Gasto/ })).toHaveCount(0);
  await expect(page.locator(".lado-sesion")).toContainText("Ana María");
  for (const ruta of ["/modelos", "/gasto"]) {
    await page.goto(url + ruta);
    await expect(page.getByRole("heading", { name: "Página no encontrada" })).toBeVisible();
  }
  await page.goto(`${url}/ejemplos`);
  await expect(page.getByRole("heading", { name: "Ejemplos" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/modelo|motor/i);

  const r = await page.request.post(`${url}/api/videos`, { data: { brief: { marca: "Licuamás", queVende: "Licuadora portátil", publico: "Personas apuradas", dolor: "Salen sin desayunar", oferta: "Envío gratis" }, carrito: [{ tematica: "crochet", clips: 3 }] } });
  expect(r.status()).toBe(201);
  const { id } = (await r.json()).videos[0];
  await page.goto(`${url}/videos/${id}`);
  await expect(page.getByRole("heading", { name: "Gasto" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Descargar video" })).toBeVisible({ timeout: 40_000 });
  await expect(page.locator("main")).not.toContainText(/modelo|motor|simulado/i);

  await verPrecios(page);
  await expect(page.getByText("Precio por modelo")).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(/modelo|motor|simulado/i);
  await page.screenshot({ path: test.info().outputPath("precios-invitado.png"), fullPage: true });

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 });
    await page.getByRole("button", { name: "Menú" }).click();
    await expect(page.getByRole("button", { name: "Salir" })).toBeVisible();
    expect(await desborde(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath(`menu-${width}.png`) });
    if (width === 320) await page.getByRole("button", { name: "Cerrar" }).click();
  }
  await page.getByRole("button", { name: "Salir" }).click();
  await expect(page.getByLabel("Contraseña")).toBeVisible();
});

test("un invitado ve lo que lleva acumulado; el administrador no tiene esa página", async ({ page }) => {
  await page.addInitScript((v) => localStorage.setItem("adora-guia", v), VISTAS);
  await entrar(page, INVITADO, "Ana María");
  // El simulado no cobra: los importes se ponen aquí, con la forma de la respuesta real.
  await page.route("**/api/mi-uso**", async (ruta) => {
    const yo = await (await ruta.fetch()).json();
    Object.assign(yo, { usd: 3.4, cobrado: 1.2, estimado: 2.2 });
    Object.assign(yo.detalle[0], { usd: 3.4, cobrado: 1.2, estimado: 2.2, sinPrecio: 0 });
    await ruta.fulfill({ json: yo });
  });
  await page.getByRole("link", { name: "Mi uso" }).click();
  await expect(page.getByRole("status", { name: "Acumulado" })).toContainText(/US\$ 3\.40.*1 video.*aproximada/);
  await expect(page.getByRole("list", { name: "Detalle de mi uso" }).getByRole("link", { name: "Licuamás" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText(/modelo|motor|cobrado|simulado/i);
  for (const colorScheme of ["light", "dark"] as const) for (const width of [320, 390, 1280]) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 800 });
    expect(await desborde(page), `${width}`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath(`uso-${colorScheme}-${width}.png`) });
  }
  await page.unroute("**/api/mi-uso**");
  await page.getByRole("button", { name: "Mes pasado" }).click();
  await expect(page.getByText("No has creado nada en este periodo.")).toBeVisible();

  await page.getByRole("button", { name: "Salir" }).click();
  await expect(page.getByLabel("Contraseña")).toBeVisible();
  await entrar(page, CLAVE);
  await expect(page.getByRole("link", { name: "Gasto por invitado" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Mi uso" })).toHaveCount(0);
});

test("el administrador ve quién pidió cada video y cuánto gastó", async ({ page }) => {
  await page.addInitScript((v) => localStorage.setItem("adora-guia", v), VISTAS);
  await entrar(page, CLAVE);
  await verPrecios(page);
  await page.getByText("Precio por modelo").click();
  await expect(page.locator(".desglose")).toContainText("Simulado");
  await page.goto(`${url}/videos`);
  await expect(page.locator(".vid-tarjeta").first()).toContainText("Ana María");
  await page.getByRole("link", { name: "Gasto por invitado" }).click();
  const ana = page.locator("details", { hasText: "Ana María" });
  await expect(ana.locator("summary")).toContainText("1 video");
  // El simulado no cobra: los importes se ponen aquí, con la forma de la respuesta real.
  await page.route("**/api/gasto**", async (ruta) => {
    const { personas } = await (await ruta.fetch()).json();
    Object.assign(personas[0], { usd: 3.4, cobrado: 1.2, estimado: 2.2 });
    Object.assign(personas[0].detalle[0], { usd: 3.4, cobrado: 1.2, estimado: 2.2, sinPrecio: 0 });
    await ruta.fulfill({ json: { personas } });
  });
  await page.getByRole("button", { name: "Todo" }).click();
  await expect(page.getByRole("button", { name: "Todo" })).toHaveAttribute("aria-pressed", "true");
  await expect(ana.locator("summary")).toContainText("US$ 3.40");
  await ana.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(ana.getByRole("link", { name: "Licuamás" })).toBeVisible();
  await expect(ana.getByRole("listitem")).toContainText("US$ 1.20 cobrado, US$ 2.20 estimado");
  for (const colorScheme of ["light", "dark"] as const) for (const width of [320, 390, 1280]) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 800 });
    expect(await desborde(page), `${width}`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: test.info().outputPath(`gasto-${colorScheme}-${width}.png`) });
  }
  const [archivo] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Descargar CSV" }).click()]);
  expect(archivo.suggestedFilename()).toBe("gasto-todo.csv");
});
