import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { PedidoV1 } from "../src/shared/schemas.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP4z8CAB+GTG8HSALfKY52fTcuYAAAAAElFTkSuQmCC", "base64");
const seguir = (page: Page) => page.getByRole("button", { name: "Siguiente" }).click();
const paso = (page: Page, nombre: string) => expect(page.getByRole("heading", { level: 2, name: nombre })).toBeVisible();
const campo = (page: Page, nombre: string) => page.getByRole("textbox", { name: nombre });

async function elegirTematicas(page: Page, ...nombres: string[]) {
  await page.goto("/v1");
  for (const n of nombres) await page.getByRole("checkbox", { name: n }).check();
  await seguir(page);
  await paso(page, "Define el guion");
}
async function llenarNegocio(page: Page, dolor = "Salen sin desayunar") {
  await campo(page, "Marca o producto").fill("LicuaMás");
  await campo(page, "Qué vendes").fill("Licuadora portátil USB");
  await campo(page, "A quién le hablas").fill("Personas apuradas");
  await campo(page, "Qué problema tienen").fill(dolor);
  await campo(page, "Qué ofreces").fill("Envío gratis");
}
/** Hasta el paso de ángulos, con una temática. */
async function hastaAngulos(page: Page, dolor?: string) {
  await elegirTematicas(page, "Mundo tejido");
  await seguir(page);
  await llenarNegocio(page, dolor);
  await seguir(page);
  await paso(page, "Duración y voz");
  await seguir(page);
  await paso(page, "Elige los ángulos");
}

/** Producción de mentira: valida el pedido real y avanza un poco en cada consulta. */
async function simularProduccion(page: Page) {
  const dir = mkdtempSync(join(tmpdir(), "studio-e2e-"));
  const mp4 = join(dir, "v.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=teal:s=90x160:d=1", "-pix_fmt", "yuv420p", mp4]);
  const subida = await page.request.post("/api/files", { data: readFileSync(mp4), headers: { "Content-Type": "video/mp4" } });
  rmSync(dir, { recursive: true });
  const { key } = await subida.json();
  const estado = { pedido: undefined as PedidoV1 | undefined, key };
  let consultas = 0;
  await page.route(/\/api\/videos(\?|$)/, async (ruta) => {
    if (ruta.request().method() === "POST") {
      const r = PedidoV1.safeParse(ruta.request().postDataJSON());
      if (!r.success) return ruta.fulfill({ status: 400, json: { error: "Datos no válidos" } });
      estado.pedido = r.data;
      return ruta.fulfill({ status: 201, json: { lote: "lote-1", videos: [{ id: "v1", estado: "en_cola" }] } });
    }
    const vuelta = consultas++;
    const { brief, carrito } = estado.pedido!;
    const partes = carrito.flatMap((item) => (item.angulos.length ? item.angulos.map((a) => ({ ...item, angulos: [a] })) : Array(item.cantidad).fill(item)));
    await ruta.fulfill({ json: { videos: partes.map((item, i) => ({
      id: `v${i}`, lote: "lote-1", pedido: { brief, item },
      ...(vuelta === 0 ? { estado: "produciendo", etapa: "clips", progreso: 0.4 }
        : i === 1 ? { estado: "fallido", etapa: "clips", progreso: 0.5, error: "El motor no respondió." }
        : { estado: "completado", etapa: "montaje", progreso: 1, videoKey: key }),
    })) } });
  });
  return estado;
}

test("recorrido completo: varias temáticas y ángulos, fotos, cantidades y avance", async ({ page }) => {
  const errores: string[] = [];
  page.on("pageerror", (e) => errores.push(e.message));
  const produccion = await simularProduccion(page);

  await page.goto("/v1");
  // Sin un anuncio analizado, esa temática solo lleva a subirlo.
  await expect(page.getByRole("checkbox", { name: "Inspirado en un anuncio" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Subir un anuncio" })).toBeVisible();
  await page.getByRole("button", { name: "Música" }).click();
  await expect(page.getByRole("checkbox", { name: "Anuncio con coro" })).toBeVisible();
  await page.getByRole("button", { name: "Personas" }).click();
  await expect(page.getByRole("checkbox", { name: "Mundo tejido" })).toHaveCount(0);
  await elegirTematicas(page, "Mundo tejido", "Entrevista en la calle");
  await seguir(page);

  await llenarNegocio(page);
  await page.getByLabel("País del anuncio").selectOption({ label: "Perú" });
  await page.getByLabel("Agregar fotos").setInputFiles([
    { name: "frente.png", mimeType: "image/png", buffer: PNG }, { name: "notas.txt", mimeType: "text/plain", buffer: Buffer.from("hola") },
  ]);
  const foto = page.getByRole("img", { name: "Foto frente.png" });
  await expect.poll(() => foto.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(10);
  await expect(page.getByRole("alert")).toContainText("notas.txt: usa una imagen");
  await page.getByLabel("Agregar fotos").setInputFiles(Array.from({ length: 10 }, (_, i) => ({ name: `otra-${i}.png`, mimeType: "image/png", buffer: PNG })));
  await expect(page.getByRole("img", { name: /^Foto / })).toHaveCount(10);
  await expect(page.getByRole("alert")).toContainText("el máximo es 10 fotos");
  await seguir(page);

  await page.getByRole("group", { name: "Duración de «Mundo tejido»" }).getByRole("radio", { name: "Corta" }).check();
  await page.getByRole("radio", { name: "Alegre" }).check();
  await seguir(page);

  const angulos = page.getByRole("listitem").filter({ has: page.getByRole("checkbox") });
  await expect(angulos).toHaveCount(5);
  await page.getByRole("checkbox", { name: "Por dentro" }).check();
  await page.getByRole("button", { name: "Editar Por dentro" }).click();
  await campo(page, "Frase inicial").fill("Mira lo que hay dentro");
  await page.getByRole("button", { name: "Listo" }).click();
  await page.getByRole("button", { name: "Cambiar los no marcados" }).click();
  await expect(page.getByText("Mañana sin prisa")).toHaveCount(0);
  await expect(angulos).toHaveCount(5);
  await page.getByRole("button", { name: "Escribir el mío" }).click();
  await expect(campo(page, "Frase inicial")).toBeFocused();
  await campo(page, "Frase inicial").fill("Mi propia idea");
  await seguir(page);

  await paso(page, "Revisa tu pedido");
  await expect(page.getByText("Vas a crear 4 videos")).toBeVisible();
  await page.getByRole("group", { name: "Cantidad de «Mi propia idea» en Mundo tejido" }).getByRole("button", { name: "Uno más" }).click();
  await page.getByRole("group", { name: "Cantidad de «Por dentro» en Entrevista en la calle" }).getByRole("button", { name: "Uno menos" }).click();
  await page.getByRole("button", { name: "Crear 4 videos" }).click();

  await expect(page).toHaveURL(/\/v1\/lote\/lote-1$/);
  await expect(page.getByText("Animando las escenas").first()).toBeVisible();
  await expect(page.getByText("El motor no respondió.")).toBeVisible();
  await expect(page.getByText("3 de 4 listos, 1 con error.")).toBeVisible();
  await expect(page.locator("video").first()).toHaveAttribute("src", `/api/files/${produccion.key}`);
  const descarga = page.waitForEvent("download");
  await page.getByRole("link", { name: "Descargar" }).first().click();
  expect((await descarga).suggestedFilename()).toMatch(/^licuamas-[a-z0-9-]+-1\.mp4$/);

  const { brief, carrito } = produccion.pedido!;
  expect(brief).toMatchObject({ marca: "LicuaMás", pais: "PE", fotosProducto: Array(10).fill(expect.stringMatching(/\.png$/)) });
  const porTema = Object.fromEntries(carrito.map((i) => [i.tematica, i]));
  expect(porTema["crochet"]).toMatchObject({ clips: 5, voz: "alegre" });
  expect(porTema["crochet"]!.angulos.map((a) => a.gancho)).toEqual(["Mira lo que hay dentro", "Mi propia idea", "Mi propia idea"]);
  expect(porTema["entrevista-callejera"]!.angulos.map((a) => a.gancho)).toEqual(["Mi propia idea"]);
  expect(errores).toEqual([]);

  // Los datos del negocio quedan listos para el próximo pedido.
  await page.getByRole("link", { name: "Crear otro pedido" }).click();
  await paso(page, "Elige cómo contarlo");
  await elegirTematicas(page, "Mundo tejido");
  await seguir(page);
  await expect(campo(page, "Marca o producto")).toHaveValue("LicuaMás");
});

test("los datos obligatorios vacíos no dejan avanzar", async ({ page }) => {
  await page.goto("/v1");
  await seguir(page);
  await expect(page.getByText("Elige al menos una temática")).toBeVisible();
  await elegirTematicas(page, "Mundo tejido");
  await seguir(page);
  await seguir(page);
  await paso(page, "Cuéntanos de tu negocio");
  await expect(campo(page, "Marca o producto")).toBeFocused();
  await expect(campo(page, "Marca o producto")).toHaveAccessibleDescription(/Escribe el nombre/);
  for (const m of ["Cuenta qué vendes.", "Di a quién le hablas.", "Describe el problema que resuelves.", "Escribe qué ofreces en el anuncio."])
    await expect(page.getByText(m)).toBeVisible();
  await expect(page.getByRole("button", { name: "Ángulos" })).toBeDisabled();
  // Tampoco se salta escribiendo la dirección.
  await page.goto("/v1?paso=resumen");
  await paso(page, "Cuéntanos de tu negocio");
});

test("con guion propio se omiten los ángulos", async ({ page }) => {
  const produccion = await simularProduccion(page);
  await elegirTematicas(page, "Mundo tejido");
  await page.getByRole("radio", { name: "Ya tengo mi texto" }).check();
  await expect(page.getByRole("navigation", { name: "Pasos" }).getByRole("button")).toHaveCount(5);
  await seguir(page);
  await expect(page.getByText("Pega o escribe tu guion.")).toBeVisible();
  const texto = "¿Sales sin desayunar?\n\nLicuaMás te acompaña.\n\nPídela hoy.";
  await campo(page, "Tu guion").fill(texto);
  await seguir(page);
  await campo(page, "Marca o producto").fill("LicuaMás");
  await campo(page, "Qué vendes").fill("Licuadora");
  await seguir(page);
  await seguir(page);
  await paso(page, "Revisa tu pedido");
  await page.getByRole("button", { name: "Crear 1 video" }).click();
  await expect(page).toHaveURL(/lote-1$/);
  expect(produccion.pedido!.carrito).toMatchObject([{ guionPropio: texto, angulos: [], cantidad: 1, clips: 3 }]);
});

test("recargar y volver atrás conservan el borrador", async ({ page }) => {
  await elegirTematicas(page, "Mundo tejido");
  await seguir(page);
  await llenarNegocio(page);
  await page.reload();
  await paso(page, "Cuéntanos de tu negocio");
  await expect(campo(page, "Qué ofreces")).toHaveValue("Envío gratis");
  await page.goBack();
  await paso(page, "Define el guion");
  await page.getByRole("button", { name: "Atrás" }).click();
  await expect(page.getByRole("checkbox", { name: "Mundo tejido" })).toBeChecked();
  // Sin el paso en la dirección también retoma, incluso con una consulta de ángulos en curso.
  await seguir(page);
  await seguir(page);
  await seguir(page);
  await page.route("**/api/consultas/*", (r) => r.fulfill({ json: { estado: "corriendo", resultado: null, error: null } }));
  await seguir(page);
  await expect(page.getByText("Pensando ángulos")).toBeVisible();
  await page.waitForResponse("**/api/consultas/*");
  await page.unroute("**/api/consultas/*");
  await page.goto("/v1");
  await paso(page, "Elige los ángulos");
  await expect(page.getByRole("checkbox", { name: "Por dentro" })).toBeVisible();
});

test("un pedido de ángulos fallido se puede repetir", async ({ page }) => {
  // El motor simulado falla mientras el texto lleve esta marca.
  await hastaAngulos(page, "Prisa [[fallo]]");
  await expect(page.getByRole("alert")).toContainText("fallo simulado");
  await page.getByRole("button", { name: "Negocio" }).click();
  await campo(page, "Qué problema tienen").fill("Prisa");
  await page.getByRole("button", { name: "Ángulos" }).click();
  await page.route("**/api/angulos", (r) => r.abort(), { times: 1 });
  await page.getByRole("button", { name: "Pedir ideas" }).click();
  await expect(page.getByRole("alert")).toContainText("No hay conexión");
  await page.getByRole("button", { name: "Intentar otra vez" }).click();
  await expect(page.getByRole("checkbox", { name: "Por dentro" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("si no se puede crear, avisa y conserva el pedido", async ({ page }) => {
  await page.route("**/api/videos", (r) => r.fulfill({ status: 400, json: { error: "Falta un dato" } }));
  await hastaAngulos(page);
  await page.getByRole("checkbox", { name: "Por dentro" }).check();
  await seguir(page);
  await page.getByRole("button", { name: "Crear 1 video" }).click();
  await expect(page.getByRole("alert")).toContainText("Falta un dato");
  await page.reload();
  await expect(page.getByRole("button", { name: "Crear 1 video" })).toBeVisible();
});

test("si se pierde la respuesta y se recarga, no se crea dos veces", async ({ page }) => {
  const enviados: { id: string; lote: string }[] = [];
  await page.route("**/api/videos", async (ruta) => {
    const r = await ruta.fetch();
    enviados.push({ id: ruta.request().postDataJSON().pedidoId, lote: (await r.json()).lote });
    if (enviados.length === 1) return ruta.abort();
    return ruta.fulfill({ response: r });
  });
  await hastaAngulos(page);
  await page.getByRole("checkbox", { name: "Por dentro" }).check();
  await seguir(page);
  await page.getByRole("button", { name: "Crear 1 video" }).click();
  await expect(page.getByRole("alert")).toContainText("No hay conexión");
  await page.reload();
  await page.getByRole("button", { name: "Crear 1 video" }).click();
  await expect(page).toHaveURL(/\/v1\/lote\/.+/);
  expect(enviados).toHaveLength(2);
  expect(enviados[1]).toEqual(enviados[0]);
  await page.request.post(`/api/videos/${(await (await page.request.get(`/api/videos?lote=${enviados[0]!.lote}`)).json()).videos[0].id}/cancelar`);
});

test("cambiar de producto pide revisar los ángulos elegidos", async ({ page }) => {
  await hastaAngulos(page);
  await page.getByRole("checkbox", { name: "Por dentro" }).check();
  await page.getByRole("button", { name: "Negocio" }).click();
  await campo(page, "Marca o producto").fill("Zapatos Rex");
  await page.getByRole("button", { name: "Ángulos", exact: true }).click();
  await expect(page.getByText("Cambiaste los datos de tu negocio.")).toBeVisible();
  await seguir(page);
  await expect(page.getByText("se pensaron para otros datos")).toBeVisible();
  await page.getByRole("button", { name: "Pedir ideas nuevas" }).click();
  await expect(page.getByText("Zapatos Rex").first()).toBeVisible();
  await expect(page.getByText("LicuaMás")).toHaveCount(0);
  await expect(page.getByText("Cambiaste los datos de tu negocio.")).toHaveCount(0);
});

test("con el servidor caído, el pedido de ángulos sigue en espera", async ({ page }) => {
  const caidas: string[] = [];
  await page.route("**/api/consultas/*", (r) => {
    caidas.push(r.request().url());
    return caidas.length % 2 ? r.abort() : r.fulfill({ status: 502, body: "caído" });
  });
  await hastaAngulos(page);
  await expect(page.getByText("sigue en espera")).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => caidas.length, { timeout: 25_000 }).toBeGreaterThan(5);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.unroute("**/api/consultas/*");
  await expect(page.getByRole("checkbox", { name: "Por dentro" })).toBeVisible({ timeout: 15_000 });
  expect(new Set(caidas).size).toBe(1);
});

test("un borrador guardado con datos rotos se abre igual", async ({ page }) => {
  await hastaAngulos(page);
  await page.getByRole("checkbox", { name: "Por dentro" }).check();
  await page.goto("/");
  await page.evaluate(() => {
    const clave = "studio.v1.borrador", b = JSON.parse(localStorage.getItem(clave)!);
    b.angulos.push(null, { id: "x", elegido: true });
    b.fotos = [null, {}];
    localStorage.setItem(clave, JSON.stringify(b));
  });
  await page.goto("/v1");
  await paso(page, "Elige los ángulos");
  await expect(page.getByRole("checkbox", { name: "Por dentro" })).toBeChecked();
});

test("un cambio que no salió deja ver el video, y los avisos se leen", async ({ page }) => {
  const { key } = await simularProduccion(page);
  const video = { id: "v1", lote: "lote-2", etapa: "montaje", videoKey: key, pedido: { brief: { marca: "LicuaMás" }, item: { tematica: "crochet", angulos: [] } } };
  let reintentado = false;
  await page.route("**/api/videos?lote=lote-2", (r) => r.fulfill({ json: { videos: [reintentado
    ? { ...video, estado: "completado", progreso: 1, avisos: [] }
    : { ...video, estado: "completado", progreso: 1, error: "El último cambio no se pudo hacer; el video anterior sigue disponible.", avisos: ["Escena 2: durará más."] }] } }));
  await page.route("**/api/videos/v1/reintentar", (r) => { reintentado = true; return r.fulfill({ json: { ...video, estado: "produciendo", etapa: "clips", progreso: 0.5 } }); });
  await page.route(/\/api\/videos\/v1\/reintentar\?estimar=1$/, (r) => r.fulfill({ json: { minimo: 1, maximo: 2, puedeCorregir: false, escenas: [], costo: { motores: [{ motor: "fal", nombre: "fal.ai", pedidos: { minimo: 1, maximo: 2 }, usd: { minimo: 0.4, maximo: 0.8 } }] } } }));
  await page.goto("/v1/lote/lote-2");
  await expect(page.locator("video")).toBeVisible();
  await expect(page.getByText("El último cambio no se pudo hacer")).toBeVisible();
  await expect(page.getByText("Un detalle para revisar")).toBeVisible();
  await expect(page.getByText("Escena 2: durará más.")).toBeVisible();
  await page.getByRole("button", { name: "Intentar otra vez" }).click();
  const dialogo = page.getByRole("dialog", { name: "¿Intentar otra vez este video?" });
  await expect(dialogo).toContainText("fal.ai: de US$ 0.40 a 0.80 aproximados, 1 a 2 pedidos.");
  expect(reintentado).toBe(false);
  await dialogo.getByRole("button", { name: "Intentar otra vez" }).click();
  await expect(dialogo).toHaveCount(0);
  await expect(page.getByText("El último cambio no se pudo hacer")).toHaveCount(0);
  await expect(page.locator("video")).toBeVisible();
});

test("cabe en un teléfono en todos los pasos", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  const cabe = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.goto("/v1");
  await paso(page, "Elige cómo contarlo");
  await cabe();
  await hastaAngulos(page);
  await page.getByRole("checkbox", { name: "Por dentro" }).check();
  await cabe();
  for (const n of ["Guion", "Negocio", "Duración y voz"]) { await page.getByRole("button", { name: n, exact: true }).click(); await cabe(); }
  await page.getByRole("button", { name: "Ángulos", exact: true }).click();
  await seguir(page);
  await paso(page, "Revisa tu pedido");
  await cabe();
});
