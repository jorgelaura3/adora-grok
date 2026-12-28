// Cola en un solo proceso sobre SQLite. La base manda; en memoria solo están las ejecuciones en curso.
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { como, personaDe, quien } from "../access/sesion.ts";
import { Detencion, ErrorDefinitivo, sigueEnMarcha, type Cola, type ContextoTrabajo, type Trabajo } from "../contracts.ts";

const ESPERA_MAXIMA = 60_000;
const ESPERA_AL_PARAR = 5_000;

type Manejador = Parameters<Cola["register"]>[1];
interface Ejecucion { type: string; groupId: string; control: AbortController; cancelada: boolean; fin: Promise<void> }
interface EsperaGrupo { revisar(): void; rechazar(e: Error): void }

const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e)) || "Error desconocido";
const json = (v: unknown) => JSON.stringify(v) ?? "null";

function aTrabajo(f: Record<string, any>): Trabajo {
  return {
    id: f.id, type: f.type, groupId: f.group_id, payload: JSON.parse(f.payload),
    status: f.status, attempts: f.attempts, maxAttempts: f.max_attempts,
    progress: f.progress, stage: f.stage,
    result: f.result === null ? null : JSON.parse(f.result), error: f.error,
    state: f.state === null ? null : JSON.parse(f.state),
    createdAt: f.created_at, updatedAt: f.updated_at,
  };
}

export function crearCola(db: DatabaseSync, { esperaMs }: { esperaMs: number }): Cola {
  const manejadores = new Map<string, { handler: Manejador; concurrency: number }>();
  const activas = new Map<string, Ejecucion>();
  const enCurso = new AsyncLocalStorage<Ejecucion>();
  const esperas = new Set<EsperaGrupo>();
  let encendida = false;
  let inmediato: NodeJS.Immediate | undefined;
  let reloj: NodeJS.Timeout | undefined;

  const q = {
    porId: db.prepare("SELECT * FROM trabajos WHERE id = ?"),
    porClave: db.prepare("SELECT * FROM trabajos WHERE key = ?"),
    porGrupo: db.prepare("SELECT * FROM trabajos WHERE group_id = ? ORDER BY seq"),
    abiertos: db.prepare("SELECT id FROM trabajos WHERE group_id = ? AND status IN ('pendiente','corriendo')"),
    crear: db.prepare(`INSERT INTO trabajos (id, type, group_id, key, payload, max_attempts, created_at, updated_at, persona, a_mano)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    depender: db.prepare("INSERT OR IGNORE INTO trabajos_dependencias VALUES (?, ?)"),
    dependenciaRota: db.prepare(`SELECT t.* FROM trabajos_dependencias d JOIN trabajos t ON t.id = d.depende_de
      WHERE d.trabajo_id = ? AND t.status IN ('fallido','cancelado') ORDER BY t.seq LIMIT 1`),
    dependientes: db.prepare(`SELECT t.id, t.status, t.por_dependencia FROM trabajos_dependencias d
      JOIN trabajos t ON t.id = d.trabajo_id WHERE d.depende_de = ? ORDER BY t.seq`),
    tiposPendientes: db.prepare("SELECT DISTINCT type FROM trabajos WHERE status = 'pendiente' AND NOT a_mano"),
    pendientesDeTipo: db.prepare("SELECT id FROM trabajos WHERE status = 'pendiente' AND type = ?"),
    ejecutables: db.prepare(`SELECT id FROM trabajos t WHERE status = 'pendiente' AND NOT a_mano AND type = ? AND run_at <= ?
      AND NOT EXISTS (SELECT 1 FROM trabajos_dependencias d JOIN trabajos p ON p.id = d.depende_de
        WHERE d.trabajo_id = t.id AND p.status <> 'listo') ORDER BY seq LIMIT ?`),
    proximo: db.prepare("SELECT MIN(run_at) AS at FROM trabajos WHERE status = 'pendiente' AND run_at > ?"),
    empezar: db.prepare("UPDATE trabajos SET status = 'corriendo', attempts = attempts + 1, updated_at = ? WHERE id = ?"),
    completar: db.prepare("UPDATE trabajos SET status = 'listo', progress = 1, result = 'null', updated_at = ? WHERE id = ? AND a_mano AND status = 'pendiente'"),
    terminar: db.prepare(`UPDATE trabajos SET status = 'listo', progress = 1, result = ?, error = NULL, updated_at = ? WHERE id = ?`),
    repetir: db.prepare(`UPDATE trabajos SET status = 'pendiente', run_at = ?, error = ?,
      progress = 0, stage = '', updated_at = ? WHERE id = ?`),
    fallar: db.prepare("UPDATE trabajos SET status = 'fallido', error = ?, state = CASE WHEN ? THEN state END, updated_at = ? WHERE id = ?"),
    cancelar: db.prepare("UPDATE trabajos SET status = 'cancelado', error = ?, por_dependencia = ?, updated_at = ? WHERE id = ?"),
    reiniciar: db.prepare(`UPDATE trabajos SET status = 'pendiente', attempts = 0, run_at = 0, error = NULL,
      por_dependencia = 0, progress = 0, stage = '', updated_at = ?, persona = ? WHERE id = ?`),
    // Una caída sí gasta intento: un trabajo que tumba el proceso no debe repetirse sin fin.
    agotados: db.prepare("SELECT id FROM trabajos WHERE status = 'corriendo' AND attempts >= max_attempts"),
    recuperar: db.prepare("UPDATE trabajos SET status = 'pendiente', run_at = 0, updated_at = ? WHERE status = 'corriendo'"),
    pausar: db.prepare(`UPDATE trabajos SET status = 'pendiente', attempts = MAX(attempts - 1, 0), run_at = 0,
      updated_at = ? WHERE id = ? AND status = 'corriendo'`),
    progreso: db.prepare("UPDATE trabajos SET progress = ?, stage = COALESCE(?, stage), updated_at = ? WHERE id = ?"),
    guardar: db.prepare("UPDATE trabajos SET state = ?, updated_at = ? WHERE id = ?"),
  };
  const ahora = () => new Date().toISOString();

  /** SAVEPOINT y no BEGIN: quien encola puede tener ya una transacción abierta. */
  function atomico<T>(fn: () => T): T {
    db.exec("SAVEPOINT cola");
    try {
      const r = fn();
      db.exec("RELEASE cola");
      return r;
    } catch (e) {
      db.exec("ROLLBACK TO cola; RELEASE cola");
      throw e;
    }
  }

  /** Cancela el trabajo si alguna dependencia ya no puede terminar. */
  function cancelarSiRota(id: string): boolean {
    const rota = q.dependenciaRota.get(id);
    if (!rota) return false;
    const motivo = rota.status === "fallido" ? "falló" : "se canceló";
    q.cancelar.run(`Cancelado porque ${motivo} un paso anterior (${rota.type}): ${rota.error}`, 1, ahora(), id);
    return true;
  }
  function arrastrar(id: string) {
    for (const d of q.dependientes.all(id))
      if (d.status === "pendiente" && cancelarSiRota(d.id as string)) arrastrar(d.id as string);
  }
  function fallar(id: string, error: string, conservar = false) {
    atomico(() => { q.fallar.run(error, conservar ? 1 : 0, ahora(), id); arrastrar(id); });
  }
  /** Lo que se gaste desde aquí es de quien lo vuelve a pedir. */
  function reiniciar(id: string) {
    q.reiniciar.run(ahora(), quien().id, id);
    if (cancelarSiRota(id)) return;
    for (const d of q.dependientes.all(id))
      if (d.status === "cancelado" && d.por_dependencia) reiniciar(d.id as string);
  }

  function despertar() {
    if (encendida) inmediato ??= setImmediate(repartir);
  }
  function avisar() {
    for (const e of [...esperas]) e.revisar();
  }

  function repartir() {
    inmediato = undefined;
    clearTimeout(reloj);
    // Una sola hora para ambas consultas: si no, un reintento que vence entre medias se pierde.
    const t = Date.now();
    for (const { type } of q.tiposPendientes.all() as { type: string }[]) {
      const m = manejadores.get(type);
      if (!m) {
        for (const { id } of q.pendientesDeTipo.all(type)) fallar(id as string, `No hay quien ejecute trabajos de tipo "${type}"`);
        continue;
      }
      let ocupados = 0;
      for (const e of activas.values()) if (e.type === type) ocupados++;
      if (ocupados >= m.concurrency) continue;
      for (const { id } of q.ejecutables.all(type, t, m.concurrency - ocupados))
        // Cancelado y reintentado mientras su ejecución anterior aún se cierra: espera a que salga.
        if (!activas.has(id as string)) ejecutar(id as string, m.handler);
    }
    avisar();
    const at = q.proximo.get(t)!.at as number | null;
    if (at !== null) reloj = setTimeout(despertar, Math.max(1, at - Date.now()));
  }

  function ejecutar(id: string, handler: Manejador) {
    q.empezar.run(ahora(), id);
    const fila = q.porId.get(id)!, job = aTrabajo(fila);
    const control = new AbortController();
    const ej: Ejecucion = { type: job.type, groupId: job.groupId, control, cancelada: false, fin: Promise.resolve() };
    activas.set(id, ej);
    const vigente = () => activas.get(id) === ej;
    const ctx: ContextoTrabajo = {
      job, signal: control.signal,
      progress(value, stage) {
        if (vigente()) q.progreso.run(value, stage ?? null, ahora(), id);
      },
      save(state) {
        job.state = state;
        if (vigente()) q.guardar.run(json(state), ahora(), id);
      },
    };
    // El reparto corre dentro de la visita que lo despertó: el trabajo va a nombre de quien lo pidió.
    ej.fin = como(personaDe(fila.persona as string), () => enCurso.run(ej, async () => {
      let resultado = "null", error: unknown, ok = true;
      try { resultado = json(await handler(job.payload, ctx)); } catch (e) { ok = false; error = e; }
      if (!vigente()) return;
      if (!ej.cancelada) {
        if (ok) q.terminar.run(resultado, ahora(), id);
        // Al parar, stop() lo deja pendiente con su `state`.
        else if (!control.signal.aborted) {
          if (error instanceof ErrorDefinitivo || job.attempts >= job.maxAttempts) fallar(id, mensaje(error), sigueEnMarcha(error));
          else {
            const espera = Math.min(esperaMs * 2 ** (job.attempts - 1), ESPERA_MAXIMA);
            q.repetir.run(Date.now() + espera, mensaje(error), ahora(), id);
          }
        }
      }
      activas.delete(id);
      avisar();
      despertar();
    }));
  }

  const cola: Cola = {
    register(type, handler, opts) {
      if (manejadores.has(type)) throw new Error(`El tipo de trabajo "${type}" ya está registrado`);
      manejadores.set(type, { handler, concurrency: opts?.concurrency ?? 4 });
    },
    enqueue({ type, payload, groupId, key, dependsOn = [], maxAttempts = 3, aMano = false }) {
      // Un manejador ya cancelado o detenido no debe dejar trabajos nuevos.
      enCurso.getStore()?.control.signal.throwIfAborted();
      const previo = key === undefined ? undefined : q.porClave.get(key);
      if (previo) return aTrabajo(previo);
      const id = randomUUID();
      atomico(() => {
        const t = ahora();
        q.crear.run(id, type, groupId, key ?? null, json(payload), maxAttempts, t, t, quien().id, aMano ? 1 : 0);
        for (const d of dependsOn) {
          if (!q.porId.get(d)) throw new Error(`No existe el trabajo del que depende: ${d}`);
          q.depender.run(id, d);
        }
        cancelarSiRota(id);
      });
      despertar();
      return cola.get(id)!;
    },
    get(id) {
      const f = q.porId.get(id);
      return f ? aTrabajo(f) : null;
    },
    grupoActual: () => enCurso.getStore()?.groupId ?? null,
    group: (groupId) => q.porGrupo.all(groupId).map(aTrabajo),
    cancelGroup(groupId, solo) {
      const ids = q.abiertos.all(groupId).map((f) => f.id as string).filter((id) => solo?.includes(id) ?? true);
      atomico(() => {
        for (const id of ids) q.cancelar.run("Cancelado", 0, ahora(), id);
        for (const id of ids) arrastrar(id);
      });
      for (const id of ids) {
        const ej = activas.get(id);
        if (ej) { ej.cancelada = true; ej.control.abort(); }
      }
      avisar();
    },
    retry(id) {
      const job = cola.get(id);
      if (!job) throw new Error(`No existe el trabajo ${id}`);
      if (job.status !== "fallido" && job.status !== "cancelado") return;
      atomico(() => reiniciar(id));
      despertar();
    },
    completar(id) {
      q.completar.run(ahora(), id);
      avisar();
      despertar();
    },
    idle(groupId, timeoutMs = 30_000) {
      return new Promise((resolve, reject) => {
        const cerrar = () => { clearTimeout(limite); esperas.delete(espera); };
        const espera: EsperaGrupo = {
          revisar() {
            // Un trabajo cancelado sigue activo hasta que su manejador sale.
            if (q.abiertos.get(groupId) || [...activas.values()].some((e) => e.groupId === groupId)) return;
            cerrar();
            resolve(cola.group(groupId));
          },
          rechazar(e) { cerrar(); reject(e); },
        };
        const limite = setTimeout(() => {
          const faltan = cola.group(groupId).filter((t) => t.status === "pendiente" || t.status === "corriendo");
          espera.rechazar(new Error(`El grupo ${groupId} no terminó en ${timeoutMs} ms: ${faltan.map((t) => `${t.type} ${t.status}`).join(", ")}`));
        }, timeoutMs);
        esperas.add(espera);
        espera.revisar();
      });
    },
    start() {
      if (encendida) return;
      encendida = true;
      // Se conserva su `state`: el pedido externo pudo seguir, y reintentar a mano debe recogerlo sin pagar otro.
      for (const { id } of q.agotados.all()) fallar(id as string, "El servidor se cerró de golpe durante este paso", true);
      q.recuperar.run(ahora());
      despertar();
    },
    async stop() {
      encendida = false;
      clearImmediate(inmediato);
      inmediato = undefined;
      clearTimeout(reloj);
      for (const e of [...esperas]) e.rechazar(new Error("La cola se detuvo"));
      const pendientes = [...activas.values()];
      const ids = [...activas.keys()];
      for (const e of pendientes) e.control.abort(new Detencion("La cola se detuvo"));
      if (!pendientes.length) return;
      let limite: NodeJS.Timeout | undefined;
      await Promise.race([
        Promise.all(pendientes.map((e) => e.fin)),
        new Promise<void>((r) => { limite = setTimeout(r, ESPERA_AL_PARAR); }),
      ]);
      clearTimeout(limite);
      // Lo que no salió a tiempo ya no puede escribir: la base puede cerrarse.
      activas.clear();
      for (const id of ids) q.pausar.run(ahora(), id);
    },
  };
  return cola;
}
