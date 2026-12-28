// Guarda qué se pidió y qué se eligió; el avance y los resultados se leen de la cola.
import { randomUUID } from "node:crypto";
import { HTTPException } from "hono/http-exception";
import type { Ctx, Trabajo } from "../../contracts.ts";
import { comprobarMotor } from "../../engines/registry.ts";
import { edadPedida } from "./adultos.ts";
import { pedidoOpcion, POR_RONDA } from "./prompts.ts";
import {
  PedidoAvatar, PedidoOtras, type Avatar, type Avatares, type CargaReferencias, type CargaRonda,
  type ResultadoReferencias, type ResultadoRonda,
} from "./tipos.ts";

export const TIPO_RONDA = "avatar.ronda";
export const TIPO_REFERENCIAS = "avatar.referencias";
export const grupoDe = (id: string) => `avatar-${id}`;

export const ESQUEMA = `CREATE TABLE IF NOT EXISTS avatares (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE, pedido TEXT NOT NULL,
  consentimiento_en TEXT, elegida INTEGER, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS avatar_imagenes (trabajo_id TEXT PRIMARY KEY, estado TEXT NOT NULL);`;

const nombreDe = (p: PedidoAvatar) => p.nombre || p.descripcion.slice(0, 60) || "Persona sin nombre";
const activo = (t?: Trabajo) => t?.status === "pendiente" || t?.status === "corriendo";
const detenido = (t?: Trabajo) => t?.status === "fallido" || t?.status === "cancelado";
const errorDe = (t: Trabajo) => (detenido(t) ? t.error : (t.result as { error?: string } | null)?.error ?? null);
const error = (status: 400 | 404 | 409, message: string) => new HTTPException(status, { message });

export function crearAvatares(ctx: Ctx): Avatares {
  const { db, queue } = ctx;
  const q = {
    crear: db.prepare("INSERT INTO avatares (id, pedido, consentimiento_en, created_at) VALUES (?, ?, ?, ?)"),
    uno: db.prepare("SELECT * FROM avatares WHERE id = ?"),
    elegidos: db.prepare("SELECT id FROM avatares WHERE elegida IS NOT NULL ORDER BY seq DESC"),
    elegir: db.prepare("UPDATE avatares SET elegida = ? WHERE id = ?"),
  };

  function atomico<T>(fn: () => T): T {
    db.exec("SAVEPOINT avatares");
    try {
      const r = fn();
      db.exec("RELEASE avatares");
      return r;
    } catch (e) {
      db.exec("ROLLBACK TO avatares; RELEASE avatares");
      throw e;
    }
  }

  /** Con `opcion` se mira esa en vez de la última elegida. */
  function leer(id: string, opcion?: number) {
    const f = q.uno.get(id);
    if (!f) throw error(404, "No existe esa persona");
    const trabajos = queue.group(grupoDe(id));
    const pedido = JSON.parse(f.pedido as string) as PedidoAvatar;
    let elegida = opcion ?? (f.elegida as number | null);
    const preparaciones = trabajos.filter((t) => t.type === TIPO_REFERENCIAS) as Trabajo<CargaReferencias, ResultadoReferencias>[];
    const rondas = trabajos.filter((t) => t.type === TIPO_RONDA) as Trabajo<CargaRonda, ResultadoRonda>[];
    let preparacion = preparaciones.find((t) => t.payload.opcion.numero === elegida);
    if (!preparacion) elegida = null;
    // Una elección que no salió bien deja de contar cuando después se piden otras opciones.
    if (preparacion && !activo(preparacion) && !preparacion.result?.keys.length && rondas.at(-1)!.updatedAt > preparacion.updatedAt) {
      preparacion = undefined;
      elegida = null;
    }
    return {
      pedido, elegida, consentimientoEn: f.consentimiento_en as string | null, creadoEn: f.created_at as string,
      rondas, preparaciones, preparacion,
    };
  }

  function ver(id: string, opcion?: number): Avatar {
    const { pedido, elegida, consentimientoEn, creadoEn, rondas: trabajos, preparacion } = leer(id, opcion);
    const ultima = trabajos.at(-1)!;
    const conOpciones = trabajos.findLast((t) => t.result?.opciones.length);
    const actual = preparacion && !activo(ultima) ? preparacion : ultima;
    const estado = activo(ultima) ? "creando" : activo(preparacion) ? "preparando" : preparacion?.result?.keys.length ? "listo"
      : preparacion || !conOpciones ? "fallido" : "opciones";
    const elegidaVista = trabajos.flatMap((t) => t.result?.opciones ?? []).find((o) => o.numero === elegida);
    return {
      id, etiqueta: pedido.etiqueta, estado, elegida, consentimientoEn, creadoEn,
      nombre: nombreDe(pedido),
      origen: pedido.fotosPropias.length ? "propias" : pedido.fotoInspiracion ? "inspiracion" : "descripcion",
      etapa: activo(actual) ? actual.stage : "", progreso: activo(actual) ? actual.progress : 1,
      // Entre intentos la cola guarda el último error; aquí solo interesa el definitivo.
      error: errorDe(actual),
      avisos: [...trabajos, ...(preparacion ? [preparacion] : [])].flatMap((t) => t.result?.avisos ?? []),
      rondas: trabajos.map((t, i) => ({
        numero: i + 1, nota: t.payload.nota, estado: activo(t) ? "creando" : t.result?.opciones.length ? "lista" : "fallida",
        error: errorDe(t), opciones: t.result?.opciones ?? [],
      })),
      recomendada: conOpciones?.result?.opciones.find((o) => o.recomendada)?.numero ?? null,
      descripcion: preparacion?.result?.descripcion ?? elegidaVista?.descripcion ?? pedido.descripcion,
      referencias: (preparacion?.result?.keys ?? []).map((key) => ({ role: "person", key, label: pedido.etiqueta })),
    };
  }

  function encolarRonda(id: string, numero: number, carga: Omit<CargaRonda, "primera">) {
    const payload: CargaRonda = { ...carga, primera: (numero - 1) * POR_RONDA + 1 };
    return { jobId: queue.enqueue({ type: TIPO_RONDA, groupId: grupoDe(id), key: `avatar:${id}:ronda:${numero}`, payload }).id };
  }

  async function exigirFotos(keys: string[]) {
    for (const key of keys) {
      const info = await ctx.storage.head(key).catch(() => null);
      if (!info) throw error(400, `No se encontró la foto ${key}. Súbela otra vez`);
      if (!info.contentType.startsWith("image/")) throw error(400, `El archivo ${key} no es una imagen`);
    }
  }

  const servicio: Avatares = {
    async crear(entrada) {
      const pedido = PedidoAvatar.parse(entrada);
      const { motor } = pedido, carga = { pedido, nota: "", notas: [], anteriores: [] };
      if (motor) try {
        comprobarMotor(ctx.engines, ["image", "text"], motor);
        ctx.services.costos.calcular([{ motor, pedido: pedidoOpcion({ ...carga, primera: 1 }, 0), minimo: POR_RONDA, maximo: POR_RONDA }]);
      } catch (e) { throw error(400, (e as Error).message); }
      await exigirFotos([...pedido.fotosPropias, ...(pedido.fotoInspiracion ? [pedido.fotoInspiracion] : [])]);
      const id = randomUUID();
      const ahora = new Date().toISOString();
      return atomico(() => {
        ctx.services.recursos.anotar(grupoDe(id), "persona", nombreDe(pedido));
        q.crear.run(id, JSON.stringify(pedido), pedido.fotosPropias.length ? ahora : null, ahora);
        return { id, ...encolarRonda(id, 1, carga) };
      });
    },
    obtener: ver,
    otras(id, texto = "") {
      const { nota } = PedidoOtras.parse({ nota: texto });
      const { pedido, rondas, preparacion } = leer(id);
      if (activo(rondas.at(-1))) throw error(409, "Todavía se están creando opciones");
      if (activo(preparacion)) throw error(409, "Todavía se está preparando a la persona elegida");
      const anteriores = rondas.flatMap((t) => t.result?.opciones ?? [])
        .map((o) => ({ opcion: o.numero, descripcion: o.descripcion }));
      return encolarRonda(id, rondas.length + 1, { pedido, nota, notas: [...rondas.at(-1)!.payload.notas, nota].filter(Boolean), anteriores });
    },
    elegir(id, numero) {
      const { pedido, rondas, preparaciones } = leer(id);
      if (activo(rondas.at(-1))) throw error(409, "Todavía se están creando opciones");
      if (preparaciones.some((t) => activo(t) && t.payload.opcion.numero !== numero)) throw error(409, "Todavía se está preparando a la persona elegida");
      const ronda = rondas.find((t) => t.result?.opciones.some((o) => o.numero === numero));
      const opcion = ronda?.result?.opciones.find((o) => o.numero === numero);
      if (!ronda || !opcion) {
        if (!(numero >= 1 && numero <= rondas.length * POR_RONDA)) throw error(400, `No existe la opción ${numero}`);
        const descarte = rondas.flatMap((t) => t.result?.descartadas ?? []).find((d) => d.numero === numero);
        throw error(409, `La opción ${numero} no se puede elegir porque ${descarte?.motivo ?? "no llegó a revisarse"}`);
      }
      const veredicto = preparaciones.find((t) => t.payload.opcion.numero === numero)?.result?.error;
      if (veredicto) throw error(409, veredicto);
      const payload: CargaReferencias = { pedido, opcion, edad: edadPedida(pedido.descripcion, ronda.payload.notas) };
      return atomico(() => {
        q.elegir.run(numero, id);
        const t = queue.enqueue({ type: TIPO_REFERENCIAS, groupId: grupoDe(id), key: `avatar:${id}:referencias:${numero}`, payload });
        if (detenido(t)) queue.retry(t.id);
        return { jobId: t.id };
      });
    },
    reintentar(id, opcion) {
      const { rondas, preparacion } = leer(id, opcion);
      const posibles = [rondas.at(-1), preparacion].filter((t) => !!t);
      if (posibles.some(activo)) throw error(409, "Todavía se está trabajando en esta persona");
      const [ultimo] = posibles.filter(detenido).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      if (!ultimo) throw error(409, "No hay nada que reintentar. Pide otras opciones o elige una");
      queue.retry(ultimo.id);
      return { jobId: ultimo.id };
    },
    listar: () => q.elegidos.all().filter((f) => ctx.services.recursos.esVisible(grupoDe(f.id as string))).map((f) => ver(f.id as string)).filter((a) => a.referencias.length)
      .map(({ id, nombre, etiqueta, origen, descripcion, referencias, creadoEn, elegida }) => ({ id, nombre, etiqueta, origen, descripcion, referencias, creadoEn, elegida: elegida!, pedidoPor: ctx.services.recursos.pedidoPor(grupoDe(id)) })),
    persona(id, label, opcion) {
      const a = ver(id, opcion);
      if (!a.referencias.length) throw error(409, "Esta persona aún no está lista: elige una opción y espera sus referencias");
      return { label: label ?? a.etiqueta, descripcion: a.descripcion, keys: a.referencias.map((r) => r.key) };
    },
    personas(ids, opciones = []) {
      if (ids.length < 1 || ids.length > 2) throw error(400, "Un video admite una o dos personas");
      if (ids[0] === ids[1]) throw error(400, "Elige dos personas distintas");
      return ids.map((id, i) => servicio.persona(id, "AB"[i], opciones[i]));
    },
    referencias(id, label) {
      const p = servicio.persona(id, label);
      return p.keys.map((key) => ({ role: "person", key, label: p.label }));
    },
  };
  return servicio;
}
