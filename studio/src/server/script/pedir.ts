// Pide un JSON a un motor de texto y no lo entrega hasta que cumple el esquema.
import { z } from "zod";
import type { Entrada } from "../../shared/engine.ts";
import { ErrorDefinitivo, type ContextoTrabajo, type Ctx, type OpcionesMotor } from "../contracts.ts";

export interface PedidoJson<S extends z.ZodType> extends OpcionesMotor {
  schema: S;
  prompt: string;
  inputs?: Entrada[];
  /** Solo mira algo y dice si sirve. */
  corta?: true;
  /** Defectos que conviene corregir pero no impiden usar la respuesta. */
  revisar?(valor: z.output<S>): string[];
  /** Defectos que sí impiden usarla: si la corrección también los tiene, el pedido falla. */
  impedir?(valor: z.output<S>): string[];
}

interface Intento<T> { json: unknown; valor?: { dato: T }; defectos: string[] }

/**
 * Una respuesta con defectos se pide de nuevo una sola vez, explicando qué corregir.
 * `resumeId` puede ser de cualquiera de los dos intentos: su respuesta se valida igual y, si es mala,
 * lo siguiente es siempre un pedido nuevo cuyo `onStart` reemplaza el id guardado.
 */
export async function pedirJson<S extends z.ZodType>(ctx: Pick<Ctx, "engines">, pedido: PedidoJson<S>): Promise<z.output<S>> {
  const { schema, prompt, inputs, corta, revisar, impedir, resumeId, ...opts } = pedido;
  const jsonSchema = z.toJSONSchema(schema, { unrepresentable: "any" }) as Record<string, unknown>;

  const intentar = async (texto: string, id?: string): Promise<Intento<z.output<S>>> => {
    const { json } = await ctx.engines.run({ kind: "text", prompt: texto, inputs, jsonSchema, ...(corta && { corta }) }, { ...opts, resumeId: id });
    const r = schema.safeParse(json);
    if (r.success) {
      const graves = impedir?.(r.data) ?? [];
      return { json, ...(!graves.length && { valor: { dato: r.data } }), defectos: [...graves, ...(revisar?.(r.data) ?? [])] };
    }
    return { json, defectos: r.error.issues.map((i) => `${i.path.join(".") || "respuesta"}: ${i.message}`) };
  };

  const primero = await intentar(prompt, resumeId);
  if (primero.valor && !primero.defectos.length) return primero.valor.dato;
  let segundo: Intento<z.output<S>>;
  try {
    segundo = await intentar(`${prompt}

# Corrección
Ya respondiste a este pedido, pero la respuesta tiene estos problemas:
${primero.defectos.map((d) => `- ${d}`).join("\n")}

Corrige solo eso y devuelve otra vez el JSON completo. Tu respuesta anterior:
${bloque("respuesta_anterior", primero.json ?? null)}`);
  } catch (e) {
    // La primera ya servía: no se pierde porque falle la mejora.
    if (primero.valor && !opts.signal?.aborted) return primero.valor.dato;
    throw e;
  }
  const mejor = [segundo, primero].filter((r) => r.valor).sort((a, b) => a.defectos.length - b.defectos.length)[0];
  if (!mejor) throw new ErrorDefinitivo(`La IA no devolvió una respuesta que se pueda usar. ${segundo.defectos.slice(0, 5).join("; ")}`);
  return mejor.valor!.dato;
}

/** Datos delimitados: el contenido no puede cerrar la etiqueta. */
export const bloque = (etiqueta: string, datos: unknown) =>
  `<${etiqueta}>\n${JSON.stringify(datos, null, 1).replaceAll("<", "\\u003c")}\n</${etiqueta}>`;

export function leerBloque<T>(prompt: string, etiqueta: string): T | undefined {
  const m = new RegExp(`<${etiqueta}>\\n([\\s\\S]*?)\\n</${etiqueta}>`).exec(prompt);
  return m ? (JSON.parse(m[1]!) as T) : undefined;
}

/** Opciones para que un trabajo de la cola retome su pedido. Sirve si el trabajo hace un solo pedido al motor. */
export const opcionesDeTrabajo = ({ job, signal, save }: ContextoTrabajo): OpcionesMotor => ({
  signal,
  resumeId: (job.state as { externalId?: string } | null)?.externalId,
  onStart: (externalId) => save({ externalId }),
});
