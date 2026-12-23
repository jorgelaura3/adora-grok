import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Del inicio al video terminado, con el motor simulado y el montaje de verdad.
test.setTimeout(240_000);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC", "base64");
const LARGO = { timeout: 120_000 };
const campo = (page: Page, name: string) => page.getByRole("textbox", { name });
const boton = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const paso = (page: Page, titulo: string) => expect(page.getByRole("heading", { level: 2, name: titulo })).toBeVisible(LARGO);
/** Recargar deja en el mismo paso y no vuelve a pedir nada. */
async function recargar(page: Page, titulo: string) {
  const url = page.url();
  await page.reload();
  await paso(page, titulo);
  expect(page.url()).toBe(url);
}
const sinDesborde = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

async function empezar(page: Page, formato: string, { marca = "LicuaMás", vende = "Licuadora portátil USB" } = {}) {
  await page.goto("/");
  await page.getByRole("link", { name: "Empezar paso a paso" }).click();
  await page.getByRole("link", { name: formato, exact: true }).click();
  await campo(page, "Marca o producto").fill(marca);
  await campo(page, "Qué vendes").fill(vende);
}
/** De la ficha enviada a los guiones escritos. */
async function hastaGuiones(page: Page, angulos = ["Por dentro"]) {
  await boton(page, "Crear la estrategia").click();
  await paso(page, "Por qué te comprarían");
  await expect(page.getByRole("heading", { name: "Lo que la IA supuso" })).toBeVisible(LARGO);
  await aprobar(page, "Aprobar y buscar ángulos");
  await paso(page, "Elige los ángulos");
  for (const a of angulos) await page.getByRole("checkbox", { name: a }).check(LARGO);
  await aprobar(page, "Aprobar y escribir los guiones");
  await paso(page, "Revisa los guiones");
  await expect(boton(page, /^Pedir un ajuste/).first()).toBeVisible(LARGO);
}
/** Aprueba y, si el servidor pide mirar algo antes, lo acepta. */
async function aprobar(page: Page, texto: string) {
  const antes = page.url();
  await boton(page, texto).click(LARGO);
  const aceptar = boton(page, "Aprobar de todos modos");
  await expect.poll(async () => page.url() !== antes || (await aceptar.isVisible()), LARGO).toBe(true);
  if (page.url() === antes) await aceptar.click();
}
async function comprobarVideo(page: Page) {
  const enlace = page.getByRole("link", { name: /^Descargar/ }).first();
  await expect(enlace).toBeVisible(LARGO);
  const r = await page.request.get((await enlace.getAttribute("href"))!);
  expect(r.headers()["content-type"]).toBe("video/mp4");
  expect(r.headers()["content-disposition"]).toContain(".mp4");
  const video = page.locator("video.vid-final").first();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.duration || 0), LARGO).toBeGreaterThan(5);
  await video.evaluate((v: HTMLVideoElement) => { v.muted = true; return v.play(); });
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
}

test("con personas: cambios en cada paso, recargas y un video que se puede ver y descargar", async ({ page }) => {
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));

  await empezar(page, "Persona a cámara");
  await campo(page, "Qué ofreces").fill("Envío gratis");
  // Lo escrito sobrevive a recargar y a salir.
  await page.reload();
  await expect(campo(page, "Qué ofreces")).toHaveValue("Envío gratis");
  await page.goto("/v2");
  await page.getByRole("link", { name: "Seguir con «Persona a cámara»" }).click();
  await expect(campo(page, "Marca o producto")).toHaveValue("LicuaMás");
  await boton(page, "Crear la estrategia").click();

  await paso(page, "Por qué te comprarían");
  await expect(page.getByRole("heading", { name: "Lo que la IA supuso" })).toBeVisible(LARGO);
  const dudas = page.getByRole("region", { name: "Lo que la IA supuso" });
  await dudas.getByRole("button", { name: "Es cierto" }).first().click();
  await expect(dudas.getByRole("button", { name: "Es cierto" }).first()).toHaveAttribute("aria-pressed", "true");
  await dudas.getByRole("button", { name: "Corregir" }).last().click();
  await campo(page, "Qué es lo correcto").fill("La compra la decide una sola persona");
  await dudas.getByRole("button", { name: "Guardar" }).click();
  await expect(dudas).toContainText("La compra la decide una sola persona");
  await boton(page, "Editar: Lo que quiere").click();
  await campo(page, "Deseo 1").fill("Desayunar sin prisa");
  // Con algo sin guardar no se aprueba, y recargar no lo pierde.
  await expect(boton(page, "Aprobar y buscar ángulos")).toBeDisabled();
  await recargar(page, "Por qué te comprarían");
  await expect(campo(page, "Deseo 1")).toHaveValue("Desayunar sin prisa");
  await boton(page, "Guardar").click();
  await expect(page.getByRole("region", { name: "Lo que quiere" })).toContainText("Desayunar sin prisa");
  await boton(page, "Aprobar y buscar ángulos").click();

  await paso(page, "Elige los ángulos");
  await page.getByRole("checkbox", { name: "Por dentro" }).check(LARGO);
  await boton(page, "Escribir el mío").click();
  await campo(page, "Frase inicial").fill("¿Y si tu desayuno cupiera en la mochila?");
  await campo(page, "Nombre").fill("En la mochila");
  await boton(page, "Guardar").click();
  await expect(page.getByRole("checkbox", { name: "En la mochila" })).toBeChecked();
  await recargar(page, "Elige los ángulos");
  await expect(page.getByRole("checkbox", { name: "Por dentro" })).toBeChecked();
  await boton(page, "Cambiar los no elegidos").click();
  await expect(boton(page, "Aprobar y escribir los guiones")).toBeEnabled(LARGO);
  await expect(page.getByRole("checkbox", { name: "En la mochila" })).toBeChecked();
  await page.getByRole("checkbox", { name: "Por dentro" }).uncheck();
  await aprobar(page, "Aprobar y escribir los guiones");

  await paso(page, "Revisa los guiones");
  await boton(page, /^Pedir un ajuste/).click(LARGO);
  await campo(page, "Qué quieres cambiar").fill("Haz más corta la escena 2");
  await recargar(page, "Revisa los guiones");
  await expect(campo(page, "Qué quieres cambiar")).toHaveValue("Haz más corta la escena 2");
  await boton(page, "Pedir el ajuste").click();
  await expect(page.getByText("Así queda esta escena con tu cambio.")).toBeVisible(LARGO);
  await boton(page, /^Editar el texto/).click();
  await campo(page, "Título").first().fill("Desayuno en la mochila");
  await boton(page, "Guardar cambios").click();
  await expect(page.getByRole("heading", { level: 3, name: "Desayuno en la mochila" })).toBeVisible();
  await aprobar(page, "Aprobar y elegir personas");

  await paso(page, "Elige quién sale");
  await campo(page, "Cómo es la persona").fill("Mujer de 35 años, pelo negro, gesto amable");
  await recargar(page, "Elige quién sale");
  await expect(campo(page, "Cómo es la persona")).toHaveValue(/Mujer de 35/);
  await boton(page, "Crear opciones").click();
  await expect(page.getByText("Elige una opción.")).toBeVisible(LARGO);
  await expect(page.getByText("Recomendada")).toBeVisible();
  await expect(boton(page, /^Aprobar y/)).toBeDisabled();
  await boton(page, /^Pedir otras opciones/).click();
  await campo(page, "Qué cambiarías").fill("Con lentes");
  await boton(page, "Crear otras 4").click();
  await expect(boton(page, "Elegir: opción 5")).toBeVisible(LARGO);
  await boton(page, "Elegir: opción 5").click();
  await expect(page.getByText("Persona lista.")).toBeVisible(LARGO);
  await recargar(page, "Elige quién sale");
  await boton(page, "Aprobar y preparar los videos").click(LARGO);

  await paso(page, "Tus videos");
  await expect(page.getByRole("region", { name: /^Costo estimado/ })).toContainText(/\d+ (ejecuciones|pedidos)|US\$/, LARGO);
  await boton(page, "Producir 1 video").click();
  await recargar(page, "Tus videos");
  await comprobarVideo(page);

  await expect(page.getByRole("region", { name: "Motor y gasto" })).toBeVisible();

  // Otro estilo: el video de antes queda guardado y se puede volver a él.
  const original = await page.locator("video.vid-final").getAttribute("src");
  await boton(page, /^Impacto/).click();
  await expect(boton(page, /^Impacto/)).toHaveAttribute("aria-pressed", "true", LARGO);
  await expect(page.locator("video.vid-final")).not.toHaveAttribute("src", original!, LARGO);
  await page.getByText("1 edición anterior").click();
  await boton(page, /^Volver a Clásico/).click();
  await expect(page.locator("video.vid-final")).toHaveAttribute("src", original!, LARGO);

  await boton(page, "Otro clip: Escena 1").click();
  await boton(page, "Crear clip").click();
  await expect(page.locator("video.vid-final")).not.toHaveAttribute("src", original!, LARGO);
  await boton(page, "Aprobar el video").click(LARGO);
  await expect(page.getByText("Videos aprobados")).toBeVisible();

  // Un cambio temprano avisa de lo que quedó atrás.
  await boton(page, /^Estrategia/).click();
  await boton(page, "Hacer cambios").click();
  await boton(page, "Editar: Lo que quiere").click();
  await campo(page, "Deseo 1").fill("Desayunar en el camino");
  await boton(page, "Guardar").click();
  await aprobar(page, "Aprobar y seguir");
  await paso(page, "Elige los ángulos");
  await expect(page.getByText("Cambiaste un paso anterior.")).toBeVisible();
  await boton(page, /^Producción/).click();
  await expect(page.getByText("Falta aprobar «Ángulos».")).toBeVisible();
  await expect(page.getByRole("link", { name: "Descargar video" })).toBeVisible();
  expect(errores).toEqual([]);
});

test("sin personas: una foto dañada falla con su motivo, se cambia y el video sale", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await empezar(page, "Solo el producto");
  await boton(page, "Crear la estrategia").click();
  await expect(page.getByText("Sube al menos una foto.")).toBeVisible();
  const subir = (nombre: string, buffer: Buffer) => page.getByLabel("Agregar: Fotos del producto").setInputFiles({ name: nombre, mimeType: "image/png", buffer });
  await subir("rota.png", Buffer.concat([PNG.subarray(0, 40), Buffer.alloc(200)]));
  await expect(boton(page, "Quitar rota.png")).toBeVisible();
  await sinDesborde(page);
  await hastaGuiones(page);
  await sinDesborde(page);
  await expect(boton(page, /Personas/)).toHaveCount(0);
  await aprobar(page, "Aprobar y preparar los videos");
  await paso(page, "Tus videos");
  await boton(page, "Producir 1 video").click(LARGO);
  await expect(page.getByText("No se pudo producir.")).toBeVisible(LARGO);
  await sinDesborde(page);

  await boton(page, "Revisar datos y archivos").click();
  await boton(page, "Hacer cambios").click();
  await boton(page, "Quitar 1").click();
  await subir("buena.png", PNG);
  await expect(boton(page, "Quitar buena.png")).toBeVisible();
  await boton(page, "Guardar y aprobar").click();
  // Lo escrito con la foto anterior todavía sirve: se aprueba como está.
  for (const [titulo, texto] of [["Por qué te comprarían", "Aprobar y seguir"], ["Elige los ángulos", "Aprobar y seguir"], ["Revisa los guiones", /^Aprobar y/]] as const) {
    await paso(page, titulo);
    await expect(page.getByText("Cambiaste un paso anterior.")).toBeVisible();
    await boton(page, texto).click();
    const aceptar = boton(page, "Aprobar de todos modos");
    await expect.poll(async () => !(await page.getByRole("heading", { level: 2, name: titulo }).isVisible()) || (await aceptar.isVisible()), LARGO).toBe(true);
    if (await aceptar.isVisible()) await aceptar.click();
  }
  await paso(page, "Tus videos");
  await boton(page, "Intentar otra vez").click(LARGO);
  await comprobarVideo(page);
  await sinDesborde(page);
});

test("un paso que falla dice por qué y se puede repetir", async ({ page }) => {
  await empezar(page, "Historia dibujada", { vende: "Té de hierbas [[fallo]]" });
  await boton(page, "Crear la estrategia").click();
  await paso(page, "Por qué te comprarían");
  await expect(page.getByText("No salió.")).toBeVisible(LARGO);
  await recargar(page, "Por qué te comprarían");
  await boton(page, "Intentar otra vez").click();
  await expect(page.getByText("No salió.")).toBeVisible(LARGO);
  await boton(page, /^Datos/).click();
  await boton(page, "Hacer cambios").click();
  await campo(page, "Qué vendes").fill("Té de hierbas");
  await page.reload();
  await expect(campo(page, "Qué vendes")).toHaveValue("Té de hierbas");
  await boton(page, /^(Aprobar y crear la estrategia|Guardar y aprobar)$/).click();
  await paso(page, "Por qué te comprarían");
  await expect(page.getByRole("heading", { name: "Lo que la IA supuso" })).toBeVisible(LARGO);
});

test("seguir una tendencia: el video se analiza en el primer paso y se puede corregir", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "studio-e2e-")), mp4 = join(dir, "v.mp4");
  // Con un matiz al azar: el mismo archivo ya estaría analizado en otra corrida.
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `color=0x${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0")}:s=90x160:d=6`, "-pix_fmt", "yuv420p", mp4]);
  const buffer = readFileSync(mp4);
  rmSync(dir, { recursive: true });
  await empezar(page, "Seguir una tendencia");
  await page.getByLabel("Elegir: Video de la tendencia").setInputFiles({ name: "baile.mp4", mimeType: "video/mp4", buffer });
  await expect(page.getByText("Video analizado.")).toBeVisible(LARGO);
  await page.reload();
  await expect(page.getByText("Video analizado.")).toBeVisible(LARGO);
  await boton(page, "Ver y corregir el análisis").click();
  await campo(page, "Tono").fill("Muy tranquilo");
  await boton(page, "Guardar la estructura").click();
  await boton(page, "Ver y corregir el análisis").click();
  await expect(campo(page, "Tono")).toHaveValue("Muy tranquilo");
  await expect(page.getByRole("radio", { name: "Como el original" })).toBeChecked();
  await hastaGuiones(page);
  // Al abrirlo otra vez, sigue el mismo video con lo corregido.
  await boton(page, /^Datos/).click();
  await expect(page.getByLabel("Video que sigues")).toBeVisible();
  await expect(page.getByText(/^\d+ s, como el original$/)).toBeVisible();
  await boton(page, "Hacer cambios").click();
  await boton(page, "Ver y corregir el análisis").click();
  await expect(campo(page, "Tono")).toHaveValue("Muy tranquilo");
  await page.getByRole("radio", { name: /^Corto/ }).check();
  await aprobar(page, "Guardar y aprobar");
  await paso(page, "Por qué te comprarían");
  await boton(page, /^Datos/).click();
  await expect(page.getByText(/^\d+ s$/)).toBeVisible();
});
