// Cuánto gastó cada persona, para cobrarle después; cada invitado ve lo suyo. No pone límites.
import { z } from "zod";
import { quien } from "../access/sesion.ts";
import type { Modulo } from "../contracts.ts";
import type { Gasto, GastoDetalle, GastoPersona } from "./tipos.ts";

const Fecha = z.iso.datetime().optional();
/** El mes lo calcula la pantalla, con la hora de quien mira. */
const Periodo = z.object({ desde: Fecha, hasta: Fecha });
interface Fila { persona: string; grupo: string; tipo: GastoDetalle["tipo"]; titulo: string | null; dueno: string | null; ultimo: string; cobrado: number; estimado: number; sinPrecio: number; existe: number }

const redondo = (n: number) => Math.round(n * 1e4) / 1e4;
const sumar = (g: Gasto[]): Gasto => {
  const de = (k: keyof Gasto) => redondo(g.reduce((s, x) => s + x[k], 0));
  return { usd: de("usd"), cobrado: de("cobrado"), estimado: de("estimado"), sinPrecio: de("sinPrecio") };
};

export default {
  name: "gasto",
  order: 50,
  setup(ctx) {
    // Lo creado antes de los invitados es del administrador: se anota para que tenga nombre en la cuenta, aunque después se borre.
    ctx.db.exec(`INSERT OR IGNORE INTO recursos (id, persona, tipo, titulo, creado)
        SELECT id, '', 'video', COALESCE(json_extract(pedido, '$.brief.marca'), ''), creado FROM videos
      UNION ALL SELECT p.id, '', 'proyecto', COALESCE(json_extract(s.contenido, '$.datos.brief.marca'), ''), p.creado FROM proyectos p JOIN proyectos_pasos s ON s.proyecto_id = p.id AND s.paso = 'datos'
      UNION ALL SELECT 'avatar-' || id, '', 'persona', COALESCE(NULLIF(json_extract(pedido, '$.nombre'), ''), 'Persona sin nombre'), created_at FROM avatares
      UNION ALL SELECT DISTINCT group_id, '', 'analisis', 'Análisis de un anuncio', MIN(created_at) FROM trabajos WHERE type = 'referencia.analisis' GROUP BY group_id`);
    const q = {
      filas: ctx.db.prepare(`SELECT u.persona, u.grupo, r.tipo, r.titulo, r.persona AS dueno, MAX(u.creado) AS ultimo,
          COALESCE(SUM(u.cobrado), 0) AS cobrado, COALESCE(SUM(CASE WHEN u.cobrado IS NULL THEN u.usd END), 0) AS estimado,
          SUM(u.cobrado IS NULL AND u.usd IS NULL) AS sinPrecio,
          EXISTS (SELECT 1 FROM videos WHERE id = u.grupo) OR EXISTS (SELECT 1 FROM proyectos WHERE id = u.grupo) AS existe
        FROM usos_motor u LEFT JOIN recursos r ON r.id = u.grupo
        WHERE u.creado >= :desde AND u.creado < :hasta AND (:persona IS NULL OR u.persona = :persona) GROUP BY u.persona, u.grupo ORDER BY ultimo DESC`),
      videos: ctx.db.prepare("SELECT persona, COUNT(*) AS n FROM recursos WHERE tipo IN ('video', 'proyecto') AND creado >= :desde AND creado < :hasta AND (:persona IS NULL OR persona = :persona) GROUP BY persona"),
    };

    /** Sin `persona`, las de todos. */
    function cuentas({ desde = "", hasta = "9" }: z.output<typeof Periodo>, persona: string | null = null): GastoPersona[] {
      const { nombreDe } = ctx.services.recursos;
      const videos = new Map((q.videos.all({ desde, hasta, persona }) as { persona: string; n: number }[]).map((f) => [f.persona, f.n]));
      const porPersona = new Map<string, GastoDetalle[]>([...videos.keys()].map((p) => [p, []]));
      for (const f of q.filas.all({ desde, hasta, persona }) as unknown as Fila[]) {
        const lista = porPersona.get(f.persona) ?? [];
        porPersona.set(f.persona, lista);
        const gasto = { usd: redondo(f.cobrado + f.estimado), cobrado: redondo(f.cobrado), estimado: redondo(f.estimado), sinPrecio: f.sinPrecio };
        const suelto = f.tipo === "consulta" || f.tipo === "muestra" || f.tipo === null;
        const juntas = suelto && lista.find((d) => d.tipo === f.tipo);
        if (juntas) Object.assign(juntas, sumar([juntas, gasto]));
        else lista.push({
          id: suelto ? "" : f.grupo, tipo: f.tipo, titulo: f.titulo ?? "Otros pedidos", ultimo: f.ultimo, ...gasto,
          ...((f.tipo === "video" || f.tipo === "proyecto") && !f.existe && { borrado: true as const }),
          ...(persona === null && f.dueno !== null && f.dueno !== f.persona && { de: nombreDe(f.dueno) }),
        });
      }
      return [...porPersona].map(([id, detalle]) => ({ id, nombre: nombreDe(id), videos: videos.get(id) ?? 0, ...sumar(detalle), detalle }));
    }
    ctx.app.get("/api/gasto", (c) => {
      const personas = cuentas(Periodo.parse(c.req.query()));
      // Primero los invitados: son a quienes se les cobra.
      return c.json({ personas: personas.sort((a, b) => Number(!a.id) - Number(!b.id) || b.usd - a.usd || a.nombre.localeCompare(b.nombre)) });
    });
    ctx.app.get("/api/mi-uso", (c) => {
      const { id, nombre } = quien();
      const [suya] = cuentas(Periodo.parse(c.req.query()), id);
      return c.json(suya ?? { id, nombre, videos: 0, ...sumar([]), detalle: [] } satisfies GastoPersona);
    });
  },
} satisfies Modulo;
