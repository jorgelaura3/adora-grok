import { html } from "hono/html";

/** Aparte de la web compilada: antes de entrar no se entrega nada del estudio. Con `pase`, la contraseña de invitado ya se aceptó y se pide el nombre. */
export const paginaEntrar = ({ volver, pase, error }: { volver: string; pase?: string; error?: string }) => html`<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Entrar · Adora AI</title>
<style>
:root { color-scheme: light dark; --bg: light-dark(#f7f6f2, #14161a); --panel: light-dark(#fff, #1d2026); --text: light-dark(#1c1e22, #f0efeb);
  --line: light-dark(#8a8d94, #767b86); --accent: light-dark(#0b6b57, #52c9ab); --on: light-dark(#fff, #0c1f1a); --danger: light-dark(#a8321f, #ff9a86); }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 20px; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, sans-serif; }
form { width: min(360px, 100%); display: grid; gap: 14px; padding: 24px; background: var(--panel); border: 1px solid var(--line); border-radius: 12px; }
h1 { font-size: 1.4rem; margin: 0; }
label { display: grid; gap: 4px; font-weight: 550; }
input, button { font: inherit; padding: 10px 12px; border-radius: 9px; border: 1px solid var(--line); width: 100%; }
input { background: var(--bg); color: var(--text); }
button { background: var(--accent); border-color: var(--accent); color: var(--on); cursor: pointer; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
p { margin: 0; } [role=alert] { color: var(--danger); }
</style>
</head>
<body>
<form method="post" action="/entrar">
<h1>Adora AI</h1>
<input type="hidden" name="volver" value="${volver}">
${pase ? html`<input type="hidden" name="pase" value="${pase}">
<p>¿Cómo te llamas? Tus videos quedan guardados con este nombre: usa siempre el mismo.</p>
<label>Tu nombre<input name="nombre" autocomplete="name" maxlength="60" required autofocus></label>`
    : html`<label>Contraseña<input type="password" name="clave" autocomplete="current-password" required autofocus></label>`}
${error ? html`<p role="alert">${error}</p>` : ""}
<button>Entrar</button>
</form>
</body>
</html>`;
