// Una contraseña para todo el estudio. Va antes que los demás módulos: lo que se registra después queda detrás.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";
import type { Modulo } from "../contracts.ts";
import { paginaEntrar } from "./pagina.ts";

const COOKIE = "adora_sesion";
const DIAS = 30;
const MIN_LETRAS = 12;
/** Fallos por minuto, entre todos los visitantes. Quien ya entró no se ve afectado. */
const MAX_FALLOS = 10;

const iguales = (a: string, b: string) => {
  const [x, y] = [a, b].map((t) => createHash("sha256").update(t).digest());
  return timingSafeEqual(x!, y!);
};
/** Solo rutas de este sitio. */
function rutaPropia(t: unknown): string {
  const u = typeof t === "string" ? URL.parse(t, "http://estudio") : null;
  return u?.origin === "http://estudio" && u.pathname !== "/entrar" ? u.pathname.replace(/^\/+/, "/") + u.search : "/";
}

export default {
  name: "access",
  order: -1,
  setup({ app, config: { env } }) {
    const clave = env.ESTUDIO_CLAVE?.trim() ?? "";
    // En Railway la dirección es pública: sin contraseña no se abre.
    const publicado = !!env.RAILWAY_ENVIRONMENT_ID;
    if (!clave && !publicado) return;
    const corta = clave.length < MIN_LETRAS;
    if (corta) console.error(`ESTUDIO_CLAVE debe tener al menos ${MIN_LETRAS} caracteres. El estudio queda cerrado hasta entonces.`);

    const firma = (vence: string) => createHmac("sha256", clave).update(`sesion|${vence}`).digest("base64url");
    const conSesion = (c: Context) => {
      const [vence = "", f = ""] = (getCookie(c, COOKIE) ?? "").split(".");
      return Number(vence) > Date.now() && iguales(f, firma(vence));
    };
    let fallos: number[] = [];

    app.use("*", async (c, next) => {
      if (c.req.path === "/api/health") return next();
      if (corta) return c.text(`El estudio está cerrado: falta una ESTUDIO_CLAVE de al menos ${MIN_LETRAS} caracteres.`, 503);
      if (conSesion(c) || (c.req.method === "POST" && c.req.path === "/entrar")) return next();
      c.header("Cache-Control", "no-store");
      if (c.req.path.startsWith("/api/")) return c.json({ error: "Tu sesión terminó. Recarga la página y escribe la contraseña." }, 401);
      return c.html(paginaEntrar(c.req.path + new URL(c.req.url).search), 401);
    });
    app.post("/entrar", bodyLimit({ maxSize: 8192 }), async (c) => {
      const cuerpo = await c.req.parseBody(), volver = rutaPropia(cuerpo.volver), ahora = Date.now();
      c.header("Cache-Control", "no-store");
      fallos = fallos.filter((t) => t > ahora - 60_000);
      if (fallos.length >= MAX_FALLOS) return c.html(paginaEntrar(volver, "Demasiados intentos. Espera un minuto."), 429);
      if (typeof cuerpo.clave !== "string" || !iguales(cuerpo.clave.trim(), clave)) {
        fallos.push(ahora);
        return c.html(paginaEntrar(volver, "Esa no es la contraseña."), 401);
      }
      const vence = String(ahora + DIAS * 86_400_000);
      setCookie(c, COOKIE, `${vence}.${firma(vence)}`, {
        httpOnly: true, sameSite: "Lax", path: "/", maxAge: DIAS * 86_400,
        secure: publicado || c.req.header("x-forwarded-proto") === "https",
      });
      return c.redirect(volver, 303);
    });
  },
} satisfies Modulo;
