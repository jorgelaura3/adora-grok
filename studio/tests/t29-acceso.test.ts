import { afterEach, expect, it, vi } from "vitest";
import { appDePrueba } from "./helpers.ts";

const CLAVE = "una-clave-de-prueba";
type App = Awaited<ReturnType<typeof appDePrueba>>["app"];
const entrar = (app: App, clave: string, volver = "/", headers = {}) =>
  app.request("/entrar", { method: "POST", body: new URLSearchParams({ clave, volver }), headers });
const galleta = (r: Response) => r.headers.get("set-cookie")!.split(";")[0]!;
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it("sin contraseña configurada, en tu equipo se abre como siempre", async () => {
  const { app } = await appDePrueba();
  expect((await app.request("/api/engines")).status).toBe(200);
});

it("con contraseña no deja ver ni pedir nada, salvo la comprobación de salud", async () => {
  const { app, json } = await appDePrueba({ ESTUDIO_CLAVE: CLAVE });
  expect((await app.request("/api/health")).status).toBe(200);
  for (const ruta of ["/api/engines", "/api/modelos", "/api/files/x.mp4"]) expect((await app.request(ruta)).status, ruta).toBe(401);
  expect((await json("/api/videos", {})).status).toBe(401);
  expect((await app.request("/api/files/x.png", { method: "PUT", body: "x" })).status).toBe(401);
  const pagina = await app.request("/videos/v1?a=%22%3E%3Cscript%3E");
  expect(pagina.status).toBe(401);
  const texto = await pagina.text();
  expect(texto).toContain('type="password"');
  expect(texto).not.toContain("<script");
});

it("la contraseña correcta abre todo y vuelve a la página pedida", async () => {
  const { app } = await appDePrueba({ ESTUDIO_CLAVE: CLAVE });
  const r = await entrar(app, CLAVE, "/videos/v1?a=1", { "x-forwarded-proto": "https" });
  expect([r.status, r.headers.get("location")]).toEqual([303, "/videos/v1?a=1"]);
  expect(r.headers.get("set-cookie")).toMatch(/HttpOnly/);
  expect(r.headers.get("set-cookie")).toMatch(/Secure/);
  expect((await app.request("/api/engines", { headers: { cookie: galleta(r) } })).status).toBe(200);
  for (const fuera of ["https://otro.sitio/x", "//otro.sitio", "/\\otro.sitio", "http://estudio//otro.sitio"])
    expect((await entrar(app, CLAVE, fuera)).headers.get("location"), fuera).toMatch(/^\/(?![/\\])/);
});

it("no vale una sesión inventada, vencida ni de otra contraseña", async () => {
  const uno = await appDePrueba({ ESTUDIO_CLAVE: CLAVE }), otro = await appDePrueba({ ESTUDIO_CLAVE: "otra-clave-de-prueba" });
  const cookie = galleta(await entrar(uno.app, CLAVE));
  const pedir = async (app: App, c: string) => (await app.request("/api/engines", { headers: { cookie: c } })).status;
  expect(await pedir(otro.app, cookie)).toBe(401);
  expect(await pedir(uno.app, cookie.replace(/=\d+/, "=99999999999999"))).toBe(401);
  vi.useFakeTimers({ now: Date.now() + 31 * 86_400_000, toFake: ["Date"] });
  expect(await pedir(uno.app, cookie)).toBe(401);
});

it("tras 10 fallos hay que esperar un minuto; quien ya entró sigue", async () => {
  const { app } = await appDePrueba({ ESTUDIO_CLAVE: CLAVE });
  const cookie = galleta(await entrar(app, CLAVE));
  for (let i = 0; i < 10; i++) expect((await entrar(app, "mala")).status).toBe(401);
  expect((await entrar(app, CLAVE)).status).toBe(429);
  expect((await app.request("/api/engines", { headers: { cookie } })).status).toBe(200);
  vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ["Date"] });
  expect((await entrar(app, CLAVE)).status).toBe(303);
});

it.each([[{ RAILWAY_ENVIRONMENT_ID: "e" }], [{ RAILWAY_ENVIRONMENT_ID: "e", ESTUDIO_CLAVE: "corta" }], [{ ESTUDIO_CLAVE: "corta" }]])(
  "publicado sin contraseña, o con una corta, queda cerrado: %j", async (env) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { app } = await appDePrueba(env as Record<string, string>);
    expect((await app.request("/api/health")).status).toBe(200);
    expect((await app.request("/")).status).toBe(503);
    expect((await app.request("/api/engines")).status).toBe(503);
    expect((await entrar(app, "corta")).status).toBe(503);
  });

it("con las dos cosas configuradas, cada video se hace entero con Grok Bot o con Runware", async () => {
  const { app, json } = await appDePrueba({
    MOTOR: "modelos", RUNWARE_API_KEY: "x", GROK_BOT_WEBHOOK_URL: "https://bot.example/hook", GROK_BOT_SIGNING_SECRET: "x",
    R2_ACCOUNT_ID: "c", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET_NAME: "b",
  });
  const motores = (await (await app.request("/api/engines")).json()) as { id: string }[];
  expect(motores.find((m) => m.id === "modelos")).toMatchObject({ disponible: true, porDefecto: true, reparte: ["Runware"] });
  expect(motores.find((m) => m.id === "grokbot")).toMatchObject({ disponible: true, falta: null });
  const pedido = { brief: { marca: "X", queVende: "Y", publico: "Z", dolor: "D", oferta: "O" }, carrito: [{ tematica: "crochet" }] };
  const quien = async (motor?: string) => {
    const r = await json("/api/costos/videos", { ...pedido, motor });
    expect(r.status).toBe(200);
    return ((await r.json()) as { costo: { motores: { motor: string }[] } }).costo.motores.map((m) => m.motor);
  };
  expect(await quien("grokbot")).toEqual(["grokbot"]);
  expect(await quien("modelos")).toEqual(["runware"]);
  expect(await quien()).toEqual(["runware"]);
});
