# Usar fal.ai en el estudio

fal.ai es un motor opcional y **de pago por uso**. Hace imágenes y videos; los textos, las voces, la música y la revisión de imágenes los hace el motor por defecto o, si ese no puede o es el simulado (`MOTOR=mock`), Grok Bot, que también debe estar configurado. Sin `FAL_KEY` queda desactivado y nada falla.

## Preparación

1. Crea una clave en fal.ai con el permiso [`API`](https://fal.ai/docs/documentation/model-apis/authentication/key-based#presets) y ponla en `studio/.env`.
2. Elige `fal` como motor en cada pedido, o `MOTOR=fal` para usarlo siempre.

| Variable | Valor |
|---|---|
| `FAL_KEY` | La clave |
| `FAL_MODEL_VIDEO` | `happywan` (por defecto) o `pixverse-v7` |
| `FAL_MODEL_IMAGE` | `nano-banana-2` (por defecto) o `seedream-4.5` |

## Modelos

Campos y precios leídos el 2026-12-22 en la página de cada modelo. Están como datos en `src/server/engines/fal/modelos.ts`.

| Modelo | Resolución usada | Precio | Segundos | Formatos | Fotos |
|---|---|---|---|---|---|
| HappyWan ([imagen](https://fal.ai/models/alibaba/happy-wan/image-to-video), [fotos](https://fal.ai/models/alibaba/happy-wan/reference-to-video), [texto](https://fal.ai/models/alibaba/happy-wan/text-to-video)) | 480p, 720p o 1080p, según la calidad | 0,05, 0,10 o 0,20 por segundo; la mitad hasta el 2027-01-14 | 2 a 45 | 9:16, 1:1, 16:9 | 50 |
| PixVerse V7 ([imagen](https://fal.ai/models/pixverse/v7/image-to-video), [fotos](https://fal.ai/models/pixverse/v7/reference-to-video), [texto](https://fal.ai/models/pixverse/v7/text-to-video)) | 480p, 720p, 1080p o 2K, según la calidad | 0,03552, 0,07104, 0,14208 o 0,2664 por segundo | 3 a 60 | 9:16, 1:1, 16:9 | 30 |
| Nano Banana 2 ([texto](https://fal.ai/models/fal-ai/nano-banana-2), [fotos](https://fal.ai/models/fal-ai/nano-banana-2/edit)) | 1K | 0,08 por imagen | – | los cuatro | 14 |
| Seedream 4.5 ([texto](https://fal.ai/models/fal-ai/bytedance/seedream/v4.5/text-to-image), [fotos](https://fal.ai/models/fal-ai/bytedance/seedream/v4.5/edit)) | 2K | 0,04 por imagen | – | los cuatro | 10 |

- La duración sube al segundo entero admitido más cercano, para no cortar la voz. Si pasa del máximo, se usa el máximo; si pasa del doble, se rechaza sin pagar.
- Con imagen inicial, el video solo recibe esa imagen: estos modelos no admiten a la vez primer cuadro y otras fotos.
- 4:5 en video solo funciona con imagen inicial, porque ningún modelo lo ofrece: el video sigue la forma de esa imagen.
- Ningún modelo de video recibe el diálogo en un campo aparte: se añade al texto del pedido. Falta comprobar cómo suena en español.
- Las páginas de PixVerse V7 dicen de 3 a 60 s, no de 1 a 60 como figura en `docs/patio-creativo/09`.

## Prueba real

Gasta dinero. Desde `studio/`, mira primero el costo:

```bash
npm run probar-motor -- --motor fal --tipo imagen --solo-costo
npm run probar-motor -- --motor fal --tipo imagen
```

## Cómo trabaja

- **Cola.** Envía a `queue.fal.run`, consulta, descarga y anula según la [guía de la cola](https://fal.ai/docs/documentation/model-apis/inference/queue) y su [referencia](https://fal.ai/docs/api-reference/inference-api/queue/submit-path).
- **Fotos.** Con R2 van como dirección firmada de 24 horas. Con disco local van [dentro del pedido](https://fal.ai/docs/documentation/model-apis/fal-cdn#data-uris), sin configurar nada. fal.ai lo admite pero lo desaconseja para archivos grandes; el cuerpo no puede pasar de 64 MiB, unos 48 MB de fotos.
- **No pagar dos veces.** La cola de fal.ai no documenta una clave para evitar duplicados. Por eso cada envío se anota antes de salir. Si se pierde la respuesta o el servidor se cae a mitad, el trabajo falla con un aviso y no se repite solo. Mira tu [panel](https://fal.ai/dashboard) y reintenta si no está. Si el pedido no llegó a salir, sí se repite.
- **Resultados ya pagados.** Si el archivo no se puede descargar o no sirve (otra forma, sin sonido, menos de la mitad de la duración), no se genera otro solo. El aviso trae el id para buscarlo en el panel.
- **Esperas largas.** Si un pedido supera `ENGINE_TIMEOUT_MS` dos veces seguidas, el estudio lo anula, y vuelve a mirar. Si terminó, lo usa; si quedó anulado, hace otro, y fal.ai puede cobrar el anulado si ya había empezado. Si sigue en marcha, no paga otro: el trabajo falla con un aviso y reintentarlo recoge ese mismo pedido.
- **Errores.** Siguen los formatos de [errores del modelo](https://fal.ai/docs/documentation/model-apis/errors) y [del servicio](https://fal.ai/docs/documentation/model-apis/request-errors). Los 5xx [no se cobran](https://fal.ai/docs/documentation/model-apis/faq) y se reintentan; los rechazos de contenido o de datos no se reintentan.

| Mensaje | Qué hacer |
|---|---|
| `rechazó la clave` | Revisa `FAL_KEY` |
| `no tiene saldo o llegó a su límite de gasto` | Recarga la cuenta |
| `demasiados pedidos a la vez` | Nada: se reintenta |
| `unsupported: …` | Cambia el formato, las fotos o el modelo |
| `refused: …` | Cambia el texto o las fotos |
| `ya se generó y se pagó` | Busca el archivo en el panel con el id |
| `pudo haber recibido el pedido` | Mira el panel de fal.ai antes de reintentar |
