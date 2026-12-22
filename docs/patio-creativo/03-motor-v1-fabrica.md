# 03. Motor V1: la Fábrica

Marcas de evidencia: ver [README](README.md#niveles-de-evidencia).

## Idea

Un **carrito** con varias temáticas y cantidades. Todos los videos se producen en paralelo, sin pasos de aprobación. Un pedido devuelve un `loteId`.

## Recorrido en la app [WEB]

Temática → (tu video, solo al clonar) → guion → negocio → duración y voz → ángulos → crear.

Con guion propio se omite el paso de ángulos.

El paso Temática se vio en Sendy 4.0 [OBS]; los demás se leyeron en el código. En 4.0 se abre desde "Mis videos animados, clonados y anteriores".

## Temáticas [OBS]

| id | Estilo | Voz | Duración ideal (s) |
|---|---|---|---|
| `entrevista-callejera` ★ | personas | personas | 22–32 |
| `gancho-fantastico` | personas | personajes | 15–22 |
| `objeto-habla` | animada | personajes | 22–32 |
| `esqueleto` | animada | narrador | 20–30 |
| `plastilina` | animada | narrador | 22–32 |
| `crochet` ★ | animada | narrador | 22–32 |
| `documental-3d` | animada | narrador | 22–32 |
| `bloques` | animada | narrador | 22–35 |
| `mecanismo-3d` | animada | narrador | 30–45 |
| `microhistoria` | animada | personajes | 30–45 |
| `musical` | musical | canción | 30–45 |
| `historia-musical` | musical | canción | 30–60 |
| `clonar` | según referencia | según referencia | según referencia |

★ marcada como recomendada. La app conserva código para otra temática, `dibujado` (escenas hechas con código, precio fijo), que ya no está en el catálogo: su función pasó a V2 [WEB] [INF].

Cada temática trae una **estructura narrativa**, no solo un estilo visual. Ejemplo: `esqueleto` siempre cuenta el día 1, el 7 y el 30 del problema.

## Entrada [DOC]

- `brief`: `marca`, `queVende`, `publico`, `dolor` y `oferta` son obligatorios. Los tres últimos dejan de serlo con `guionPropio`.
- Opcionales: `comoFunciona` (lo que se verá en escena), `beneficios`, `pais`, `destino`, `mostrarPrecio`, `precio`, `prohibido`, `indicaciones`, `fotosProducto`.
- `carrito[]`: `tematica`, `cantidad` o `angulos`, `clips` (3 a 15, por defecto 6), `voz`, `indicaciones`, `guionPropio`.
- Voces: `energico`, `cercano`, `calida`, `alegre`. Países: PE, MX, CO, EC, BO, CL, LA.

Límites de caracteres del catálogo [OBS]: `marca` 100, `queVende` 500, `comoFunciona` 1200, `publico` 200, `dolor` 800, `oferta` 300, `precio` 100, `prohibido` 800, `indicaciones` 1500, `guionPropio` 2500, y hasta 6 `beneficios` de 120. Las fotos pesan menos de 12 MB cada una [WEB].

`destino` cambia el botón final [OBS]: `whatsapp` ("Escríbenos por WhatsApp"), `mensaje` ("Envíanos un mensaje"), `web` ("Compra aquí") y `boton` ("Pide el tuyo aquí").

## Ángulos

Un ángulo es motivación + gancho + situación. Pedirlos es gratis, con tope de 60 pedidos por hora por cuenta [DOC].

- Se piden 5. La persona conserva los que le gustan y cambia el resto.
- El cliente manda en `evitar` los ya mostrados (guarda los últimos 40), para que no se repitan [WEB].
- Cada ángulo elegido es un video y reemplaza a `cantidad`.
- Por MCP no hay herramienta de ángulos: se espera que **el agente los escriba** y los pase en `carrito[].angulos` [OBS].

## Estados y etapas [WEB]

```mermaid
stateDiagram-v2
  [*] --> en_cola
  en_cola --> dirigiendo
  dirigiendo --> produciendo
  dirigiendo --> guion_listo
  guion_listo --> produciendo
  produciendo --> completado
  produciendo --> fallido
```

Los nombres de estado están confirmados. Las flechas son nuestra lectura del flujo; en particular, no sabemos cuándo se usa `guion_listo`.

| Etapa de `produciendo` | Qué hace |
|---|---|
| `imagenes` | Imágenes clave y voces. Son N+1: una por escena más la tarjeta final |
| `clips` | Anima cada escena; las personas se mueven y hablan |
| `montaje` | Une escenas, voz, subtítulos y tarjeta final |

Patrón resultante: **imagen fija primero, luego imagen a video**. Permite controlar el producto y el estilo antes de pagar el clip [INF].

## El guion

- `titulo`, `angulo`.
- `escenas[]`: `numero`, `inicio`, `fin`, `objetivo` (`gancho`, `problema`, `producto`, `resultado`, `oferta`), `tipo` (`narrador`, `dialogo`, `cancion`, `mudo`), `hablante`, `voz` (texto dicho), `queSeVe`.
- `cierre`: `titular`, `oferta`, `detalle`, `llamado`, `voz`, `inicio`, `fin`.
- `copy`: `titulo`, `textoPrincipal`, `mensajePrecargado`. Listo para Meta Ads.

El cierre es una **imagen de anuncio completa, con el texto incluido**, animada con un zoom leve. En el video de prueba traía un lema que no está en estos campos, así que son la base de la imagen, no su contenido exacto. Ver [07-video-de-prueba.md](07-video-de-prueba.md#la-tarjeta-final-es-una-imagen-generada).

### Guion propio

Reparte tus palabras en escenas sin cambiarlas. Solo corrige ortografía, convierte cifras a palabras ("S/ 50" → "cincuenta soles") y agrega un llamado final si falta. Una línea en blanco marca un corte de escena.

## Control de calidad

- El resultado trae `revision.similitud`: qué tan fiel es la voz al guion. La app lo muestra como "Voz revisada: X % fiel al guion" [WEB]. Lo lógico es que transcriban el audio y lo comparen [INF].
- `revision.avisos[]` y `avisosGuion[]` listan advertencias.
- `resultado.tiempos` y `resultado.costo` miden cada producción: segundos por etapa, costo de clips en USD, costo de IA, imágenes y **caracteres de voz**. Cobrar por caracteres es típico de un servicio de texto a voz aparte [INF].

## Clonar un anuncio

1. Subir el video: MP4, MOV o WebM, hasta 80 MB. Se usan los primeros 2 minutos.
2. Análisis de 20 a 40 s. Devuelve `formato`, `gancho`, `estructura[]` (`segundos`, `funcion`, `queSeVe`), `ritmo`, `tono`, `estiloVisual`, `voz` y `aspecto`.
3. Se produce con esa estructura y tu producto. Declaran que no copian frases ni marca.

`clonar` va solo: no se combina con otras temáticas. Por MCP no hay forma de subir la referencia; solo app y API [DOC].

## Fórmulas del cliente web [WEB]

| Cálculo | Fórmula |
|---|---|
| Duración estimada de N clips | de `3,3·N + 4` a `3,9·N + 5` s. En el video de prueba se quedó corta: 28 s como máximo, 35,9 s reales |
| Duración enviada | `3·N + 4`, limitada entre 15 y 60 |
| Largo de cada clip | El de la voz, redondeado al segundo de arriba, y luego acelerado para calzar [INF]. Ver [07](07-video-de-prueba.md#modelo-de-ia-usado) |
| Segundos de un guion propio | `palabras / 2,4` |
| Clips ideales para un guion | `segundos / 4` |
| Clips mínimos para un guion | `segundos / 7`, hacia arriba |
| Clips para igualar una referencia | `segundos / 3,6` |

## Endpoints internos de la app [WEB]

Prefijo `/video-anuncios`. Requieren sesión; no se llamaron.

| Método y ruta | Uso |
|---|---|
| `GET /` | `{habilitado, catalogo, cobro, videos}`. La lista se consulta cada 4 s si hay trabajos activos |
| `POST /` | Crea el carrito |
| `GET /:id` | Estado (cada 3 s) |
| `POST /anticipar` | Adelanta trabajo de `dibujado` antes de confirmar |
| `POST /angulos` | Propone ángulos |
| `PUT /:id/guion` | Guarda cambios del guion y vuelve a producir |
| `POST /:id/producir` | Produce otra vez |
| `POST /:id/rehacer` | Reescribe con `{nota, costoAceptado}` |
| `POST /:id/cancelar`, `POST /cancelar-activos` | Cancela uno, un lote o todos |
| `GET /:id/video`, `GET /:id/escenas/:n` | MP4 y miniatura de escena |
| `POST /fotos`, `POST /referencias` | Subidas |
| `GET /referencias/:id/analisis` | Análisis del clon (`reintentar=1` lo repite) |

Errores con código: `ERR_VIDEO_ANUNCIO_ACTIVO`, `ERR_VIDEO_ANUNCIO_NO_ENCONTRADO`, `ERR_VIDEO_ANUNCIO_NO_HABILITADO`, `ERR_CREDITOS_DISENADOR_INSUFICIENTES`.
