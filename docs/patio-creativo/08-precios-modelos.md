# 08. Precios de los modelos de video

Precios leídos el 2026-12-22 en las páginas de cada proveedor, en USD. Cambian seguido: revísalos antes de presupuestar.

**No sabemos qué modelo usa SendyPro.** Estos son los candidatos que salieron de analizar el MP4: ver [07](07-video-de-prueba.md#modelo-de-ia-usado). Los cálculos y las recomendaciones de esta página son nuestros.

## Precio por segundo de video

| Modelo | Proveedor original | fal.ai | Replicate |
|---|---|---|---|
| Seedance 1.0 Lite, 720p | no figura | retirado | 0,036 |
| **Seedance 1.0 Pro Fast, 720p** | **0,021** | retirado | **0,025** |
| Seedance 1.0 Pro, 720p | 0,051 | retirado | 0,06 |
| Seedance 2.0 Mini, 720p | 0,076 | 0,155 | 0,09 |
| Seedance 2.0 Fast, 720p | 0,121 | 0,242 | 0,15 |
| Seedance 2.0, 720p | 0,151 | 0,303 | 0,18 |
| LTX-2 Fast / Pro, 1080p | no figura | sin precio visible | 0,04 / 0,06 |
| LTX-2.3 Fast, 1080p | 0,06 | 0,06 | 0,06 |
| LTX-2.3 Pro, 1080p | 0,08 | 0,08 | 0,08 |
| Veo 3.1 Lite, 720p, sin / con audio | 0,03 / 0,05 | 0,03 / 0,05 | no encontrado |
| Veo 3.1 Fast, 720p, sin / con audio | 0,08 / 0,10 | 0,10 / 0,15 | 0,10 / 0,15 |
| Veo 3.1, 720p o 1080p, sin / con audio | 0,20 / 0,40 | 0,20 / 0,40 | 0,20 / 0,40 |

Proveedor original: BytePlus (Seedance), Lightricks (LTX) y Google Cloud (Veo).

- BytePlus cobra Seedance por tokens: `ancho × alto × fps × segundos / 1024`. Aquí está convertido a segundos.
- La tabla de BytePlus marca 1080p como "no soportado" en Seedance 1.0, pero sus ejemplos sí le ponen precio. Confírmalo antes de usar 1080p.
- fal.ai muestra dos precios para LTX-2.3. Usamos el de "your request will cost"; más abajo la misma página pone 0,04 (Fast) y 0,06 (Pro).

## Duraciones que aceptan

| Modelo | Segundos | ¿Encaja con los clips de 4, 5 y 6 s de la prueba? |
|---|---|---|
| Seedance 1.0 Pro y Pro Fast | 2 a 12 | Sí |
| Seedance 2.0, Fast y Mini | 4 a 15 | Sí |
| LTX-2 y 2.3 en fal.ai o Replicate | 6 como mínimo | No |
| Veo 3.1 | 4, 6 u 8 | No: falta el de 5 s |

## Costo de los clips del video de prueba

Seis clips que suman unos 32 s generados, a 720p. **Solo clips**: faltan guion, imágenes, voz, música y repeticiones.

| Modelo | Proveedor original | fal.ai | Replicate |
|---|---|---|---|
| Seedance 1.0 Pro Fast | 0,66 | – | 0,80 |
| Seedance 1.0 Pro | 1,65 | – | 1,92 |
| Seedance 2.0 Mini | 2,42 | 4,95 | 2,88 |
| Seedance 2.0 Fast | 3,87 | 7,74 | 4,80 |
| Seedance 2.0 | 4,84 | 9,71 | 5,76 |

## Qué agregador conviene

**Entre fal.ai y Replicate, para los modelos de esta página: Replicate.**

Ampliado después en [09](09-modelos-para-campanas.md): OpenRouter es más barato que Replicate en Seedance 2.0, y para los modelos mejor puntuados conviene fal.ai.

| Criterio | Replicate | fal.ai |
|---|---|---|
| Recargo en Seedance 2.0 a 720p frente a BytePlus | 19 a 24 % | cerca del 100 % |
| Seedance 1.0 Pro Fast | Disponible, recargo de 21 % | Retirado |
| LTX-2.3 | Igual que el original | Igual que el original |
| Veo 3.1 Fast | Igual que fal.ai | Igual que Replicate |
| Veo 3.1 Lite | No encontrado | Disponible, al precio de Google |

- fal.ai conviene si se elige Veo 3.1 Lite.
- Con mucho volumen de Seedance, ir directo a BytePlus evita el recargo.
- **Solo se compararon precio y catálogo.** No probamos velocidad, fallos, límites de uso ni calidad.
- Deja el proveedor detrás de una interfaz propia: fal.ai ya retiró Seedance 1.0 y puede pasar en otro lado.

## Fuentes

- [BytePlus ModelArk](https://docs.byteplus.com/en/docs/ModelArk/1544106), [LTX](https://ltx.io/model/api/pricing), [Google Cloud](https://cloud.google.com/vertex-ai/generative-ai/pricing)
- fal.ai: [Seedance 2.0](https://fal.ai/models/bytedance/seedance-2.0/image-to-video), [2.0 Fast](https://fal.ai/models/bytedance/seedance-2.0/fast/image-to-video), [2.0 Mini](https://fal.ai/models/bytedance/seedance-2.0/mini/image-to-video), [1.0 Pro Fast (retirado)](https://fal.ai/models/fal-ai/bytedance/seedance/v1/pro/fast/image-to-video), [LTX-2.3](https://fal.ai/models/fal-ai/ltx-2.3/image-to-video), [LTX-2.3 Fast](https://fal.ai/models/fal-ai/ltx-2.3/image-to-video/fast), [Veo 3.1](https://fal.ai/models/fal-ai/veo3.1/image-to-video), [Veo 3.1 Fast](https://fal.ai/models/fal-ai/veo3.1/fast/image-to-video), [Veo 3.1 Lite](https://fal.ai/models/fal-ai/veo3.1/lite/image-to-video)
- Replicate: [Seedance 1.0 Lite](https://replicate.com/bytedance/seedance-1-lite), [1.0 Pro](https://replicate.com/bytedance/seedance-1-pro), [1.0 Pro Fast](https://replicate.com/bytedance/seedance-1-pro-fast), [2.0](https://replicate.com/bytedance/seedance-2.0), [2.0 Fast](https://replicate.com/bytedance/seedance-2.0-fast), [2.0 Mini](https://replicate.com/bytedance/seedance-2.0-mini), [LTX-2 Fast](https://replicate.com/lightricks/ltx-2-fast), [LTX-2 Pro](https://replicate.com/lightricks/ltx-2-pro), [LTX-2.3 Fast](https://replicate.com/lightricks/ltx-2.3-fast), [LTX-2.3 Pro](https://replicate.com/lightricks/ltx-2.3-pro), [Veo 3.1](https://replicate.com/google/veo-3.1), [Veo 3.1 Fast](https://replicate.com/google/veo-3.1-fast)
