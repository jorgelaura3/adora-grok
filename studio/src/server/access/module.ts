// Las dos contraseñas del estudio: la de administrador y la de invitado. Va antes que los demás módulos: lo que se registra después queda detrás.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Modulo } from "../contracts.ts";
import { crearLimpieza, recursoDe, soloAdministrador } from "./invitado.ts";
import { paginaEntrar } from "./pagina.ts";
import { crearRecursos, ESQUEMA } from "./recursos.ts";
import { como, invitado, personaDe, quien, type Persona, type VistaSesion } from "./sesion.ts";

const COOKIE = "adora_sesion";
const DIAS = 30;
const MIN_LETRAS = 12;
/** Fallos por minuto, entre todos los visitantes. Quien ya entró no se ve afectado. */
const MAX_FALLOS = 10;
/** Lo que se espera el nombre de un invitado después de su contraseña. */
const PASE_MS = 15 * 60_000;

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
  schema: ESQUEMA,
  setup(ctx) {
    const { app, db, config: { env } } = ctx;
    const recursos = (ctx.services.recursos = crearRecursos(db));
    const clave = env.ESTUDIO_CLAVE?.trim() ?? "", deInvitado = env.ESTUDIO_CLAVE_INVITADO?.trim() ?? "";
    // En Railway la dirección es pública: sin contraseña no se abre. Con solo la de invitado tampoco: alguien quiso cerrarlo.
    const publicado = !!env.RAILWAY_ENVIRONMENT_ID, conClave = !!clave || !!deInvitado || publicado;
    const rutaSesion = () => app.get("/api/sesion", (c) => { const { modo, nombre } = quien(); return c.json({ modo, nombre, salir: conClave } satisfies VistaSesion); });
    if (!conClave) return void rutaSesion();

    const corta = clave.length < MIN_LETRAS;
    if (corta) console.error(`ESTUDIO_CLAVE debe tener al menos ${MIN_LETRAS} caracteres. El estudio queda cerrado hasta entonces.`);
    const cerrado = !deInvitado ? "" : deInvitado.length < MIN_LETRAS ? `debe tener al menos ${MIN_LETRAS} caracteres` : iguales(deInvitado, clave) ? "no puede ser igual a ESTUDIO_CLAVE" : "";
    if (cerrado) console.error(`ESTUDIO_CLAVE_INVITADO ${cerrado}. El modo invitado queda cerrado hasta entonces.`);
    const conInvitados = !!deInvitado && !cerrado;

    // Las de invitado dependen de las dos contraseñas: cambiar cualquiera las cierra, y conocer la suya no basta para inventarlas.
    const firmar = (texto: string) => createHmac("sha256", clave).update(texto).digest("base64url");
    const firma = (vence: string, nombre: string) => firmar(nombre ? `invitado|${deInvitado}|${vence}|${nombre}` : `administrador|${vence}`);
    const pase = (vence: string) => firmar(`pase|${deInvitado}|${vence}`);
    const vigente = (vence: string) => Number(vence) > Date.now();
    const sesion = (c: Context): Persona | null => {
      const [vence = "", nombre = "", f = ""] = (getCookie(c, COOKIE) ?? "").split(".");
      if (!vigente(vence) || !iguales(f, firma(vence, nombre))) return null;
      return nombre ? (conInvitados ? invitado(Buffer.from(nombre, "base64url").toString()) : null) : personaDe("");
    };
    let fallos: number[] = [];
    const limpiar = crearLimpieza(ctx);

    app.use("*", async (c, next) => {
      const { path, method } = c.req;
      if (path === "/api/health") return next();
      if (corta) return c.text(`El estudio está cerrado: falta una ESTUDIO_CLAVE de al menos ${MIN_LETRAS} caracteres.`, 503);
      const p = sesion(c);
      if (!p) {
        if (method === "POST" && (path === "/entrar" || path === "/salir")) return next();
        c.header("Cache-Control", "no-store");
        if (path.startsWith("/api/")) return c.json({ error: "Tu sesión terminó. Recarga la página y escribe la contraseña." }, 401);
        return c.html(paginaEntrar({ volver: path + new URL(c.req.url).search }), 401);
      }
      if (p.modo === "administrador" || !path.startsWith("/api/")) return como(p, next);
      if (soloAdministrador(method, path)) return c.json({ error: "Esta parte es solo para quien administra el estudio." }, 403);
      return como(p, async () => {
        const recurso = recursoDe(ctx, path);
        if (recurso !== undefined && !recursos.esVisible(recurso)) return c.json({ error: "No existe, o no es tuyo." }, 404);
        await next();
        await limpiar(c);
      });
    });
    rutaSesion();
    app.post("/entrar", bodyLimit({ maxSize: 8192 }), async (c) => {
      const cuerpo = await c.req.parseBody(), volver = rutaPropia(cuerpo.volver), ahora = Date.now();
      c.header("Cache-Control", "no-store");
      const abrir = (nombre: string) => {
        const vence = String(ahora + DIAS * 86_400_000), n = Buffer.from(nombre).toString("base64url");
        setCookie(c, COOKIE, `${vence}.${n}.${firma(vence, n)}`, {
          httpOnly: true, sameSite: "Lax", path: "/", maxAge: DIAS * 86_400,
          secure: publicado || c.req.header("x-forwarded-proto") === "https",
        });
        return c.redirect(volver, 303);
      };
      const nuevoPase = () => { const v = String(ahora + PASE_MS); return `${v}.${pase(v)}`; };

      // Segundo paso: la contraseña de invitado ya se comprobó y falta el nombre.
      if (conInvitados && typeof cuerpo.pase === "string") {
        const [vence = "", f = ""] = cuerpo.pase.split(".");
        if (!vigente(vence) || !iguales(f, pase(vence))) return c.html(paginaEntrar({ volver, error: "Pasó mucho tiempo. Escribe otra vez la contraseña." }), 401);
        const p = invitado(cuerpo.nombre);
        if (!p) return c.html(paginaEntrar({ volver, pase: nuevoPase(), error: "Escribe tu nombre, de 2 a 60 letras." }), 400);
        recursos.conocer(p);
        return abrir(p.nombre);
      }

      fallos = fallos.filter((t) => t > ahora - 60_000);
      if (fallos.length >= MAX_FALLOS) return c.html(paginaEntrar({ volver, error: "Demasiados intentos. Espera un minuto." }), 429);
      const escrita = typeof cuerpo.clave === "string" ? cuerpo.clave.trim() : "";
      if (iguales(escrita, clave)) return abrir("");
      if (conInvitados && iguales(escrita, deInvitado)) return c.html(paginaEntrar({ volver, pase: nuevoPase() }));
      fallos.push(ahora);
      return c.html(paginaEntrar({ volver, error: "Esa no es la contraseña." }), 401);
    });
    app.post("/salir", (c) => { deleteCookie(c, COOKIE, { path: "/" }); return c.redirect("/", 303); });
  },
} satisfies Modulo;
