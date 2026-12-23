// Palabras en una forma que permite compararlas, y las que son de cualquier anuncio.
import { plano } from "../script/revision.ts";

export interface Token { p: string; crudo: string; desde: number; hasta: number }
export const tokens = (t: string): Token[] =>
  [...t.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => ({ p: canonica(m[0]), crudo: m[0], desde: m.index, hasta: m.index + m[0].length }));

const UNIDADES = "cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve".split(" ");
const NUMEROS = new Map<string, string>([...UNIDADES.map((n, i) => [String(i), n] as const),
  ..."treinta cuarenta cincuenta sesenta setenta ochenta noventa cien".split(" ").map((n, i) => [String((i + 3) * 10), n] as const)]);
/** Sin tilde ni mayúsculas, y con las cifras en letras. */
export const forma = (palabra: string) => { const p = plano(palabra); return NUMEROS.get(p) ?? p; };

const TRATO: Record<string, string> = { le: "te", les: "te", se: "te", me: "te", su: "tu", sus: "tu", tus: "tu", mi: "tu", mis: "tu", el: "la", los: "la", las: "la", al: "a", del: "de" };
/** Iguala además plurales, tú y usted, y artículos: cambiarlos no hace nueva una frase. */
const canonica = (palabra: string) => { const p = forma(palabra); return TRATO[p] ?? (p.length > 3 ? p.replace(/s$/, "") : p); };
const lista = (t: string) => t.split(/\s+/).map(canonica);

/** Palabras de enlace. */
export const ENLACES = new Set(lista(
  `a algo ahi ahora aqui alla asi aun ya aunque bien cada casi como con cual cuando cuanto de desde donde dos e ella ellos en entonces era eres es esa ese eso esta estan estar este esto estos fue gran ha han hace hacen hacer hacia haces hasta hay he
  hoy ir la lo mas mejor menos mientras mismo misma mucho mucha muy nada nadie ni no nos nosotros nuestra nuestro nunca o otra otro para pero poco poca por porque puede puedes puedas pues que quien quieres quiere quieras sea ser si siempre sin sobre solo sola son soy
  te tuyo tuya suyo mio tal tambien tan tanto tener tengo ti tiene tienes tenemos toda todo tu un una uno unos usted va van vas ver vez vida voy y yo dia antes despues entre tras durante cualquier
  pasa pasar tiempo parte lugar momento semana mes ano hora minuto segundo manana tarde noche verdad serio gusta encanta sabes sabias mira miren oye dime cambia cambiar vive vivir necesitas necesita buscas busca imagina cansado cansada problema solucion gente persona amigo familia`));

/** Lo que dice cualquier anuncio para vender: pago, entrega, urgencia, garantía, cómo pedir y elogios de siempre. */
const DE_VENTA = new Set([...UNIDADES, ...NUMEROS.values(), ...lista(
  `gratis gratuito gratuita envio envios enviamos oferta descuento promocion promo precio precios costo ahorra ahorrar ahorro regalo regala regalar rebaja barato economico liquidacion combo paquete kit unidad unidades par
  pide pidelo pidela pidelos pidenos pedir pedido pedidos ordena ordenar orden reserva reservar separa tercero tercera segundo segunda primero primera compra compras compralo comprala comprar comprador consigue consiguelo consiguela lleva llevas llevar llevate llevatelo llevatela llevamos aprovecha aprovechala aprovechalo
  descubre descubrelo conoce conocelo prueba pruebalo pruebala probar haz clic click link enlace boton toca presiona desliza abajo arriba bio perfil comentario comentarios comenta comparte sigue siguenos redes
  escribenos escribeme escribe escribir mandanos manda envianos mensaje whatsapp chat inbox llama llamanos llamar numero contacto contactanos consulta consultanos consultar informacion info asesoramos asesoria asesor atencion atendemos ayudamos personalizada personalizado cotiza cotizacion
  tienda local online internet pagina web visita visitanos entra ingresa registrate suscribete agenda agendar cita
  entrega entregas entregamos domicilio delivery puerta casa llega llegan llegar llegamos lima provincia provincias pais peru mexico colombia ecuador bolivia chile argentina nacional ciudad recibe recibes recibir recibelo recibela recojo
  pago pagos paga pagas pagar pagalo contra contraentrega efectivo tarjeta transferencia cuotas interes credito dinero devolucion devolvemos cambio cambios garantia garantizado garantizada garantizados segura seguro seguridad confianza confiable riesgo
  ultimo ultima ultimos ultimas unidad disponible disponibles stock limitado limitada limitados cupo cupos agota agotan agote agoten agotarse agotado acaba acaban acabe acaben termine termina vence quede queda quedan quedes quedar quedate pierdas pierda perder dejes pasar esperes espera corre apurate rapido rapida ya oportunidad exclusivo exclusiva exclusivos especial solo valido
  calidad mejor original originales nuevo nueva novedad facil comodo comoda practico practica util simple sencillo efectivo efectiva resultado resultados bueno buena bonito increible perfecto perfecta ideal excelente unico unica premium profesional natural naturales duradero resistente moderno
  usar uso usa usalo usarlo limpiar limpieza lavar funciona funcionan sirve incluye incluido trae viene hecho hecha hechos amor mano material color colores talla tallas modelo modelos tamano producto productos servicio servicios marca cliente clientes felices feliz mil miles instagram facebook tiktok messenger youtube varios varias valida intereses lunes martes miercoles jueves viernes sabado domingo feriado sol soles dolares pesos bolivianos yape plin visa mastercard nequi aceptamos lanzamiento temporada celular local sucursal agencia hacemos somos duda dudas resuelve resolver info linea mayor menor dejanos deja negocio empresa catalogo foto fotos video
  mama papa ninos hijos gracias hola bienvenido hogar cocina oficina trabajo diario carga cargador bateria usb porciento ciento`)]);

/** Un nombre de día, una moneda o un pago no hacen propia una frase de venta. */
export const deVenta = (p: string) => DE_VENTA.has(p);
/** Saludos, despedidas y lo que se pide en cualquier video. */
const DE_CORTESIA = new Set(lista(`buenos buenas chicos chicas chico chica amigos amigas amiga todos todas saludo saludos abrazo abrazos besos beso adios chau chao bienvenidos bienvenidas canal nuevamente vemos vimos veremos proximo proxima
  suscribanse suscribirte activa activen campana campanita like likes dale dales denle deja dejen dejame guarda guardalo guardala guarden etiqueta etiquetalo etiquetala menciona cuentame cuentanos cuentenme opinas opinan opinion pregunta preguntas pregunten preguntame respondo responde respondemos
  espero esperamos guste gustado encantar encantado encanto encantara creer creeras crees creen creo existe existia sabia sorpresa sorprender atento atenta atentos bueno listo lista listos listas quedate mirar veras vean fijate escucha escuchen palabra compartelo compartela compartir reaccion historia tutorial
  invito invitamos animate atrevete empieza empezar comienza comenzar empezamos comenzamos vamos queria quiero contarles contarte mostrarte mostrarles ensenarte ensenarles presento presentamos truco secreto consejo consejos tip tips aprende descarga descargalo solicita solicitalo elige compromiso`));
export const deCortesia = (p: string) => DE_CORTESIA.has(p);
/** No basta para decir que una frase es de alguien. */
export const comun = (p: string) => ENLACES.has(p) || DE_VENTA.has(p);
