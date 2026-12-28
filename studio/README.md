# Adora AI

Crea videos verticales de marketing con IA. Escribes qué vendes y el estudio hace el guion, las imágenes, los clips, la voz, los subtítulos y el montaje.

En cada video eliges con qué se hace:

- **Runware:** rápido y de pago por uso. Es lo que viene marcado, y en la página **Modelos** eliges qué modelo hace cada parte.
- **Grok Bot:** sin pago por uso, mientras tu cuenta tenga cuota. Tarda más y necesita un bucket R2.

fal.ai y Replicate quedan en «Otros motores». No se usa la API de xAI.

En la página **Ejemplos** puedes comparar videos, clips, imágenes y voces ya hechos, con lo que tardaron y costaron. Los archivos están en el bucket R2.

## Instalar

Necesitas [Node 24](https://nodejs.org) o superior y FFmpeg (`brew install ffmpeg` en Mac, `apt install ffmpeg` en Debian o Ubuntu).

```bash
cd studio
npm ci
cp .env.example .env
npm run build
npm start
```

Abre http://localhost:8790. Para probar sin gastar pon `MOTOR=mock` en `.env`: el **motor simulado** recorre todos los pasos con imágenes de colores y tonos en lugar de voces.

## Conectar Runware

Pon tu clave en `RUNWARE_API_KEY`, deja `MOTOR=modelos` y reinicia el estudio. Los pasos, modelos y precios están en [docs/runware.md](docs/runware.md).

## Conectar Grok Bot

Sigue [docs/grok-bot.md](docs/grok-bot.md): reemplaza el prompt de la rutina, completa `.env` y reinicia el estudio. Puede estar conectado a la vez que Runware; no hace falta cambiar `MOTOR`.

Un video termina con el motor con el que empezó. Si se acaba la cuota de Grok Bot a la mitad, espera a que se renueve y pulsa «Reintentar», o crea otro con Runware.

Prueba cada tipo por separado antes de hacer un video. Cada comando gasta una ejecución:

```bash
npm run probar-motor -- --motor grokbot --tipo texto
npm run probar-motor -- --motor grokbot --tipo imagen
npm run probar-motor -- --motor grokbot --tipo voz
npm run probar-motor -- --motor grokbot --tipo video
```

Si los cuatro entregan un archivo, haz los videos en este orden, del más barato al más completo:

| Prueba | Ejecuciones, si todo sale a la primera | Qué comprueba |
|---|---|---|
| Paso a paso, «Historia dibujada» | 2, más una por cada escena con voz, y las de la estrategia, los ángulos y los guiones | Guion, voz y montaje |
| Video rápido, con fotos del producto | Las que muestra el resumen antes de crear | Imágenes, clips y parecido del producto |
| Paso a paso, «Persona con tu producto» | Unas 27, más las de los pasos anteriores | Cara y voz iguales en todas las escenas |

Para la prueba del video rápido hay un producto inventado en [ejemplos/sumaq](ejemplos/sumaq): cuatro fotos y los datos en `pedido.json`. Necesita entre 21 y 42 ejecuciones.

Una rutina de Grok Bot admite 200 ejecuciones por hora. Al llegar al límite, el estudio espera y sigue solo.

## Hacer un video

**Video rápido.** Eliges un estilo, cuentas qué vendes y el video se crea de una vez. Sirve para sacar varias ideas pronto.

**Video paso a paso.** Eliges el formato (persona a cámara, pódcast, app, solo producto y otros) y apruebas o pides cambios en la estrategia, los ángulos, los guiones, las personas y la producción.

**Clonar anuncio.** Subes un video de referencia y el estudio usa su estructura con tu producto y tus textos.

En **Mis videos** descargas el resultado, copias los textos del anuncio y rehaces solo la escena que no te guste.

Para que salga mejor:

- Sube de 3 a 5 fotos reales del producto, con buena luz y desde varios lados. Sin fotos, el producto puede cambiar de forma entre escenas.
- Escribe solo datos ciertos. Lo que la IA suponga aparece en la estrategia para que lo confirmes.
- **Mira el video entero antes de publicarlo.** Revisa que el producto no cambie, que el precio sea correcto y que la voz diga lo que aprobaste.

## Publicar

El estudio necesita un servidor siempre encendido, con FFmpeg y disco propio. No funciona en Cloudflare Pages ni en servicios sin disco.

```bash
docker build -t adora-ai studio
docker run -d --name adora-ai --restart unless-stopped -p 127.0.0.1:8790:8790 \
  --env-file studio/.env -e DATA_DIR=/data -v adora-datos:/data adora-ai
```

- **Contraseña.** Escríbela en `ESTUDIO_CLAVE` (12 caracteres o más) antes de darle una dirección pública: quien entre puede gastar tu saldo y ver tus videos. La sesión dura 30 días; al cambiar la contraseña se cierran todas. En Railway el estudio no abre sin ella.
- **Invitados.** Con `ESTUDIO_CLAVE_INVITADO` (12 caracteres o más, distinta de la anterior) compartes el estudio sin dar la contraseña de administrador. Cada invitado escribe su nombre al entrar, crea videos y ve solo los suyos y los ejemplos, sin saber qué modelos se usan. No hay límite de gasto: en **Gasto por invitado** ves cuánto costó lo de cada uno, por mes, y lo descargas en CSV. El nombre no lleva contraseña, así que compártela solo con gente de confianza.
- **Railway.** Usa la carpeta `studio` como raíz, monta un volumen en `/data` y pon `/api/health` como comprobación de salud.
- **Memoria.** Montar dos videos de 33 segundos a la vez llegó a usar unos 4,7 GB. Usa un servidor de 8 GB.
- **Copias.** Todo lo que no está en R2 vive en `/data`: proyectos, videos y base de datos. Cópialo con el estudio detenido.
- **Limpieza en R2.** Si tu bucket borra archivos a los 7 días, como aconseja la guía de la app original, también borrará los videos del estudio, sean de Grok Bot o de Runware. Quita esa regla antes de publicar.

## Si algo falla

La página de cada video dice qué paso falló y deja reintentar solo ese paso. Los mensajes de Grok Bot se explican en [docs/grok-bot.md](docs/grok-bot.md#si-algo-falla).

## Desarrollo

```bash
npm run dev            # servidor y pantallas con recarga
npm test               # pruebas; no gastan
npm run test:e2e       # recorridos en el navegador
npm run typecheck
```

Fallos ya corregidos y cómo no repetirlos: [lessons.md](../lessons.md).

Motores de pago: [Runware](docs/runware.md), [fal.ai](docs/fal.md) y [Replicate](docs/replicate.md). Cómo funciona el original que se tomó como modelo: [docs/patio-creativo](../docs/patio-creativo/README.md). Ideas y costos para cobrar a los clientes: [docs/cobros.md](../docs/cobros.md).
