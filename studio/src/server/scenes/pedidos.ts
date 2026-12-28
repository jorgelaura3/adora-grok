// Textos y entradas que recibe el motor para la imagen y el clip de una escena.
import type { Entrada, PedidoImagen, PedidoVideo } from "../../shared/engine.ts";
import { conCalidad } from "../../shared/schemas.ts";
import { plano } from "../script/revision.ts";
import type { CargaClip, CargaImagen, PersonaVisual, ProductoVisual } from "./tipos.ts";

const CAMARA: Record<string, string> = {
  gancho: "acercamiento decidido hacia lo más llamativo",
  problema: "desplazamiento lateral lento",
  producto: "acercamiento lento y estable al producto",
  resultado: "alejamiento suave que deja ver el resultado",
  oferta: "casi fija, con un acercamiento muy leve",
};

export const muestraProducto = ({ escena, producto }: Pick<CargaImagen, "escena" | "producto">) =>
  !escena.nombraProducto || !producto.nombre || plano(escena.queSeVe).includes(plano(producto.nombre));

/** Se repite idéntico en todas las escenas: es lo que mantiene igual al producto. */
const fichaProducto = ({ nombre, descripcion }: ProductoVisual) =>
  `PRODUCTO: ${nombre}. ${descripcion}
El producto es siempre el mismo objeto: no cambies su forma, proporciones, colores, materiales ni piezas; no le agregues ni le quites partes. Si la escena no lo muestra, no lo añadas.${nombre && `
«${nombre}» es solo el nombre de la marca, aunque se parezca a otra palabra: no describe a las personas, su aspecto ni el lugar.`}`;

const producto = (c: Pick<CargaImagen, "escena" | "producto">) =>
  muestraProducto(c) ? fichaProducto(c.producto) : "En esta escena todavía no aparece el producto que se anuncia: no lo muestres ni pongas nada con su marca.";

const fichaPersonas = (personas: PersonaVisual[]) =>
  personas.length ? `PERSONAS:\n${personas.map((p) => `- Persona ${p.label}: ${p.descripcion}`).join("\n")}` : "";

const unir = (...partes: string[]) => partes.filter(Boolean).join("\n\n");
/** Una misma imagen puede mostrar a varias personas: se envía una vez, con los nombres de todas. */
export const entradasPersonas = (personas: PersonaVisual[]) => [...new Set(personas.flatMap((p) => p.keys))].map((key): Entrada =>
  ({ role: "person", key, label: personas.filter((p) => p.keys.includes(key)).map((p) => p.label).join(" y ") }));

const conservar = (personas: PersonaVisual[]) => [
  personas.some((p) => p.keys.length && !p.imagenJobId) && "Cada persona conserva la cara, el pelo y el cuerpo de sus imágenes adjuntas.",
  personas.some((p) => p.imagenJobId) && `La imagen adjunta de ${personas.filter((p) => p.imagenJobId).map((p) => p.label).join(" y ")} es otra escena de este mismo anuncio: reconoce a cada quien por su descripción y haz exactamente al mismo, con la misma cara, edad, piel, pelo, cuerpo y ropa. Copia solo eso: el lugar, la pose, el encuadre y los objetos son los de ESCENA.`,
].filter(Boolean).join(" ");
/** Lo que aceptan todos los modelos de imagen (Seedream 4.5 en fal.ai es el que menos). Las personas van completas y se dejan fuera las últimas fotos. */
const MAX_ADJUNTAS = 10;
const entradasProducto = (keys: string[]): Entrada[] => keys.map((key) => ({ role: "product", key }));

export function pedidoImagen(c: CargaImagen, fotos: string[], correcciones: string[]): PedidoImagen {
  const personas = entradasPersonas(c.personas);
  return {
    kind: "image",
    aspect: c.aspecto,
    prompt: unir(
      `Fotograma de un anuncio en formato ${c.aspecto}, a sangre, sin bordes.`,
      `ESCENA: ${c.escena.queSeVe}`,
      `ESTILO: ${c.estiloVisual}`,
      producto(c),
      fotos.length ? "Las imágenes de producto adjuntas mandan sobre cómo es el producto; no copies su fondo ni su encuadre." : "",
      fichaPersonas(c.personas),
      conservar(c.personas),
      "Un solo plano, con objetos posibles y manos correctas. Sin texto, subtítulos, logotipos añadidos ni marcas de agua. Los letreros, carteles y fachadas del fondo van lisos o desenfocados, sin letras que se lean; solo llevan texto el producto y las pantallas que pida la ESCENA.",
      corregir(correcciones),
    ),
    inputs: [
      ...entradasProducto(fotos.slice(0, Math.max(1, MAX_ADJUNTAS - personas.length))),
      ...personas,
    ],
  };
}

const corregir = (motivos: string[]) => (motivos.length ? `CORRIGE lo que falló antes:\n${motivos.map((m) => `- ${m}`).join("\n")}` : "");

export function pedidoClip(c: CargaClip, imagen: string, fotos: string[], segundosVoz: number, rechazos: string[] = []): PedidoVideo {
  const { escena } = c;
  const { speech } = escena;
  const audio = escena.audio ?? !!speech;
  // Sin saber quién de los que se ven es quien habla, no se manda callar a nadie.
  const conocido = c.personas.some((p) => p.label === speech?.speaker || p.keys.length);
  const oyentes = conocido ? c.personas.map((p) => p.label).filter((l) => speech?.speaker && l !== speech.speaker) : [];
  const habla = speech
    ? [
      `${speech.speaker ? `La persona ${speech.speaker}` : "La persona"} habla con gestos naturales y los labios sincronizados.`,
      escena.tono && `Su voz: ${escena.tono}`,
      ...oyentes.map((l) => `La persona ${l} escucha y reacciona con la boca cerrada: no dice nada.`),
    ].filter(Boolean).join(" ")
    : "Nadie habla ni mueve los labios como si hablara.";
  return {
    kind: "video",
    aspect: c.aspecto,
    seconds: segundosDeClip(segundosVoz),
    audio,
    ...conCalidad(c.calidad),
    ...(speech && { speech }),
    prompt: unir(
      "Anima la imagen inicial en un solo plano continuo, sin cortes.",
      `MOVIMIENTO: ${escena.queSeVe}`,
      `CÁMARA: ${escena.camara || CAMARA[escena.objetivo] || "movimiento lento y estable"}.`,
      `ESTILO: ${c.estiloVisual}`,
      habla,
      producto(c),
      // La imagen inicial ya las muestra: describirlas solo hace falta para saber quién habla, y algunos modelos admiten poco texto.
      fichaPersonas(speech ? c.personas : c.personas.filter((p) => p.keys.length)),
      c.personas.some((p) => p.keys.length) ? "Cada persona conserva en todo el clip la cara, el pelo y el cuerpo de sus imágenes adjuntas; la imagen inicial manda sobre la ropa, el lugar y el encuadre." : "",
      "Movimiento coherente con el estilo y con la escena; nada se deforma sin motivo. Las personas y los personajes terminan con la misma cara, piel, pelo y ropa con que empiezan. Sobre los objetos no aparecen letras ni dibujos nuevos, y los que ya tienen no cambian. No aparecen objetos, manos ni personas que no estén en la escena. Los letreros del fondo siguen lisos o desenfocados, sin letras. Sin texto ni subtítulos.",
      corregir(rechazos),
    ),
    inputs: [{ role: "first_frame", key: imagen }, ...entradasProducto(fotos.filter((f) => f !== imagen)), ...entradasPersonas(c.personas)],
  };
}

/** Segundo entero hacia arriba, mínimo 3; el redondeo previo evita que 4,0000001 pida 5. */
export const segundosDeClip = (s: number) => Math.max(3, Math.ceil(Number(s.toFixed(3))));
