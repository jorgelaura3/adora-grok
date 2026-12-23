// Textos y entradas que recibe el motor para la imagen y el clip de una escena.
import type { Entrada, PedidoImagen, PedidoVideo } from "../../shared/engine.ts";
import type { CargaClip, CargaImagen, PersonaVisual, ProductoVisual } from "./tipos.ts";

const CAMARA: Record<string, string> = {
  gancho: "acercamiento decidido hacia lo más llamativo",
  problema: "desplazamiento lateral lento",
  producto: "acercamiento lento y estable al producto",
  resultado: "alejamiento suave que deja ver el resultado",
  oferta: "casi fija, con un acercamiento muy leve",
};

/** Se repite idéntico en todas las escenas: es lo que mantiene igual al producto. */
const fichaProducto = ({ nombre, descripcion }: ProductoVisual) =>
  `PRODUCTO: ${nombre}. ${descripcion}
El producto es siempre el mismo objeto: no cambies su forma, proporciones, colores, materiales ni piezas; no le agregues ni le quites partes. Si la escena no lo muestra, no lo añadas.`;

const fichaPersonas = (personas: PersonaVisual[]) =>
  personas.length ? `PERSONAS:\n${personas.map((p) => `- Persona ${p.label}: ${p.descripcion}`).join("\n")}` : "";

const unir = (...partes: string[]) => partes.filter(Boolean).join("\n\n");
const entradasProducto = (keys: string[]): Entrada[] => keys.map((key) => ({ role: "product", key }));

export function pedidoImagen(c: CargaImagen, fotos: string[], correcciones: string[]): PedidoImagen {
  return {
    kind: "image",
    aspect: c.aspecto,
    prompt: unir(
      `Fotograma de un anuncio en formato ${c.aspecto}, a sangre, sin bordes.`,
      `ESCENA: ${c.escena.queSeVe}`,
      `ESTILO: ${c.estiloVisual}`,
      fichaProducto(c.producto),
      fotos.length ? "Las imágenes de producto adjuntas mandan sobre cómo es el producto; no copies su fondo ni su encuadre." : "",
      fichaPersonas(c.personas),
      c.personas.length ? "Cada persona conserva la cara, el pelo y el cuerpo de sus imágenes adjuntas." : "",
      "Un solo plano, con objetos posibles y manos correctas. Sin texto, subtítulos, logotipos añadidos ni marcas de agua.",
      correcciones.length ? `CORRIGE lo que falló antes:\n${correcciones.map((m) => `- ${m}`).join("\n")}` : "",
    ),
    inputs: [
      ...entradasProducto(fotos),
      ...c.personas.flatMap((p) => p.keys.map((key): Entrada => ({ role: "person", key, label: p.label }))),
    ],
  };
}

export function pedidoClip(c: CargaClip, imagen: string, fotos: string[], segundosVoz: number): PedidoVideo {
  const { escena } = c;
  const { speech } = escena;
  const audio = escena.audio ?? !!speech;
  const habla = speech
    ? `${speech.speaker ? `La persona ${speech.speaker}` : "La persona"} habla con gestos naturales y los labios sincronizados.`
    : "Nadie habla ni mueve los labios como si hablara.";
  return {
    kind: "video",
    aspect: c.aspecto,
    seconds: segundosDeClip(segundosVoz),
    audio,
    ...(speech && { speech }),
    prompt: unir(
      "Anima la imagen inicial en un solo plano continuo, sin cortes.",
      `MOVIMIENTO: ${escena.queSeVe}`,
      `CÁMARA: ${CAMARA[escena.objetivo] ?? "movimiento lento y estable"}.`,
      `ESTILO: ${c.estiloVisual}`,
      habla,
      fichaProducto(c.producto),
      fichaPersonas(c.personas),
      "Movimiento coherente con el estilo y con la escena; nada se deforma sin motivo. No aparecen objetos, manos ni personas que no estén en la escena. Sin texto ni subtítulos.",
    ),
    inputs: [{ role: "first_frame", key: imagen }, ...entradasProducto(fotos.filter((f) => f !== imagen))],
  };
}

/** Segundo entero hacia arriba, mínimo 3; el redondeo previo evita que 4,0000001 pida 5. */
export const segundosDeClip = (s: number) => Math.max(3, Math.ceil(Number(s.toFixed(3))));
