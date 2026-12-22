# 09. Modelos de video para campañas y agregadores más baratos

Compara los 10 modelos de video del [informe de Grok Bot](https://ai-video-models-for-marketing-campaigns-2ubn.pages.grok.bot/) (diciembre de 2026) con precios leídos el 2026-12-22 en la página de cada agregador. USD por segundo generado, sin video de entrada.

## Resumen

- **Mejor modelo para mostrar un producto:** PixVerse V7, HappyWan y Muse Video 2 empatan en calidad. El más barato hoy es HappyWan en fal.ai (0,05), por una promoción que acaba el 2027-01-14. Después, PixVerse V7 (0,071).
- **Agregador para estos modelos:** fal.ai. Tiene los tres mejores y el precio más bajo en ellos, junto con MiniMax H3 y HeyGen.
- **Para Seedance y borradores baratos:** Replicate.
- No se generó ningún video con estos modelos. La calidad sale de una encuesta pública, no de pruebas nuestras.

## Modelos

Elo de imagen a video de [Artificial Analysis](https://artificialanalysis.ai/video/leaderboard/image-to-video), con un margen de unos ±12 a 16 puntos. Más alto es mejor.

| Modelo | Elo (puesto) | Segundos por clip | Mejor precio en agregador, 720p/768p | Costo de los 32 s del video de prueba |
|---|---|---|---|---|
| PixVerse V7 | 1187 (1) | 1 a 60 | 0,071 | 2,27 |
| HappyWan | 1186 (2) | 2 a 45 | 0,05 con promoción; 0,095 sin ella | 1,60 / 3,04 |
| Muse Video 2 | 1185 (3) | 4 a 30 | 0,08 | 2,56 |
| Seedance 2.5 | 1158 (4) | 4 a 30 | 0,231 | 7,40 |
| Kling 4.0 | 1136 (10) | 3 a 30 | 0,141 | 4,52 |
| MiniMax H3 | 1132 (11) | 4 a 15 | 0,06 | 1,92 |
| HeyGen Video 1 | 1128 (12) | 5 a 30 | 0,035 | 1,16 (33 s: el clip de 4 s sube a 5) |
| Gemini Omni Flash 1.2 | 1082 (22) | 3 a 15 | 0,07 | 2,24 |
| Runway Gen-4.5 | sin puesto | 2 a 10 (en Replicate, 5 o 10) | 0,12 | 3,84 |
| OmniHuman 2.0 | sin puesto: solo avatares | 30 a 300 | 0,105 | no aplica |

Como referencia: Seedance 2.0 tiene 1139, Veo 3.1 950 y LTX-2.3 entre 827 y 837. **Los tres primeros superan con claridad a los candidatos de [08](08-precios-modelos.md).** Seedance 1.0 no aparece en la tabla.

## Precio por agregador

720p, o 768p en MiniMax y HeyGen. OpenRouter ya incluye su comisión de 5,5 %. En negrita, el más bajo de cada fila.

| Modelo | fal.ai | Replicate | OpenRouter | WaveSpeed |
|---|---|---|---|---|
| Muse Video 2 | **0,08** | – | 0,084 | **0,08** |
| PixVerse V7 | **0,071** | **0,071** | – | 0,08 |
| HappyWan | **0,05** (promoción) | 0,10 | 0,106 | 0,095 |
| MiniMax H3 | **0,06** | 0,08 | solo 2K | 0,10 |
| MiniMax H3 Lite | – | **0,02** | – | 0,04 |
| HeyGen Video 1 | **0,035** | – | 0,037 | – |
| Gemini Omni Flash 1.2 | 0,082 | 0,105 | 0,073 | **0,07** |
| Kling 4.0 | 0,157 | 0,157 | – | **0,141** |
| Kling 4.5 Preview, 1080p | 0,246 | **0,197** | – | 0,234 |
| Seedance 2.5 | 0,473 | **0,231** | 0,244 | 0,324 |
| Seedance 2.6 | 0,505 | **0,253** | 0,267 | 0,342 |
| Seedance 2.6 Flash | 0,203 | **0,102** | – | 0,144 |
| Runway Gen-4.5 | – | **0,12** | 0,127 | – |
| OmniHuman 2.0 | **0,105** | – | – | – |

- "–" significa que no lo encontramos allí, no que sea seguro que falte.
- Seedance en fal.ai y OpenRouter se cobra por tokens; está convertido con `1280 × 720 × 24 / 1024` tokens por segundo.
- OmniHuman 2.0 directo en [BytePlus](https://www.byteplus.com/en/product/OmniHuman) cuesta 0,07.
- WaveSpeed muestra rebajas de 5 a 10 % en HappyWan, Kling y Seedance. Pueden terminar.
- Runware también vende PixVerse V7, cerca de 0,07. No lo comparamos completo.
- Hay revendedores que anuncian menos: ArgoLink (PixVerse V7 a 0,047), BeatAPI (Muse Video 2 a 0,01). **No los verificamos**, y un precio muy por debajo del creador es motivo para desconfiar.

## Seedance 2.0: corrección a la página 08

OpenRouter cuesta menos que Replicate, aun con su comisión:

| Modelo, 720p | OpenRouter con comisión | Replicate |
|---|---|---|
| Seedance 2.0 | 0,160 | 0,18 |
| Seedance 2.0 Fast | 0,128 | 0,15 |
| Seedance 2.0 Mini | 0,080 | 0,09 |

## Qué revisar del informe original

- Los Elo de imagen a video coinciden con la fuente, salvo un punto en Kling. No revisamos los de texto a video.
- **Mezcla resoluciones.** Pone Seedance 2.5 a 0,569, que es 1080p, junto a Muse Video 2 a 720p. A 720p Seedance cuesta 0,231.
- Pone OmniHuman 2.0 a 0,12 en su tabla; BytePlus muestra 0,07.
- MiniMax H3 Lite a 480p figura a 0,025; Replicate lo vende a 0,0125.

## Recomendación

1. Probar el mismo producto en HappyWan y PixVerse V7, ambos en fal.ai, con 3 a 5 fotos reales.
2. Usar MiniMax H3 Lite en Replicate para borradores. No tiene puesto en la tabla de calidad.
3. Para una persona hablando, probar HeyGen Video 1 en fal.ai y escuchar el español.
4. Presupuestar de 3 a 5 intentos por toma útil, como sugiere el informe.

## Fuentes

- fal.ai: [Muse Video 2](https://fal.ai/models/meta/muse-video-2/image-to-video), [PixVerse V7](https://fal.ai/models/pixverse/v7/image-to-video), [HappyWan](https://fal.ai/models/alibaba/happy-wan/image-to-video), [MiniMax H3](https://fal.ai/models/minimax/h3/image-to-video), [HeyGen Video](https://fal.ai/models/heygen/heygen-video/image-to-video), [Gemini Omni Flash 1.2](https://fal.ai/models/google/gemini-omni-flash/v1.2/image-to-video), [Kling 4.0](https://fal.ai/models/kling/v4/image-to-video), [Kling 4.5](https://fal.ai/models/kling/v4.5-preview/image-to-video), [Seedance 2.5](https://fal.ai/models/bytedance/seedance-2.5/us/image-to-video), [Seedance 2.6](https://fal.ai/models/bytedance/seedance-2.6/image-to-video), [2.6 Flash](https://fal.ai/models/bytedance/seedance-2.6/flash/image-to-video), [OmniHuman 2.0](https://fal.ai/models/bytedance/omnihuman/v2)
- Replicate: [PixVerse V7](https://replicate.com/pixverse/pixverse-v7), [HappyWan](https://replicate.com/alibaba/happywan), [H3](https://replicate.com/minimax/h3), [H3 Lite](https://replicate.com/minimax/h3-lite), [Gemini Omni 1.2 Flash](https://replicate.com/google/gemini-omni-1.2-flash), [Kling 4.0](https://replicate.com/kwaivgi/kling-v4.0), [Kling 4.5](https://replicate.com/kwaivgi/kling-v4.5-preview), [Seedance 2.5](https://replicate.com/bytedance/seedance-2.5), [2.6](https://replicate.com/bytedance/seedance-2.6), [2.6 Flash](https://replicate.com/bytedance/seedance-2.6-flash), [Runway Gen-4.5](https://replicate.com/runwayml/gen-4.5)
- OpenRouter: [lista de modelos de video](https://openrouter.ai/api/v1/videos/models), [comisiones](https://openrouter.ai/pricing). WaveSpeed: [precios](https://wavespeed.ai/pricing) y la página de cada modelo.
- Revendedores: [ArgoLink](https://argolink.io/en/blog/pixverse-v7-api-pricing), [BeatAPI](https://beatapi.io/blog/how-to-use-muse-video-2-in-chatgpt)
