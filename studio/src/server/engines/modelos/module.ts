import { z } from "zod";
import type { Motor, PedidoMotor } from "../../../shared/engine.ts";
import type { Modulo } from "../../contracts.ts";
import { CATALOGO, USOS, type ModeloElegible, type Uso } from "./catalogo.ts";
import { crearMotorModelos, crearTabla, ESQUEMA, ID_MODELOS } from "./motor.ts";

/** Como llega de `GET /api/modelos`. */
export interface TablaModelos {
  usos: { id: Uso; nombre: string; modelo: string }[];
  modelos: {
    id: string; nombre: string; usos: readonly Uso[]; proveedor: string;
    proveedores: { id: string; nombre: string; falta: string | null; precio: string | null }[];
  }[];
}

/** Un pedido típico de cada tipo, para comparar precios. `partes` lo lleva a la unidad que se muestra. */
const MUESTRA: Record<PedidoMotor["kind"], { pedido: PedidoMotor; partes: number; unidad: string }> = {
  text: { pedido: { kind: "text", prompt: "-", jsonSchema: {} }, partes: 1, unidad: "guion, aprox." },
  image: { pedido: { kind: "image", prompt: "-", aspect: "9:16" }, partes: 1, unidad: "imagen" },
  video: { pedido: { kind: "video", prompt: "-", aspect: "9:16", seconds: 10, audio: false }, partes: 10, unidad: "segundo" },
  voice: { pedido: { kind: "voice", prompt: "-", language: "es-MX", voice: "cercano" }, partes: 1, unidad: "narración de 20 s, aprox." },
  music: { pedido: { kind: "music", prompt: "-", seconds: 30 }, partes: 1, unidad: "30 s de música, aprox." },
};
function precioDe(motor: Motor, m: ModeloElegible): string | null {
  if (!motor.costo) return "Sin cobro por pedido";
  const { pedido, partes, unidad } = MUESTRA[USOS[m.usos[0]!].kind];
  let usd: number | null;
  try { usd = motor.costo({ ...pedido, model: m.proveedores[motor.id] ?? undefined } as PedidoMotor); } catch { return null; }
  return usd === null ? null : `US$ ${String(Number((usd / partes).toPrecision(2))).replace(".", ",")} por ${unidad}`;
}

export default {
  name: "modelos",
  order: 3,
  schema: ESQUEMA,
  setup(ctx) {
    const tabla = crearTabla(ctx.db);
    ctx.engines.register(crearMotorModelos(tabla, () => ctx.engines.list()));

    const ver = (): TablaModelos => ({
      usos: (Object.keys(USOS) as Uso[]).map((id) => ({ id, nombre: USOS[id].nombre, modelo: tabla.modeloDe(id).id })),
      modelos: CATALOGO.map((m) => ({
        id: m.id, nombre: m.nombre, usos: m.usos, proveedor: tabla.proveedorDe(m),
        proveedores: Object.keys(m.proveedores).map((id) => {
          const motor = ctx.engines.list().find((x) => x.id === id)!;
          return { id, nombre: motor.nombre, falta: motor.falta(), precio: precioDe(motor, m) };
        }),
      })),
    });
    ctx.app.get("/api/modelos", (c) => c.json(ver()));
    ctx.app.put("/api/modelos/proveedor", async (c) => {
      const { modelo, proveedor } = z.object({ modelo: z.string(), proveedor: z.string() }).parse(await c.req.json());
      const m = CATALOGO.find((x) => x.id === modelo);
      if (!m) return c.json({ error: `No existe el modelo «${modelo}».` }, 404);
      if (!Object.hasOwn(m.proveedores, proveedor)) return c.json({ error: `${m.nombre} no está en ese proveedor.` }, 400);
      tabla.fijarProveedor(modelo, proveedor);
      return c.json(ver());
    });
    ctx.app.put("/api/modelos/uso", async (c) => {
      const { uso, modelo } = z.object({ uso: z.enum(Object.keys(USOS) as [Uso, ...Uso[]], "Uso no válido"), modelo: z.string() }).parse(await c.req.json());
      const m = CATALOGO.find((x) => x.id === modelo);
      if (!m?.usos.includes(uso)) return c.json({ error: `Ese modelo no sirve para «${USOS[uso].nombre}».` }, 400);
      tabla.fijarUso(uso, modelo);
      // Que el anterior no supiera cantar no dice nada del nuevo.
      if (uso === "music") ctx.db.prepare("DELETE FROM motores_sin_canto WHERE motor = ?").run(ID_MODELOS);
      return c.json(ver());
    });
  },
} satisfies Modulo;
