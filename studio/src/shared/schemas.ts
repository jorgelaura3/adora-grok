// Contrato de datos de toda la plataforma. Los nombres siguen docs/patio-creativo.
import { z } from "zod";

export const PAISES = ["PE", "MX", "CO", "EC", "BO", "CL", "AR", "ES", "LA"] as const;
export const DESTINOS = ["whatsapp", "mensaje", "web", "boton"] as const;
export const VOCES = ["energico", "cercano", "calida", "alegre"] as const;
/** De menor a mayor. */
export const CALIDADES = ["480p", "720p", "1080p", "2k"] as const;
export type Calidad = (typeof CALIDADES)[number];
export const CALIDAD_NORMAL = "720p" satisfies Calidad;
/** Los pedidos viejos traen «normal» o «economica», que siempre salieron en 720p. */
export const Calidad = z.enum([...CALIDADES, "normal", "economica"]).transform((c): Calidad => (c === "normal" || c === "economica" ? CALIDAD_NORMAL : c));
/** Va solo si no es la de siempre: así lo guardado antes y lo de ahora son iguales. */
export const conCalidad = (c?: Calidad): { calidad?: Calidad } => (c && c !== CALIDAD_NORMAL ? { calidad: c } : {});
export const OBJETIVOS = ["gancho", "problema", "producto", "resultado", "oferta"] as const;
export const TIPOS_ESCENA = ["narrador", "dialogo", "cancion", "mudo"] as const;

/** Segundos que puede durar un video si la persona escribe la duración. */
export const DURACION = { min: 10, max: 180 } as const;
/** Escenas que se piden como mucho. Al escribir o ajustar un guion pueden salir algunas más. */
export const MAX_CLIPS = 35, MAX_ESCENAS = 50;

/** Fotos del producto que se pueden subir. La primera es la que sale en el cierre. */
export const MAX_FOTOS = 10;

/** Clave de un archivo guardado, p. ej. "9f…c2.png". */
export const AssetKey = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/);

export const USOS_IMAGEN = ["tal_cual", "referencia"] as const;
/** Cómo quiere la persona su llamada a la acción. Lo vacío queda como siempre. */
export const CierreMedida = z.object({
  /** Lo que se dice y se lee en el botón; vacío = lo que corresponde al `destino`. */
  boton: z.string().trim().max(60).default(""),
  /** El diseño, en palabras. Lo que va entre comillas se puede escribir tal cual en la pantalla. */
  instrucciones: z.string().trim().max(1500).default(""),
  imagen: AssetKey.optional(),
  /** `tal_cual`: la imagen es la pantalla final. `referencia`: se copia su diseño, no sus textos. */
  usoImagen: z.enum(USOS_IMAGEN).default("referencia"),
});
export type CierreMedida = z.infer<typeof CierreMedida>;

export const Brief = z.object({
  marca: z.string().trim().min(1).max(100),
  queVende: z.string().trim().min(1).max(500),
  publico: z.string().trim().max(200).default(""),
  dolor: z.string().trim().max(800).default(""),
  oferta: z.string().trim().max(300).default(""),
  comoFunciona: z.string().trim().max(1200).default(""),
  beneficios: z.array(z.string().trim().min(1).max(120)).max(6).default([]),
  pais: z.enum(PAISES).default("LA"),
  destino: z.enum(DESTINOS).default("whatsapp"),
  mostrarPrecio: z.boolean().default(false),
  precio: z.string().trim().max(100).default(""),
  prohibido: z.string().trim().max(800).default(""),
  indicaciones: z.string().trim().max(1500).default(""),
  fotosProducto: z.array(AssetKey).max(MAX_FOTOS).default([]),
  cierre: CierreMedida.optional(),
});
export type Brief = z.infer<typeof Brief>;

/** Quien sale en el video: persona, animal o muñeco. Se describe una vez para que sea igual en todas las escenas. */
export const Personaje = z.object({ nombre: z.string().trim().min(1), descripcion: z.string().trim().min(1) });
export type Personaje = z.infer<typeof Personaje>;

export const Escena = z.object({
  numero: z.number().int().min(1),
  objetivo: z.enum(OBJETIVOS),
  tipo: z.enum(TIPOS_ESCENA),
  hablante: z.string().default("Narrador"),
  voz: z.string(),
  queSeVe: z.string().min(1),
  /** `nombre` de los personajes que se ven. */
  personajes: z.array(z.string()).optional(),
  /** Segundos previstos; la duración real sale del audio. */
  inicio: z.number().min(0).optional(),
  fin: z.number().min(0).optional(),
});
export type Escena = z.infer<typeof Escena>;

export const Cierre = z.object({
  titular: z.string().min(1),
  oferta: z.string().default(""),
  detalle: z.string().default(""),
  llamado: z.string().min(1),
  voz: z.string().default(""),
  inicio: z.number().optional(),
  fin: z.number().optional(),
});
export type Cierre = z.infer<typeof Cierre>;

export const CopyAnuncio = z.object({
  titulo: z.string(),
  textoPrincipal: z.string(),
  mensajePrecargado: z.string().default(""),
});

export const Guion = z.object({
  titulo: z.string().min(1),
  angulo: z.string().default(""),
  personajes: z.array(Personaje).optional(),
  escenas: z.array(Escena).min(1).max(MAX_ESCENAS),
  cierre: Cierre,
  copy: CopyAnuncio,
});
export type Guion = z.infer<typeof Guion>;

export const Angulo = z.object({
  nombre: z.string().min(1),
  motivacion: z.string().default(""),
  gancho: z.string().min(1),
  situacion: z.string().default(""),
});
export type Angulo = z.infer<typeof Angulo>;

/** Alcanza para 3 minutos hablados y cabe en un solo pedido de voz o de canción. */
export const MAX_GUION_PROPIO = 3000;

export const ItemCarrito = z.object({
  tematica: z.string().min(1),
  cantidad: z.number().int().min(1).max(10).default(1),
  /** Si hay ángulos, cada uno es un video y reemplaza a `cantidad`. */
  angulos: z.array(Angulo).max(10).default([]),
  clips: z.number().int().min(3).max(MAX_CLIPS).default(6),
  /** Duración escrita por la persona: de ella salen las escenas, en lugar de `clips`. */
  segundos: z.number().int().min(DURACION.min).max(DURACION.max).optional(),
  voz: z.enum(VOCES).default("cercano"),
  indicaciones: z.string().max(1500).default(""),
  guionPropio: z.string().max(MAX_GUION_PROPIO).default(""),
  /** Clave del análisis del anuncio, solo para `clonar`. */
  referencia: z.string().optional(),
  /** Id de `GET /api/estilos`; sin él, el de siempre. */
  estilo: z.string().optional(),
});
export type ItemCarrito = z.infer<typeof ItemCarrito>;

/** Videos que se pueden crear de una vez. */
export const MAX_VIDEOS_POR_PEDIDO = 30;

export const PedidoV1 = z.object({
  /** Lo elige quien pide; repetir el mismo devuelve el lote ya creado. */
  pedidoId: z.string().min(1).max(100).optional(),
  brief: Brief,
  carrito: z.array(ItemCarrito).min(1).max(20),
  calidad: Calidad.default(CALIDAD_NORMAL),
  /** Motor elegido; vacío = el de por defecto. */
  motor: z.string().optional(),
  /** Se detiene antes de los clips con un borrador animado, hasta que la persona lo apruebe. */
  boceto: z.boolean().default(false),
}).superRefine((p, ctx) => {
  // Con guion propio, público, dolor y oferta dejan de ser obligatorios.
  if (p.carrito.every((i) => i.guionPropio)) return;
  for (const k of ["publico", "dolor", "oferta"] as const)
    if (!p.brief[k]) ctx.addIssue({ code: "custom", path: ["brief", k], message: "Campo obligatorio" });
});
export type PedidoV1 = z.infer<typeof PedidoV1>;

export const ESTADOS_VIDEO = ["en_cola", "dirigiendo", "produciendo", "por_aprobar", "completado", "fallido", "cancelado"] as const;
export type EstadoVideo = (typeof ESTADOS_VIDEO)[number];
export const ETAPAS = ["guion", "voz", "imagenes", "clips", "montaje"] as const;
export type Etapa = (typeof ETAPAS)[number];

/** Una palabra y cuándo suena, en segundos desde el inicio de su audio. */
export const Palabra = z.object({ text: z.string(), start: z.number(), end: z.number() });
export type Palabra = z.infer<typeof Palabra>;
