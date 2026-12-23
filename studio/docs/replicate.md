# Usar Replicate en el estudio

Motor opcional y de pago: hace imágenes y clips. Sin clave no aparece como disponible y nada más cambia. **Todavía no se ha probado con una cuenta real**; las pruebas usan un servidor local que lo imita.

## Variables

| Variable | Valor |
|---|---|
| `REPLICATE_API_TOKEN` | La clave de tu cuenta de Replicate |
| `MOTOR` | `replicate` solo si quieres que sea el motor por defecto. Los textos, las voces y la música los hace entonces Grok Bot. El motor simulado (`mock`) nunca completa a uno de pago |
| `REPLICATE_MODEL_VIDEO` | Opcional. Vacío = `pixverse/pixverse-v7` |
| `REPLICATE_MODEL_IMAGE` | Opcional. Vacío = `google/nano-banana-2` |

## Modelos

Precios y entradas leídos el 2026-12-22 en la página de cada modelo. Están en [`modelos.ts`](../src/server/engines/replicate/modelos.ts); para agregar otro basta con una entrada más.

| Modelo | Precio (USD) | Segundos | Primer cuadro | Referencias | Sonido |
|---|---|---|---|---|---|
| [pixverse/pixverse-v7](https://replicate.com/pixverse/pixverse-v7), 720p | 0,07112/s | 1 a 60 | Sí | 30 | Sí |
| [minimax/h3-lite](https://replicate.com/minimax/h3-lite), 768P | 0,02/s | 4 a 15 | Sí | 9, solo con R2 | No |
| [bytedance/seedance-2.0-mini](https://replicate.com/bytedance/seedance-2.0-mini), 720p | 0,09/s | 4 a 15 | Sí | 9 | Sí |
| [bytedance/seedance-1-pro-fast](https://replicate.com/bytedance/seedance-1-pro-fast), 720p | 0,025/s | 2 a 12 | Sí | No | No |
| [google/nano-banana-2](https://replicate.com/google/nano-banana-2), 1K | 0,067/imagen | – | – | 14 | – |
| [bytedance/seedream-4.5](https://replicate.com/bytedance/seedream-4.5), 2K | 0,04/imagen | – | – | 14 | – |

- **H3 Lite está a mitad de precio hasta el 2026-12-31.** Desde 2027 el costo se estima a 0,04/s, el doble.
- H3 Lite no tiene un campo de sonido documentado, así que se trata como mudo. Pide direcciones públicas para las referencias; el primer cuadro sí se puede subir.
- La descripción de PixVerse V7 habla de 15 s como máximo y de un recargo por sonido. Su esquema admite 60 s y su tabla de precios incluye el sonido: seguimos estas dos últimas.
- El esquema de Seedance 2.0 Mini no fija un mínimo claro (admite -1); usamos 4 s, como en [08](../../docs/patio-creativo/08-precios-modelos.md#duraciones-que-aceptan).

## Cómo ajusta los pedidos

- **Duración:** sube al siguiente segundo admitido para no cortar la escena. Si pasa del máximo usa el máximo, y si pasa del doble avisa antes de gastar.
- **Aspecto:** el más parecido. 4:5 pasa a 3:4 en video.
- **Primer cuadro:** el clip toma su aspecto. Seedance 2.0 Mini es la excepción: recibe además el aspecto pedido, porque si falta usa 16:9. Las demás fotos no se envían, porque los modelos usan un primer cuadro o referencias, no ambos.
- **Voz:** lo que dice la persona se añade al texto. La voz elegida no se envía; estos modelos no tienen ese campo.
- Lo que un modelo no sabe hacer falla con `unsupported: …`, sin pagar ni repetir.

## Llamadas

- **Crear:** `POST /models/{owner}/{name}/predictions`, sin versión porque todos son [modelos oficiales](https://replicate.com/docs/topics/models/official-models). Un modelo que no lo sea necesita `version`. [Referencia](https://replicate.com/docs/reference/http).
- **Imágenes de entrada:** se suben con `POST /files`, hasta [100 MB](https://replicate.com/docs/topics/predictions/input-files). Así funciona también con el disco local.
- **Resultado:** se descarga al terminar, porque Replicate [borra todo al cabo de una hora](https://replicate.com/docs/topics/predictions/data-retention). Si el estudio estuvo apagado más tiempo, el trabajo falla con un aviso y tú decides si pagar otro.
- **Límites:** [600 creaciones por minuto](https://replicate.com/docs/topics/predictions/rate-limits), menos con poco saldo. Con 429 espera lo que pide Replicate, hasta tres intentos.
- **Estados:** [ciclo de una predicción](https://replicate.com/docs/topics/predictions/lifecycle). Cancelar algo ya empezado puede cobrarse.

## No pagar dos veces

La documentación de Replicate no ofrece claves de idempotencia. Antes de crear, el estudio anota el pedido en la tabla `replicate_envios`.

- **Respuesta perdida o servidor apagado a mitad:** busca en `GET /predictions` una predicción con el mismo modelo y la misma entrada, archivos incluidos. Si no puede leer la lista, no crea otra. Si encuentra una parecida y no sabe de quién es, falla y pide que lo mires en Replicate.
- **Tiempo agotado dos veces** (`ENGINE_TIMEOUT_MS`): antes de crear otra anula la anterior y la consulta de nuevo. Si ya había terminado, usa ese resultado. Lo que corrió antes de anularse puede cobrarse. Si sigue en marcha, no crea otra: el trabajo falla con un aviso y reintentarlo retoma la misma.
- **Resultado que llega mal:** lo vuelve a consultar y bajar, tres lecturas en total. Si sigue mal, falla con el número del pedido y no genera otro.
- **Forma equivocada** (orientación, sin sonido o demasiado corto): hace un solo intento más.

Quedan dos casos en que se podría pagar dos veces: que la predicción tarde en aparecer en la lista más que la búsqueda y el reintento, o que pase más de una hora sin poder consultarla. Reintentar a mano un trabajo fallido siempre puede crear otra.

## Si algo falla

| Mensaje | Qué revisar |
|---|---|
| `Replicate no aceptó la clave` | `REPLICATE_API_TOKEN` |
| `No hay saldo en Replicate` | Recarga la cuenta |
| `demasiados pedidos seguidos` | Espera; con poco saldo el límite es más bajo |
| `refused: …` | El contenido fue rechazado. Cambia el texto o las fotos |
| `… ya se cobró y no se repite solo` | Busca ese número en [replicate.com/predictions](https://replicate.com/predictions). Reintenta solo si quieres pagar otro |
| `Replicate pudo haber recibido el pedido…` | Míralo en [replicate.com/predictions](https://replicate.com/predictions) antes de reintentar |
| `No se pudo comprobar si Replicate recibió el pedido anterior` | La conexión. Reintenta cuando vuelva |
