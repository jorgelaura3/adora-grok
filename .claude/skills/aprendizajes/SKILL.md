---
name: aprendizajes
description: Lo aprendido en Adora AI (el estudio de videos con IA de este repo) - correcciones de la persona dueña, cómo se comportan de verdad Runware, Grok Bot, Replicate y fal.ai, y cómo probar sin gastar de más. Úsalo antes de tocar `studio/`, un motor, un modelo, un costo o una prueba real, y actualízalo cada vez que descubras algo o te corrijan.
---

# Aprendizajes de Adora AI

## Cómo mantenerlo
- **Descubres algo** que no dice el código ni la documentación oficial: agrégalo aquí en el mismo PR, con la fecha y cómo se comprobó.
- **Te corrigen:** agrega la regla en «Correcciones», con el motivo.
- **Fue un fallo ya arreglado:** va en [`lessons.md`](../../../lessons.md), con la prueba que lo vigila. Aquí solo se enlaza (`L62`).
- Corrige o borra lo que deje de ser cierto. Una línea por idea. Nunca claves, datos personales ni enlaces firmados.

## Correcciones de la persona dueña
- **Nada de la API de xAI.** Grok se usa solo mediante la rutina de Grok Bot, que ya está pagada.
- **Runware es el proveedor por defecto** de todos los modelos (26-12-2026). Replicate y fal.ai quedan como respaldo.
- **Cada video se puede hacer con Grok Bot o con Runware** (26-12-2026). Grok Bot con R2 no se quita: ya está pagado y se usa mientras haya cuota.
- **Antes de gastar, di el costo y espera el sí.** Lo aprobado tiene tope: si te vas a pasar, para y pregunta.
- **`studio/.env` se usa, no se lee.** Pásalo con `node --env-file` y comprueba solo si una variable existe.
- **El producto se llama Adora AI**, no por el nombre del repo.
- **Que funcione primero.** No sumes funciones de seguridad que nadie pidió.
- **El repo es público.** Nada privado en commits, issues ni PRs.
- **La app de la raíz no se toca:** lo nuevo va en `studio/`.
- **La espera importa:** la generación debe sentirse inmediata. Si algo tarda, mide qué y dilo con números.
- **Las lecciones viven en el repo donde ocurrió el fallo.**
- **Al pedirle un paso, da la ruta completa** del archivo y de la carpeta: hay varias copias del repo y se confunden.
- **Beta cerrada: sin límites de gasto por invitado, pero se lleva la cuenta** para cobrarle después (28-12-2026). Todo pedido a un motor se anota a quien lo causó, y borrar un video no borra su gasto.
- **Los invitados no ven los modelos** (28-12-2026): ni nombres de modelos, motores o proveedores, ni la sección «Modelos»; sí el precio total. Se quita en el servidor, en `studio/src/server/access/invitado.ts`.

## Runware: lo que se vio con pedidos reales
Reglas y precios publicados: [`studio/docs/runware.md`](../../../studio/docs/runware.md).
- `outputFormat: "JSON"` **exige** `jsonSchema`, aunque el esquema publicado no lo diga. Va envuelto: `{ name, strict: false, schema }`. Suelto se aplica el modo estricto, y con nuestro esquema devolvió texto que no era JSON (26-12-2026, un intento de cada forma).
- `includeCost: true` devuelve en `cost` lo cobrado de verdad, también en los pedidos asíncronos.
- Un pedido rechazado al validar no se cobra.
- Medido el 26-12-2026, un pedido de cada tipo:

| Pedido | Modelo | Espera | Cobro (USD) |
|---|---|---|---|
| Texto corto | Gemini 3.5 Flash | 4 s | 0,0063 |
| Imagen | Nano Banana 2 | 13 s | 0,0690 |
| Clip de 6 s | Seedance 1 Pro Fast | 44 s | 0,1244 |
| Voz de una frase | Gemini 3.8 Flash TTS | 8–10 s | 0,0022 |
| Música de 30 s | ACE-Step 1.5 | 8 s | 0,0023 |

- Un guion completo cuesta 0,04–0,05: Gemini cobra también lo que piensa. Revisar una imagen, unos 0,026.
- La moderación de ByteDance puede rechazar un clip (`invalidProviderContent`): le pasó a Seedance 2.0 Mini con una persona realista. No se cobra y repetirlo igual no sirve (L66).
- Gemini rechazó dos videos de 16 y 23 MB («invalid argument») y aceptó uno de 11 MB y los mismos dos reducidos a 540 px (1–2 MB). El estudio no envía videos enteros; quien lo haga, que los reduzca antes.

Biblioteca del 26-12-2026, un intento por modelo. Los clips duran 4 s y parten de la misma imagen; en la muestra todos conservaron bien el termo y su marca:

| Modelo | Espera | Cobro (USD) | Nota |
|---|---|---|---|
| Nano Banana 2 (imagen) | 20 s | 0,070 | La marca y el lugar, exactos |
| Seedream 4.5 (imagen) | 38 s | 0,040 | Buena marca; cambió un poco la tapa |
| Seedance 1 Pro Fast | 40 s | 0,083 | Sin sonido |
| H3 Lite | 28 s | 0,080 | Con sonido; el más rápido |
| PixVerse V7 | 68 s | 0,280 | Habla con sonido propio |
| HappyWan | 177 s | 0,404 | Habla con sonido propio; el más lento y caro |
| Seedance 2.0 Mini | – | 0 | Rechazado por moderación |
| MiniMax Speech 2.8 (voz) | 10 s | 0,0044 | |

Videos completos:

| Video | Espera | Cobro aproximado (USD) |
|---|---|---|
| Rápido, 5 escenas narradas, 17 s | 2 min 38 s | 0,96 |
| Paso a paso, 8 escenas con persona que habla, 30 s | 3 min 40 s de producción | 4,1 (3,5 de producción) |

Tres productos inventados para México (28-12-2026), 5 escenas cada uno, sin contar la foto del producto (0,07):

| Video | Espera | Cobro aproximado (USD) |
|---|---|---|
| Entrevista en la calle, 24 s | 3 min 55 s | 2,35 |
| Plastilina con guion propio, 24 s | 2 min 5 s | 1,14 |
| Anuncio con coro, 28 s | 2 min 35 s, más 75 s por rehacer un clip | 1,41 |

Un clip hablado costó 0,28 de media y uno mudo, 0,07: hablar a cámara es lo que encarece.

## Cómo pedir imágenes, clips y voz
- **Las fotos del producto solo van a las escenas donde sale.** Si las recibe, el modelo lo pone aunque el texto hable de otra cosa (L65).
- **Un solo ejemplar por escena**, y nadie lo toca si está apoyado: si no, aparece duplicado.
- **La marca, entera y de frente, o que no se vea.** Un encuadre que la corta la convierte en otra palabra («SUN»).
- **Una descripción escrita no basta para repetir a una persona:** cada imagen inventa otra cara. En los videos rápidos, la primera imagen donde sale un personaje es ahora la referencia de las demás (L70). Falta comprobarlo con un video real.
- **ACE-Step no siempre canta toda la letra:** en ZUMBI faltaron los dos primeros versos y dijo «Sombí» (28-12-2026, un intento). El estudio ya la transcribe con Gemini y pide otra si falta un verso (L71); cuesta menos de 0,02 USD.
- **Los clips se miran, pero no se rehacen solos:** la revisión avisa y la persona decide, porque un clip cuesta de 0,15 a 0,50 USD. Con Grok Bot no se miran, para no gastar cuota.
- **La marca puede confundirse con otra palabra:** «ZUMBI» convirtió a un hombre en zombi al animar la imagen. Todos los pedidos aclaran ya que es solo un nombre (L69).
- **Gemini puede escribir un guion entero sin tildes,** y se ve en los subtítulos. El estudio ya lo pide otra vez (L68).
- **Pide que sobre los objetos no aparezcan letras ni dibujos nuevos.** Un clip mudo de crochet llenó el termo de símbolos falsos a mitad de la toma.
- **Repite la descripción de cada personaje con las mismas palabras**, también si es un muñeco: en el video de crochet cambió de una escena a otra.
- **Una narración es un solo pedido de voz.** Escena por escena, la misma voz varió entre 125 y 200 Hz; en una toma, entre 137 y 148 (L64). En los clips hablados con una persona de referencia varió poco (174–205 Hz).
- **Hombre o mujer no se elige:** en Crear video cada tono trae uno fijo (`defecto` en `runware/modelos.ts`: Enérgica y Cercana, hombre; Cálida y Alegre, mujer). En Paso a paso sale de la descripción de la persona. En los videos cantados el tono solo va como indicación en el pedido de la canción; canta otra voz (leído en el código, 28-12-2026).
- **Las muestras de voz** (`audio/muestras.ts`) se guardan como `muestra-voz-*` y no se borran. La clave sale del pedido exacto y de `locutor` (modelo y voz), así que cambiar la frase, el tono, el país o el modelo crea otra. Su gasto queda en el grupo del mismo nombre, no en el de un video.
- **Un sonido que tarda en crearse se pide con la dirección en `<audio>` y `play()` en el mismo clic.** Si primero se espera a la respuesta, el navegador del celular puede negarse a reproducirlo. Falta probarlo en un teléfono real (28-12-2026).
- **Los letreros del fondo salen con palabras inventadas** («TIENDIARONDEJDA») en calles y tiendas. Los pedidos piden ya que vayan lisos o desenfocados (L75). Falta verlo en un video real.
- **En cada escena habla uno solo:** si dos momentos del relato son de personas distintas, no los juntes en una escena, porque una se queda sin hablar (L77).

## Calidad y precio (28-12-2026)
- El 2K solo existe con PixVerse V7, así que solo lo admiten los estilos donde todos los clips hablan. Con clips mudos, el tope es 1080p de Seedance 1 Pro Fast.
- Cada motor dice qué calidades admite con `calidades(pedido)`; el que no lo dice solo hace 720p. El motivo que lee la persona no nombra modelos, porque los invitados no deben verlos.
- La 720p no se escribe en los pedidos (`conCalidad`): así los guardados y sus huellas no cambian.
- Una entrevista de 3 escenas estimada en 1,61–2,37 USD costó 1,0855: las revisiones de imagen y clip gastan la mitad que un guion, y los clips hablados duraron unos 4 s, no 5 (L78).
- El rango de precio sale de los intentos: hasta 3 imágenes por escena y las revisiones. Los clips no se rehacen solos y casi no varían. El plan para cobrar con créditos está en `docs/cobros.md`; en la beta cerrada los invitados no tienen límite, solo se lleva la cuenta (decisión de la persona dueña).
- Sin medir: si una imagen inicial más grande mejora los clips en 1080p y 2K. Hoy sale a 768 × 1376.

## Lo que el estudio todavía no hace
- La revisión de clips (L71) dio un aviso falso en su primer video real (L76). El umbral nuevo falta comprobarlo con clips reales: mira cada clip antes de entregar.
- Los subtítulos cambian de altura según lo que la revisión vio en la imagen inicial (L74). Si en el clip la marca se mueve mucho, aún pueden taparla. Sin revisión, van a la altura de siempre.
- El tiempo de cada palabra del subtítulo es estimado.

## Grok Bot: límites
- Ve unos 4000 caracteres del aviso, entrega música de 15 s como máximo y a veces acepta un pedido y no responde nunca (L58, L59, L60).
- La voz la hace con Piper (`es_MX-claude-high`, automática y mexicana), no con el sonido de un video. No tiene la voz «cercano» ni una boliviana (27-12-2026).
- Pide la narración entera en una ejecución: 24 s de voz llegaron en 103 s. Cinco voces a la vez tardaron entre 6 y 14 minutos (L67).
- El primer video completo (SUMAQ, 5 escenas) tardó 18 min y usó 26 ejecuciones: 5 imágenes, 6 textos, 5 clips y 10 voces, 5 de ellas repetidas por no esperar. Con una sola narración serían unas 17.
- Tiene una cuota semanal, y las pruebas de diciembre de 2026 la agotaron.

## Publicar en Railway (28-12-2026)
- **Nada se publica solo.** Railway no está conectado a GitHub, porque solo el dueño del repo puede instalar su app. Después de integrar un cambio de `studio/`, súbelo desde el Mac.
- Sube una copia limpia de `origin/main`, nunca la carpeta de trabajo, para que no viaje ningún `.env`: `D=$(mktemp -d); git archive origin/main | tar -x -C $D && railway up $D --path-as-root -p <proyecto> -e <entorno> -s <servicio> --ci`. Va la raíz del repo, porque el servicio ya usa `studio` como carpeta raíz. Tarda 1–2 min.
- Publicar reinicia el servidor: hazlo cuando no haya videos generándose. Después comprueba `/api/health`.
- Con una `ESTUDIO_CLAVE` de menos de 12 caracteres, el estudio responde 503 en todo menos en `/api/health`: que la salud esté bien no prueba que se pueda entrar.
- Sin uso se durmió a los 7 minutos, y la primera visita lo despertó en 3,3 s. Falta comprobar que no se duerma a mitad de un video.
- Las copias de seguridad automáticas del volumen exigen el plan Pro; con el Hobby no hay.

## Página «Ejemplos» (28-12-2026)
- La lista está en `studio/src/server/ejemplos/lista.ts` y los archivos, en el bucket R2 con claves `ejemplo-*`. No van en el repo, que es público. Sin R2 la página sale vacía.
- Para sumar uno: sube el archivo al bucket (videos en H.264 con `+faststart`, y una portada JPG) y agrega su línea. Solo se muestran los que tienen archivo.
- Cada video completo dice qué modelo hizo cada parte: lo pidió la persona dueña (28-12-2026).
- Los ejemplos usan productos distintos e inventados, útiles en México, no solo SUMAQ (28-12-2026).
- Pon solo tiempos y costos medidos; si falta el dato, déjalo fuera.

## Diseño de la interfaz (28-12-2026)
- **Lo pedido:** parecido a SendyPro, sin copiar su paleta. De SendyPro se toma la estructura: menú lateral por grupos, botones redondeados y portada con el flujo a la vista.
- **Lo propio:** jade para lo principal, mango solo en el botón de la portada, y las cinco barras de la historia (gancho, problema, producto, resultado, oferta) como marca. Títulos en Bricolage Grotesque y texto en Figtree, servidos por la propia aplicación.
- Los colores están en `studio/src/web/styles.css`; ninguna pantalla define los suyos. Una pantalla nueva entra sola en el menú con `label`, `grupo` e `icono`.
- Las imágenes de la portada son videos reales de «Ejemplos», nunca adornos.
- Se revisa en claro y oscuro, a 1280, 390 y 320 px, con axe y sin desborde lateral.

## Guía para usuarios nuevos (28-12-2026)
- Los textos y lo que ilumina cada parada están en `studio/src/web/guia/recorridos.ts`. Sale sola una vez en Inicio, Crear video, Paso a paso y el detalle de un video; «Ver la guía» la repite. Saltarla la quita en todas.
- Si cambia una clase señalada, la guía no se abre sola: lo detecta `studio/e2e/guia.spec.ts`. Las demás pruebas de navegador arrancan como quien ya la vio.
- **Pedido de la persona dueña:** no generar videos mientras no esté. Se prueba con el motor simulado.

## Modos administrador e invitado (28-12-2026)
- Una ruta nueva con un id debe decir de quién es (`recursoDe`), y una que muestre modelos debe ser solo del administrador: `studio/tests/t32-modos.test.ts` recorre la API como invitado y falla si aparece un nombre.
- Lo nuevo que gaste se atribuye solo si corre dentro de un trabajo de la cola. Para que tenga nombre en «Gasto por invitado», anótalo con `ctx.services.recursos.anotar(grupo, tipo, título)`.
- El reparto de la cola corre dentro de la visita que lo despertó: quién paga se lee del trabajo, no de la visita.

## Duración escrita por la persona (28-12-2026)
- **Lo pidió la persona dueña:** cualquier duración, de 10 segundos a 3 minutos. La de cada tarjeta es una sugerencia, no un límite.
- Las cuentas están en `studio/src/server/script/duracion.ts` (y `v2/projects/medidas.ts`). Lo cantado empieza en 30 s, que es lo mínimo del modelo de música.
- El guionista solo recibe un mínimo de palabras cuando la duración se escribió a mano. Con solo un máximo, los videos salían hasta 28 % más cortos.
- Un clip en el que alguien habla se pide en segundos enteros: una palabra de más en cada una de 35 escenas suma medio minuto.
- Una narración de 36 partes se corta por sus pausas si las de entre partes son claramente más largas que las de dentro (en simulación, 0,9 s sirve y 0,7 s no). Si no, se pide de nuevo por partes. Con la voz real de 3 minutos falta comprobarlo.

## Llamada a la acción a medida (28-12-2026)
- **Pedido de la persona dueña:** «absolutamente customizada», con texto o con imagen. Sin nada escrito, el cierre es el de siempre.
- La IA solo decide el diseño (fondo, formas y dónde va cada cosa, en porcentajes); el código escribe los textos, los separa y corrige el contraste. Así nunca salen letras inventadas ni cortadas.
- El contraste se mide sobre el fondo ya dibujado, no sobre el color que dice el diseño: con una foto detrás el color declarado no sirve.
- El diseño se pide una vez por pedido o proyecto. Si no sale, el video lleva el cierre de siempre y lo avisa.
- Cambiar el cierre de un video hecho no rehace clips: en «Mis videos» desde su tarjeta; en Paso a paso, desde Datos, aprobando otra vez los pasos siguientes.

## Borrador animado (28-12-2026)
- **Pedido de la persona dueña:** ver el video antes de pagar los clips. En Crear video viene marcado; por la API hay que mandar `boceto: true`. En el código se llama `boceto`, porque `borrador` ya es el formulario a medio llenar.
- Los clips ya están en la cola, pero dependen de un trabajo `aMano` (`v1.aprobacion`) que nadie ejecuta: solo lo termina `cola.completar`. Por eso la espera sobrevive a un reinicio, no ocupa puesto y no vence.
- `cola.idle` no termina mientras un video espera aprobación: en las pruebas se pregunta por el estado.
- Al cambiar algo antes de aprobar se cancelan los clips reemplazados (`descartarReemplazados`): si no, saldrían todos al aprobar.
- Un clip hablado crea su propia voz, así que en el borrador va sin sonido. No se paga una de reemplazo.
- «Paso a paso» no lo tiene: su producción encola imágenes y clips juntos y no se detiene entre ellos.

## Cómo probar
- Un simulador más permisivo que el servicio real esconde fallos. Cuando el servicio rechace algo, haz que `studio/tests/runware-falso.ts` lo rechace el mismo día (L58, L59, L62).
- Un motor nuevo se prueba también por la puerta de entrada: presupuestar y crear un video de cada temática, no solo pedidos sueltos (L63).
- Un pedido real de cada tipo: `npm run probar-motor -- --motor runware --tipo texto` (con `--solo-costo` no gasta).
- Para saber lo que cobra una prueba, agrega `includeCost: true` a cada tarea, suma `cost` por id de tarea y corta al llegar al tope.
- Pedirle a Gemini que revise un video sirve para transcribir y encontrar textos rotos, pero ve dedos deformes donde no los hay. Confirma cada defecto en el cuadro.
- El estudio necesita un servidor siempre encendido, con FFmpeg y disco: no puede publicarse en Cloudflare Pages.
- **Antes de abrir un PR, siempre las dos suites:** las de unidad en tres partes y las de navegador a la vez (poco más de un minuto). Los números que ve la persona solo se comprueban en las de navegador (L72).
