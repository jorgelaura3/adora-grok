// Convierte un pedido del estudio en la entrada que espera cada modelo.
import type { Entrada, PedidoImagen, PedidoVideo } from "../../../shared/engine.ts";
import { ErrorDefinitivo } from "../../contracts.ts";
import { aspectoCercano, MODELOS, segundosCercanos, type Modelo } from "./modelos.ts";

export type PedidoReplicate = PedidoImagen | PedidoVideo;
/** Archivos que hay que hacer llegar a Replicate y el campo donde van. */
export interface Plan {
  input: Record<string, unknown>;
  cuadro?: { campo: string; key: string };
  referencias?: { campo: string; keys: string[]; urlPublica: boolean };
}

export const VARIABLE = { image: "REPLICATE_MODEL_IMAGE", video: "REPLICATE_MODEL_VIDEO" } as const;
const noAdmite = (m: Modelo, que: string) => new ErrorDefinitivo(`Replicate: unsupported: ${m.id} ${que}.`);
export const idsDe = (kind: Modelo["kind"]) => MODELOS.filter((m) => m.kind === kind).map((m) => m.id).join(", ");
export const buscarModelo = (kind: Modelo["kind"], id?: string) => MODELOS.find((m) => m.kind === kind && (!id || m.id === id));

const QUE_ES: Record<Entrada["role"], string> = {
  product: "el producto", person: "la persona", first_frame: "la imagen inicial", style: "el estilo visual", media: "material de apoyo",
};
const idioma = (codigo: string) => {
  try { return new Intl.DisplayNames(["es"], { type: "language" }).of(codigo) ?? codigo; } catch { return codigo; }
};

export function planificar(modelo: Modelo, pedido: PedidoReplicate): Plan {
  const entradas = pedido.inputs ?? [];
  const input: Record<string, unknown> = { ...modelo.fijos };
  const partes = [pedido.prompt.trim()];
  let cuadro: Plan["cuadro"];

  if (pedido.kind === "video" && modelo.kind === "video") {
    const { campo, max } = modelo.segundos;
    // Un clip de menos de la mitad se descarta al recibirlo: se avisa antes de pagarlo.
    if (pedido.seconds > max * 2) throw noAdmite(modelo, `hace clips de hasta ${max} s y se pidieron ${pedido.seconds} s`);
    input[campo] = segundosCercanos(pedido.seconds, modelo.segundos);
    if ((pedido.audio || pedido.speech) && !modelo.audio) throw noAdmite(modelo, "no genera sonido; elige un modelo con audio");
    if (modelo.audio) input[modelo.audio] = pedido.audio || !!pedido.speech;
    if (pedido.speech) {
      const { text, language, speaker } = pedido.speech;
      partes.push(`${speaker ? `La persona ${speaker}` : "La persona"} dice en ${idioma(language)}: "${text.trim().replace(/["“”]/g, "'")}"`);
    }
    const primero = entradas.find((e) => e.role === "first_frame");
    if (primero) cuadro = { campo: modelo.cuadro, key: primero.key };
  }
  if (!cuadro || modelo.aspectos.conCuadro) input[modelo.aspectos.campo] = aspectoCercano(pedido.aspect, modelo.aspectos.valores);

  // Estos modelos animan un primer cuadro o usan referencias, no las dos cosas; el cuadro ya muestra el producto.
  const usadas = cuadro ? [] : entradas;
  let referencias: Plan["referencias"];
  if (usadas.length) {
    const r = modelo.referencias;
    if (!r) throw noAdmite(modelo, "solo acepta una imagen inicial, no fotos de referencia");
    if (usadas.length > r.max) throw noAdmite(modelo, `acepta hasta ${r.max} imágenes y se enviaron ${usadas.length}`);
    referencias = { campo: r.campo, keys: usadas.map((e) => e.key), urlPublica: !!r.urlPublica };
    partes.push(`Imágenes adjuntas: ${usadas.map((e, i) => `${r.nombre(i + 1)} es ${QUE_ES[e.role]}${e.label ? ` ${e.label}` : ""}`).join("; ")}.`);
  }

  const prompt = partes.join("\n\n");
  if (modelo.maxPrompt && prompt.length > modelo.maxPrompt)
    throw noAdmite(modelo, `acepta textos de hasta ${modelo.maxPrompt} caracteres y este tiene ${prompt.length}`);
  input.prompt = prompt;
  return { input, cuadro, referencias };
}
