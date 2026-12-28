import { agregarColumna } from "../access/recursos.ts";
import type { Modulo } from "../contracts.ts";
import { crearCola } from "./cola.ts";
import { crearLimites, type Limites } from "./limites.ts";

declare module "../contracts.ts" { interface Servicios { limites: Limites } }

const cierre = new WeakMap<object, AbortController>();

export default {
  name: "jobs",
  order: 1,
  schema: `
    CREATE TABLE IF NOT EXISTS trabajos (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE, type TEXT NOT NULL, group_id TEXT NOT NULL, key TEXT UNIQUE,
      payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pendiente',
      attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL,
      progress REAL NOT NULL DEFAULT 0, stage TEXT NOT NULL DEFAULT '',
      result TEXT, error TEXT, state TEXT,
      run_at INTEGER NOT NULL DEFAULT 0,
      por_dependencia INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS trabajos_estado ON trabajos (status, type);
    CREATE INDEX IF NOT EXISTS trabajos_grupo ON trabajos (group_id);
    CREATE TABLE IF NOT EXISTS trabajos_dependencias (
      trabajo_id TEXT NOT NULL, depende_de TEXT NOT NULL,
      PRIMARY KEY (trabajo_id, depende_de)
    ) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS trabajos_dependientes ON trabajos_dependencias (depende_de);
    CREATE TABLE IF NOT EXISTS limites_uso (clave TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS limites_uso_clave ON limites_uso (clave, at);
  `,
  setup(ctx) {
    // Vacío = administrador, como todo lo anterior a los invitados.
    agregarColumna(ctx.db, "trabajos", "persona", "TEXT NOT NULL DEFAULT ''");
    agregarColumna(ctx.db, "trabajos", "a_mano", "INTEGER NOT NULL DEFAULT 0");
    const fin = new AbortController();
    cierre.set(ctx, fin);
    ctx.queue = crearCola(ctx.db, { esperaMs: Number(ctx.config.env.JOBS_BACKOFF_MS || 2000) });
    ctx.services.limites = crearLimites(ctx.db, fin.signal);
  },
  close(ctx) { cierre.get(ctx)?.abort(); },
} satisfies Modulo;
