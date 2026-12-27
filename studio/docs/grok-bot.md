# Usar Grok Bot en el estudio

Grok Bot es una de las dos opciones para hacer un video, junto con Runware: se elige en «Con qué se hace». Hace los guiones, imágenes, clips y voces. El estudio envía un aviso firmado por cada pedido, la rutina genera el archivo y lo sube al bucket R2, y el estudio lo recoge ahí. No se usa ninguna API de pago por uso.

## Preparación

1. **Rutina.** Abre la rutina que ya usa la app actual y reemplaza su prompt por el de la sección «Routine prompt» de [docs/grok-bot-studio-routine.md](../../docs/grok-bot-studio-routine.md). Cambia `<ACCOUNT_ID>` por el ID de tu cuenta de Cloudflare y, si tu bucket tiene otro nombre, también `grok-videos`. El webhook y el secreto siguen siendo los mismos, y la app actual sigue funcionando.
2. **Bucket.** Usa el bucket R2 de la app actual y una clave con permiso de lectura y escritura sobre él.
3. **Variables.** Copia `studio/.env.example` a `studio/.env` y completa:

| Variable | Valor |
|---|---|
| `MOTOR` | `modelos` deja marcado Runware; `grokbot` deja marcado Grok Bot. En cada video puedes elegir el otro |
| `GROK_BOT_WEBHOOK_URL` | El mismo de la app actual |
| `GROK_BOT_SIGNING_SECRET` | El mismo de la app actual |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME` | Los del bucket |
| `GROK_BOT_MAX_PER_HOUR` | Opcional. Máximo de pedidos por hora; 200 si se deja vacío |
| `GROK_BOT_AUDIO_SEGUNDOS` | Opcional. Audio más largo que entrega la rutina; 15 si se deja vacío |
| `ENGINE_TIMEOUT_MS` | Opcional. Espera máxima por pedido; 20 minutos si se deja vacío |

Si falta alguna, `GET /api/engines` dice cuál.

## Probar cada tipo

Desde `studio/`. Cada comando hace un pedido y gasta una ejecución de tu cuenta de Grok Bot:

```bash
npm run probar-motor -- --motor grokbot --tipo texto
npm run probar-motor -- --motor grokbot --tipo imagen
npm run probar-motor -- --motor grokbot --tipo video
npm run probar-motor -- --motor grokbot --tipo voz
npm run probar-motor -- --motor grokbot --tipo musica
```

Sin `--tipo` prueba los cinco. Con `--prompt "…"` cambias el texto. Muestra el tiempo que tardó, el tamaño, la duración y el nombre del archivo en el bucket; nunca muestra claves ni direcciones firmadas. Con un solo tipo a la vez es más fácil ver qué sabe hacer tu bot. Las fotos de producto y el primer cuadro se prueban con la [lista de comprobación de la rutina](../../docs/grok-bot-studio-routine.md#validate-with-the-real-bot).

## Voz y canciones

La rutina no tiene una herramienta de voz: saca el audio de un video, que dura 15 segundos como máximo. Por eso:

- Una narración más larga se pide **por escenas**, una ejecución por cada una. La voz puede cambiar un poco entre escenas: escucha el video entero antes de publicarlo.
- Las temáticas con canción no están disponibles con Grok Bot, porque necesitan una sola canción para todo el video. El estudio lo avisa antes de gastar.

Si tu rutina llega a entregar audios más largos, sube `GROK_BOT_AUDIO_SEGUNDOS`.

## Probar sin gastar

El bot simulado crea archivos de relleno en tu máquina. Necesita `ffmpeg`. En una terminal, desde la raíz del repositorio:

```bash
GROK_BOT_SIGNING_SECRET=prueba node scripts/fake-studio-bot.mjs --serve 8791
```

En otra, desde `studio/`:

```bash
GROK_BOT_WEBHOOK_URL=http://127.0.0.1:8791 GROK_BOT_SIGNING_SECRET=prueba \
  npm run probar-motor -- --motor grokbot
```

Con el webhook en `localhost` no hace falta R2: los archivos quedan en `studio/data/files`. Las variables escritas en el comando tienen prioridad sobre `.env`.

## Si algo falla

| Mensaje | Qué revisar |
|---|---|
| `falta configurar …` | Completa esas variables y reinicia |
| `Grok Bot rechazó el pedido (HTTP 401)` | El secreto no es el de la rutina, o la hora del equipo está mal |
| `No se pudo conectar con Grok Bot` | La dirección del webhook y tu conexión |
| `no respondió en 1200 segundos` | Mira la ejecución en Grok Bot. Si no subió nada, revisa que el prompt tenga tu `<ACCOUNT_ID>` y tu bucket |
| `aceptó el pedido, pero no respondió en 6 minutos` | Algunas ejecuciones no entregan nada. El estudio ya lo pidió dos veces por intento; mira el motivo en el historial de la rutina y pulsa «Reintentar» |
| `unsupported: …` | El bot no sabe hacer ese tipo. No se reintenta: usa otro motor para eso |
| `refused: …` | El bot rechazó el contenido. No se reintenta: cambia el texto o las fotos |
| `No se pudo ejecutar ffprobe` | Instala FFmpeg en el equipo del estudio |
