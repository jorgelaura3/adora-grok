// Qué se explica en cada pantalla a quien entra por primera vez.
export interface Parada {
  titulo: string; texto: string;
  /** Lo que se dice a un invitado; null = no se le muestra. */
  aInvitado?: string | null;
  /** Lo que se ilumina: el primero que se vea en pantalla. En el teléfono el menú está cerrado y se señala su botón. */
  sobre: string[];
}
export interface Recorrido { id: string; en: RegExp; paradas: Parada[]; /** A dónde sigue al terminar. */ sigue?: { a: string; boton: string } }

const enMenu = (ruta: string) => [`.lado nav a[href="${ruta}"]`, ".lado-boton"];

export const RECORRIDOS: Recorrido[] = [
  { id: "inicio", en: /^\/$/, sigue: { a: "/v1", boton: "Crear mi primer video" }, paradas: [
    { titulo: "Te damos la bienvenida a Adora AI", texto: "Cuentas qué vendes y recibes un video vertical listo para publicar. Te mostramos lo principal en menos de un minuto.", sobre: [".portada"] },
    { titulo: "Tres formas de empezar", texto: "Si es tu primera vez, elige «Video rápido». «Paso a paso» te deja aprobar cada parte, y también puedes partir de un anuncio que te guste.", sobre: [".formas"] },
    { titulo: "Mira ejemplos antes de gastar", texto: "En «Ejemplos» hay videos ya hechos, con los modelos que se usaron y, en casi todos, lo que costaron.", aInvitado: "En «Ejemplos» hay videos ya hechos, con lo que tardaron y, en casi todos, lo que costaron.", sobre: enMenu("/ejemplos") },
    { titulo: "Aquí llegan tus videos", texto: "En «Mis videos» ves cómo avanza cada uno, lo descargas o cambias una sola escena.", sobre: enMenu("/videos") },
    { titulo: "Los modelos son opcionales", texto: "Ya vienen elegidos. En «Modelos» puedes cambiarlos y ver el precio de cada uno.", aInvitado: null, sobre: enMenu("/modelos") },
  ] },
  { id: "rapido", en: /^\/v1$/, paradas: [
    { titulo: "Son seis pasos cortos", texto: "Puedes volver a cualquiera sin perder lo escrito. El video no se crea hasta que lo confirmas en el último, donde ves el costo.", sobre: [".v1-pasos"] },
    { titulo: "Así se cuenta un anuncio", texto: "Cada color es un momento: el gancho, el problema, el producto, el resultado y la oferta. Las barras de cada tarjeta muestran cómo los reparte.", sobre: [".v1-leyenda"] },
    { titulo: "Marca el estilo que te guste", texto: "Debajo de cada uno ves para qué negocios va bien. Si marcas varios, sale un video de cada una.", sobre: [".v1-tarjeta"] },
    { titulo: "Sigue cuando estés listo", texto: "Después te preguntamos por tu negocio. Con cinco respuestas cortas basta.", sobre: [".v1-pie .primary"] },
  ] },
  { id: "pasos", en: /^\/v2$/, paradas: [
    { titulo: "Elige quién cuenta tu anuncio", texto: "Cada tarjeta es un formato, con la duración que le sugerimos y lo que necesitas tener a mano, como fotos del producto.", sobre: [".v2-formatos .vid-tarjeta"] },
    { titulo: "Tú apruebas cada parte", texto: "Verás la estrategia, los ángulos, el guion y las personas antes de producir. Si algo no te convence, lo cambias ahí mismo.", sobre: [".v2-formatos"] },
  ] },
  { id: "detalle", en: /^\/videos\/[^/]+$/, paradas: [
    { titulo: "Descarga tu video", texto: "Míralo completo antes de publicarlo. Si la revisión encontró algo, te lo decimos debajo.", sobre: [".vid-principal .btn.primary"] },
    { titulo: "El texto también está listo", texto: "Copia el título, el texto principal y el mensaje para tu anuncio.", sobre: [".vid-anuncio"] },
    { titulo: "Cambia solo lo que no te guste", texto: "Edita una escena o pide otra imagen u otro clip. Lo demás se conserva y solo pagas esa parte.", sobre: [".vid-escena"] },
  ] },
];
/** El de una pantalla, sin lo que un invitado no puede ver. */
export function recorridoDe(ruta: string, invitado: boolean): Recorrido | undefined {
  const r = RECORRIDOS.find((x) => x.en.test(ruta));
  return r && invitado ? { ...r, paradas: r.paradas.flatMap((p) => (p.aInvitado === null ? [] : [{ ...p, texto: p.aInvitado ?? p.texto }])) } : r;
}
