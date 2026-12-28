# Usar Runware en el estudio

Proveedor por defecto, de pago por uso. Con una sola clave hace los textos, las imágenes, los clips, la voz y la música. **Todavía no se ha probado con una cuenta real**; las pruebas usan un servidor local que lo imita y comprueban cada pedido contra los esquemas que publica Runware.

## Empezar

1. Crea una cuenta en [Runware](https://my.runware.ai/signup) y una clave en la página «API Keys» (las nuevas ya traen el permiso «inference») y carga saldo.
2. En `studio/.env`: `RUNWARE_API_KEY=` con tu clave y `MOTOR=modelos`.
3. Reinicia el estudio y abre **Modelos**. No debe aparecer ningún aviso de que falta algo.
4. Mira el precio sin gastar, y después haz un pedido de cada tipo:

```bash
npm run probar-motor -- --motor modelos --solo-costo
npm run probar-motor -- --motor modelos --tipo imagen
```

## La página Modelos

- **Qué modelo se usa:** uno para textos, imágenes, clips sin voz, clips con personas que hablan, narración y música.
- **Proveedor de cada modelo:** quién lo hace y te cobra. Empiezan todos en Runware. fal.ai y Replicate aparecen donde el estudio sabe usar ese mismo modelo con ellos. Grok Bot se elige arriba, como un modelo más.
- El cambio vale para los pedidos nuevos. Los que están en marcha terminan en el proveedor donde empezaron.
- Si el proveedor elegido no tiene clave, el estudio lo dice antes de crear. **No cambia solo a otro**, para no cobrarte donde no lo esperas.
- Los costos y gastos de cada video salen a nombre de quien cobra.

En un video también puedes elegir un solo motor (Runware, fal.ai, Replicate o Grok Bot) en «Con qué se hace». La opción que dice «Runware» sigue la tabla; si la tabla reparte entre varios proveedores, se llama «Modelos elegidos». fal.ai y Replicate solo hacen imágenes y clips; lo demás lo hace entonces lo que diga la tabla.

El catálogo está en [`catalogo.ts`](../src/server/engines/modelos/catalogo.ts).

## Modelos

Leídos el 2026-12-26 en el esquema de cada página. Están en [`modelos.ts`](../src/server/engines/runware/modelos.ts).

| Para | Modelo | Precio (USD) | Límites |
|---|---|---|---|
| Textos | [Gemini 3.5 Flash](https://runware.ai/docs/models/google-gemini-3-5-flash) (defecto) | 1,50 y 9 por millón de tokens de entrada y salida | – |
| Textos | [Gemini 3.1 Flash Lite](https://runware.ai/docs/models/google-gemini-3-1-flash-lite) | 0,25 y 1,50 por millón | – |
| Imágenes | [Nano Banana 2](https://runware.ai/docs/models/google-nano-banana-2), 1K (defecto) | 0,06895, más 0,00028 por foto enviada | 14 fotos |
| Imágenes | [Seedream 4.5](https://runware.ai/docs/models/bytedance-seedream-4-5), 2K | 0,04 | 14 fotos |
| Clips sin voz | [Seedance 1 Pro Fast](https://runware.ai/docs/models/bytedance-seedance-1-0-pro-fast), 720p (defecto) | 0,0206 a 0,0218/s según la forma | 2 a 12 s, sin sonido ni fotos de referencia |
| Clips sin voz | [MiniMax H3 Lite](https://runware.ai/docs/models/minimax-h3-lite), 768p | 0,04/s | 4 a 15 s, tratado como mudo |
| Clips con voz | [PixVerse V7](https://runware.ai/docs/models/pixverse-v7), 720p (defecto) | 0,07/s | 3 a 60 s |
| Clips con voz | [Seedance 2.0 Mini](https://runware.ai/docs/models/bytedance-seedance-2-0-mini), 720p | 0,08168/s | 4 a 15 s |
| Clips con voz | [HappyWan](https://runware.ai/docs/models/alibaba-happywan), 720p | 0,10/s | 2 a 45 s |
| Voz | [Gemini 3.8 Flash TTS](https://runware.ai/docs/models/google-gemini-3-8-flash-tts) (defecto) | 18 por millón de tokens de audio | 4000 caracteres |
| Voz | [MiniMax Speech 2.8 Turbo](https://runware.ai/docs/models/minimax-speech-2-8) | 0,06 por 1000 caracteres | Sin indicaciones de tono |
| Música | [ACE-Step 1.5](https://runware.ai/docs/models/ace-step-v1-5-xl-turbo) | unos 0,00225 por 60 s | 30 a 300 s, canta en español |

## Calidad de los clips

USD por segundo a 9:16 en cada calidad del estudio, leídos el 2026-12-28 en la página de cada modelo. Donde no hay precio, el estudio no ofrece esa calidad y dice por qué.

| Modelo | 480p | 720p (defecto) | 1080p | 2K |
|---|---|---|---|---|
| Seedance 1 Pro Fast | 0,00972 | 0,02184 | 0,04896 | – |
| MiniMax H3 Lite | 0,025 | 0,04 (768p) | – | – |
| PixVerse V7 | 0,035 | 0,07 | 0,14 | 0,26 |
| Seedance 2.0 Mini | 0,03798 | 0,08168 | – | – |
| HappyWan | 0,05 | 0,10 | 0,20 | – |

Con primer cuadro se envía `resolution`; sin él, `width` y `height`. El video terminado mide 1080 × 1920, y 1440 × 2560 en 2K. La imagen inicial no cambia con la calidad: Nano Banana 2 la entrega a 768 × 1376.

- **Precio estimado:** los clips y las imágenes se calculan con su tarifa. El mínimo cuenta revisiones cortas y frases habladas breves; el máximo, todas las correcciones y los clips más largos. Los textos, la voz y la música son aproximados, porque Runware los cobra por lo que ocupan o tardan: el guion se cuenta por sus escenas y la voz por sus letras, así que un video largo cuesta más también ahí.
- **Runware no siempre es el más barato.** Nano Banana 2 cuesta 0,067 en Replicate, y H3 Lite 0,02/s allí hasta el 2026-12-31.
- Las voces del estudio (enérgica, cercana, cálida, alegre) tienen en cada modelo una de hombre y una de mujer. Se elige según la persona descrita en el guion.

## Cómo ajusta los pedidos

- **Duración:** sube al siguiente segundo admitido. Si pasa del máximo usa el máximo, y si pasa del doble avisa antes de gastar.
- **Aspecto:** 4:5 pasa a 3:4 en video. Con primer cuadro, el clip toma la forma de esa imagen y las demás fotos no se envían.
- **Textos:** el esquema de la respuesta va dentro del mensaje y el estudio revisa lo que llega.
- Lo que un modelo no sabe hacer falla con `unsupported: …`, sin pagar ni repetir.

## Llamadas

- **Todo es asíncrono:** `POST https://api.runware.ai/v1` con `deliveryMethod: "async"`, y después `getResponse` con el mismo `taskUUID`. [Referencia](https://runware.ai/docs/models-api/task-polling).
- **Archivos:** con R2 se envían enlaces que vencen en un día. Con disco local van dentro del pedido, hasta 45 MB en total.
- **Resultado:** se descarga al terminar. Runware lo guarda 7 días.
- **Demasiados pedidos (429):** espera lo que pide Runware, hasta tres intentos.
- **Cancelar:** la documentación no ofrece cómo. Un pedido que ya salió termina y se cobra.

## No pagar dos veces

El estudio crea el `taskUUID` y lo anota en la tabla `runware_envios` antes de enviar. Si la respuesta se pierde o el servidor se apaga, repite el pedido con el mismo número: Runware rechaza el repetido (`conflictTaskUUID`) y el estudio recoge el primero. Su documentación lo garantiza para imágenes y clips; en textos y audio no lo dice, y ahí un corte justo al enviar podría cobrarse dos veces.

Un archivo pagado que llega mal no se vuelve a pedir solo. Reintentar a mano un trabajo fallido sí crea otro.

## Si algo falla

| Mensaje | Qué hacer |
|---|---|
| `falta configurar RUNWARE_API_KEY` | Pon la clave en `studio/.env` y reinicia |
| `no aceptó la clave` | Copia otra vez la clave |
| `No hay saldo en Runware` | Recarga la cuenta y reintenta |
| `no tiene permiso` | Crea una clave con el permiso «inference» |
| `refused: …` | El modelo rechazó el contenido. Cambia el texto o las fotos |
| `unsupported: …` | Elige otro modelo en la página Modelos |
