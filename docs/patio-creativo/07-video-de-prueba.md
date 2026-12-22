# 07. Video de prueba real (V1)

Marcas de evidencia: ver [README](README.md#niveles-de-evidencia). Es **un solo video**: los tiempos y las duraciones no son promedios.

## Pedido

Producto inventado ("Licuamás", licuadora portátil), sin fotos, 21-12-2026.
`mecanismo-3d`, 6 clips, `economica`, voz `cercano`, país PE, destino `whatsapp`, sin precio. Usó el video gratis del mes: cotización de 0 créditos.

## Costo en créditos

| Concepto | Créditos |
|---|---|
| **Cobrado** | **0**: usó el video gratis del mes [OBS] |
| Saldo antes y después | 10 000 [OBS] |
| Precio base si fuera pagado | 3600 (6 × 600). El botón "Volver a producir" muestra lo mismo [OBS] |
| Segundos extra, a 130 cada uno | unos 650 sin contar la tarjeta final, o 1540 contándola [INF] |
| **Total estimado si fuera pagado** | **entre 4250 y 5140** [INF] |

`liquidado` sigue en `false`, así que no se descarta un cobro posterior por los segundos extra. El video gratis de diciembre ya está gastado (`videoGratisDelMesDisponible: false`). Tarifas y fórmulas en [05-creditos.md](05-creditos.md#video-gratis-y-segundos-extra).

## Modelo de IA usado

**SendyPro no lo revela.** No aparece en el registro del video (MCP), en su página dentro de la app, en el código de esa sección ni en el MP4 [OBS]. Lo único confirmado son sus etiquetas: `mecanismo-3d`, calidad `economica`, 6 clips.

El archivo sí deja una pista. Cada clip se pasó a 30 fps repitiendo cuadros a intervalos regulares. Al descontar los repetidos quedan los cuadros originales:

| Escena | Cuadros en el MP4 | Originales [OBS] | Clip de origen a 24 fps [INF] | Aceleración [INF] |
|---|---|---|---|---|
| 1 | 121 | 121 | 5 s | 1,25× |
| 2 | 174 | 145 | 6 s | 1,04× |
| 3 | 176 | 145 | 6 s | 1,03× |
| 4 | 156 | 145 | 6 s | 1,16× |
| 5 | 135 | 121 | 5 s | 1,12× |
| 6 | 109 | 97 | 4 s | 1,11× |

- Las cuentas dan justo `24 × segundos + 1`: 97, 121 y 145. En la escena 1 no hay repetidos y el 121 es menos seguro: si se descartaron cuadros, no se nota.
- **Cómo parece trabajar [INF]:** genera la voz, redondea su duración al segundo de arriba, pide un clip de ese largo y lo acelera hasta que calza. Se cumple en las 6 escenas.
- **Qué modelos encajan [INF]:** uno que entregue 24 fps y acepte clips de 4, 5 y 6 s.
  - Seedance 1.x encaja: [24 fps y de 2 a 12 s](https://docs.byteplus.com/docs/ModelArk/1587798).
  - Seedance 2.0 también encaja en duración: [de 4 a 15 s](https://fal.ai/models/bytedance/seedance-2.0/fast/image-to-video).
  - LTX-2 encaja solo si SendyPro lo aloja por su cuenta: el modelo abierto [admite 121 cuadros a 24 fps](https://huggingface.co/docs/diffusers/api/pipelines/ltx2), pero [Replicate](https://replicate.com/lightricks/ltx-2-fast) y [fal.ai](https://fal.ai/models/fal-ai/ltx-2.3/image-to-video) piden 6 s como mínimo.
  - Veo 3.1 encaja mal: [solo acepta 4, 6 u 8 s](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/models/veo/3-1-generate), y aquí hay clips de 5 s.
  - Otros modelos no se revisaron. Esto **reduce la lista, no identifica al modelo**.
  - HappyWan también encaja: el [ejemplo de fal.ai](https://fal.ai/models/alibaba/happy-wan/image-to-video) tiene 121 cuadros a 24 fps, la misma huella, y acepta de 2 a 45 s. La huella no es exclusiva de un modelo.
  - Precios de estos modelos: [08-precios-modelos.md](08-precios-modelos.md).
- De la voz, la música y las imágenes no hay ninguna pista.

Para saberlo con certeza hay que preguntar a SendyPro qué modelos usa la calidad Económica.

## Tiempos [OBS]

| Momento | Hora (UTC) | Desde el inicio |
|---|---|---|
| Creado | 21:43:29 | 0 s |
| Guion listo, empieza `imagenes` | 21:44:09 | 40 s, como máximo |
| Etapa `clips` (progreso 40) | 21:45:09 | 100 s, como máximo |
| Etapa `montaje` (progreso 90) | 21:45:43 | 134 s |
| `completado` | 21:46:10 | **161 s** |

El progreso va por tramos: `imagenes` 3–34 observado, `clips` 40–70, `montaje` 90, fin 100. No apareció `guion_listo`: pasó de `dirigiendo` a `produciendo`.

Seis clips en cerca de un minuto o menos: se generan en paralelo y con un modelo rápido [INF].

## Archivo entregado [OBS]

| Dato | Valor |
|---|---|
| Tamaño y duración | 22,5 MB, 35,87 s |
| Video | H.264 High, 1080×1920, 30 fps, 4,8 Mb/s |
| Audio | AAC-LC, 48 kHz, estéreo, 161 kb/s |
| Volumen | −14,0 LUFS integrado, rango 1,6 LU |
| Contenedor | `Lavf58.76.100`, `Lavc58.134.100` |
| Codificador | x264 core 163, CRF 20, `ref=1 subme=2 trellis=0 rc_lookahead=10` |

Lo que se deduce [INF]:

- **La codificación final la hace FFmpeg** de la serie 4.4 (esas versiones de Lavf y Lavc), con ajustes que coinciden con el preset `veryfast`. No descarta otra herramienta para componer capas antes.
- El volumen está normalizado a −14 LUFS, el valor habitual en redes.
- El archivo no trae marcas que nombren al modelo de video, voz o música.

## Duración: la voz manda [OBS]

| Escena | Guion | Real |
|---|---|---|
| 1 | 2,8 s | 4,03 s |
| 2 | 3,2 s | 5,80 s |
| 3 | 3,2 s | 5,87 s |
| 4 | 2,8 s | 5,20 s |
| 5 | 2,8 s | 4,50 s |
| 6 | 2,2 s | 3,63 s |
| Tarjeta final | 5,0 s | 6,83 s |
| **Total** | **22 s** | **35,87 s** |

- El guion salió con más texto del que cabía y el sistema lo avisó: "6 escenas tienen más texto del que cabe en su tiempo; la voz las alargará".
- La app estima de 24 a 28 s para 6 clips. **Aquí se quedó corta por 8 s.**
- No hay pausas congeladas, solo cuadros repetidos sueltos por la conversión a 30 fps. El clip parece pedirse al segundo entero de arriba y luego acelerarse. Ver [Modelo de IA usado](#modelo-de-ia-usado).

## Qué se ve [OBS]

- Cada escena es **un plano continuo con cámara en movimiento**, sin cortes internos. Los cortes entre escenas son secos.
- El producto mantiene el color y el estilo aunque no se subió foto, pero cambia de forma y de piezas; en la 4 se vuelve una jarra. Ver [Defectos por escena](#defectos-por-escena). Sugiere una imagen o descripción de referencia común [INF].
- Aparecieron hielos que nadie pidió. La IA agrega detalles que el brief no menciona.
- Subtítulos de 2 a 4 palabras, blancos en mayúsculas, con la palabra que suena en amarillo. Requiere saber el instante de cada palabra [INF].
- La tarjeta final no lleva subtítulos.

### La tarjeta final es una imagen generada

Corrige lo que suponíamos antes. No es una plantilla con texto: es un anuncio completo (persona con el producto, titular, oferta, botón de WhatsApp y tres iconos de beneficios) con un zoom muy leve. Incluye un lema, "Tu batido fresco en cualquier lugar sin complicaciones", que no está en `guion.cierre`. Todo indica que la crea un modelo de imagen con el texto incluido [INF]. El texto salió sin errores.

## Evaluación de calidad

**Nota general: 6,5 / 10.** Se ve profesional y sirve como borrador, pero no se debe publicar así: en la escena 4 el producto se convierte en otro.

Las notas son un juicio nuestro, hecho sobre un cuadro por segundo y ampliaciones de los momentos dudosos. Los defectos listados sí se ven en los cuadros [OBS].

| Aspecto | Nota | Motivo |
|---|---|---|
| Imagen (luz, texturas, color) | 8,5 | Aspecto de 3D de cine, paleta verde y cobre coherente |
| Movimiento | 7 | Cámara fluida. Los cuadros repetidos pueden dar un tirón leve en planos rápidos |
| **Consistencia del producto** | **4** | Cambia de forma y de piezas entre escenas, y dentro de una |
| Lógica de lo que se ve | 5 | Varios objetos imposibles o sin explicación |
| Guion | 8 | Pregunta, problema, mecanismo, resultado y oferta, en orden claro |
| Relación entre voz e imagen | 6,5 | Buena en las escenas 3 a 5, floja en la 2 y la 6 |
| Subtítulos | 8 | Legibles y sin faltas en los cuadros vistos. Tapan el botón en las escenas 5 y 6 |
| Tarjeta final | 8,5 | Texto correcto, oferta y botón claros. Algo cargada, y casi quieta casi 7 s |
| Audio | sin nota | Solo se midió, no se escuchó |

### Defectos por escena

| Escena | Segundos | Qué falla | Gravedad |
|---|---|---|---|
| 1 | 1,6–2,4 | Asoma una segunda mano detrás y la mochila sale volando | Media |
| 2 | 4–8 | La "licuadora grande" es una base sin sentido, con una jarra doble apoyada al lado | Media |
| 2 | 8–9,8 | La voz habla de comprar en la calle, pero se ve una pared y alguien que cruza una puerta | Media |
| 3 | 10–14 | Caen hielos que ni el guion ni la voz mencionan | Baja |
| **4** | **18–20,9** | **El vaso portátil se vuelve una jarra de cocina con pico y asa lateral, sin tapa y desbordándose**, justo cuando la voz dice "de bolsillo" | **Alta** |
| 5 | 21–25 | El batido pasa de naranja con trozos a rosado liso, y sube de nivel solo | Media |
| 5 y 6 | 21–27 | Aparece un eje que baja de la tapa y no estaba en la escena 3. En la 6 desaparece a mitad del plano | Media |
| 6 | 25,4–29 | El vaso está vacío mientras se anuncia la oferta | Baja |
| 3, 5 y 6 | varios | El puerto parece USB-A, aunque se anuncia USB-C | Media: contradice un dato de venta |

### Lo que el revisor automático no vio

`revision` dio similitud 1 y ningún aviso, con el defecto de la escena 4 presente. Lo que sabemos es que compara la voz con el guion. Si también revisa la imagen, este cambio se le pasó. **Hace falta revisión humana antes de publicar.**

### Audio, solo medido [OBS]

- Volumen de −14,0 LUFS y pico real de −0,9 dBFS: nivel correcto para redes, sin saturación aparente.
- Hay sonido estéreo, muy por debajo de la voz, durante todo el video. Sugiere música o efectos de fondo [INF].

### Cómo mejorarlo

1. Subir fotos reales del producto. Aquí no se subió ninguna; debería ayudar a la consistencia, pero no lo probamos.
2. Escribir en `indicaciones` lo que no debe cambiar: "vaso cilíndrico con tapa, sin asa lateral ni pico, puerto USB-C".
3. Acortar el guion para no pagar segundos extra.
4. Revisar la escena 4 antes que nada. Rehacer el video en V1 se cobra entero: 3600 créditos de base.

No hay con qué comparar: es un solo video, en Económica. No sabemos si la calidad Normal corrige estos defectos.

## Control de calidad y cobro [OBS]

- `resultado.revision`: `{disponible: true, similitud: 1, avisos: []}`. Voz 100 % fiel al guion.
- `resultado.tiempos` y `resultado.costo`, que el código de la app sabe mostrar, no llegaron a esta cuenta.
- `cobro` minutos después de terminar: `{creditos: 0, gratis: true, liquidado: false, base: null, segundosExtra: null}`. El saldo no cambió. Ver [05-creditos.md](05-creditos.md#video-gratis-y-segundos-extra).

## Sin comprobar

No se escuchó el audio: solo se midió. No se sabe cómo suena la voz, y que haya música es una inferencia.
