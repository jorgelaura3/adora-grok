// Pruebas comunes que debe pasar cualquier motor.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorDefinitivo, type Almacen, type OpcionesMotor } from "../src/server/contracts.ts";
import { crearMotores } from "../src/server/engines/registry.ts";
import type { Motor, PedidoMotor, TipoMotor } from "../src/shared/engine.ts";

export interface MontajeMotor {
  motor: Motor;
  almacen: Almacen;
  /** Hace que el próximo pedido falle; devuelve el pedido que hay que usar. */
  fallar(pedido: PedidoMotor): PedidoMotor;
  /** Cambios a los pedidos de ejemplo, si el motor necesita algo más. */
  pedidos?: { [K in TipoMotor]?: Partial<Extract<PedidoMotor, { kind: K }>> };
  cerrar?(): void | Promise<void>;
}

export const PEDIDOS: { [K in TipoMotor]: Extract<PedidoMotor, { kind: K }> } = {
  text: {
    kind: "text", prompt: "Escribe un titular para una licuadora",
    jsonSchema: { type: "object", properties: { titular: { type: "string", minLength: 1 } }, required: ["titular"], additionalProperties: false },
  },
  image: { kind: "image", prompt: "Una licuadora roja sobre una mesa", aspect: "9:16" },
  video: { kind: "video", prompt: "La licuadora gira despacio", aspect: "9:16", seconds: 1, audio: true },
  voice: { kind: "voice", prompt: "Prepara tu batido donde quieras.", language: "es", voice: "cercano" },
  music: { kind: "music", prompt: "Cumbia alegre", seconds: 2 },
};
const FLUJO = { image: "video", video: "video", voice: "audio", music: "audio" } as const;
const MIME = { image: /^image\//, video: /^video\//, voice: /^audio\//, music: /^audio\// } as const;

/** Lee formato y pistas con ffprobe. */
export async function sondear(path: string) {
  const { stdout } = await promisify(execFile)("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", path]);
  return JSON.parse(stdout) as {
    format: { duration?: string };
    streams: { codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string }[];
  };
}

/** `crear` se llama en cada prueba y debe devolver un motor nuevo, sin red real. */
export function probarMotor(nombre: string, crear: () => MontajeMotor | Promise<MontajeMotor>) {
  describe(`motor ${nombre}: pruebas comunes`, () => {
    let cerrar: MontajeMotor["cerrar"];
    afterEach(async () => { await cerrar?.(); cerrar = undefined; });

    async function preparar() {
      const m = await crear();
      cerrar = m.cerrar?.bind(m);
      const start = vi.spyOn(m.motor, "start");
      const correr = (p: PedidoMotor, opts?: OpcionesMotor, motor = m.motor) => {
        const motores = crearMotores({ env: { MOTOR: motor.id, ENGINE_POLL_MS: "5", ENGINE_TIMEOUT_MS: "20000" } });
        motores.register(motor);
        return motores.run(p, opts);
      };
      const pedido = (k: TipoMotor) => ({ ...PEDIDOS[k], ...m.pedidos?.[k] }) as PedidoMotor;
      return { ...m, start, correr, pedido };
    }

    it("genera cada tipo que declara", async () => {
      const { motor, almacen, correr, pedido } = await preparar();
      expect(motor.falta()).toBeNull();
      expect(motor.kinds.length).toBeGreaterThan(0);
      for (const kind of motor.kinds) {
        const r = await correr(pedido(kind));
        expect(r.motor).toBe(motor.id);
        if (kind === "text") {
          expect(r.json, "text").toEqual({ titular: expect.any(String) });
          continue;
        }
        expect(r.key, kind).toBeTruthy();
        const info = await almacen.head(r.key!);
        expect(info?.size, kind).toBeGreaterThan(0);
        expect(info?.contentType, kind).toMatch(MIME[kind]);
        const { streams } = await sondear(await almacen.local(r.key!));
        expect(streams.map((s) => s.codec_type), kind).toContain(FLUJO[kind]);
      }
    }, 60_000);

    it("rechaza un tipo no admitido antes de iniciar", async () => {
      const { motor, start, correr, pedido } = await preparar();
      const todos = Object.keys(PEDIDOS) as TipoMotor[];
      const noAdmitido = todos.find((k) => !motor.kinds.includes(k));
      // Si los admite todos, se prueba con una copia que declara uno menos.
      const [kind, probado] = noAdmitido
        ? [noAdmitido, motor]
        : ["music" as const, Object.create(motor, { kinds: { value: todos.filter((k) => k !== "music") } }) as Motor];
      await expect(correr(pedido(kind), {}, probado)).rejects.toThrow(ErrorDefinitivo);
      expect(start).not.toHaveBeenCalled();
    });

    it("explica el fallo con un error claro", async () => {
      const { motor, correr, pedido, fallar } = await preparar();
      const error: unknown = await correr(fallar(pedido(motor.kinds[0]!))).then(() => null, (e) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message.length).toBeGreaterThan(10);
      expect((error as Error).message).not.toMatch(/undefined|\[object/);
    });

    it("continúa por externalId sin iniciar otra vez", async () => {
      const { motor, start, correr, pedido } = await preparar();
      const p = pedido(motor.kinds[0]!);
      let id = "";
      await correr(p, { onStart: (x) => { id = x; } });
      expect(id).not.toBe("");
      const onStart = vi.fn();
      const r = await correr(p, { resumeId: id, onStart });
      expect(r.key ?? r.json).toBeTruthy();
      expect(start).toHaveBeenCalledTimes(1);
      expect(onStart).not.toHaveBeenCalled();
    });
  });
}
