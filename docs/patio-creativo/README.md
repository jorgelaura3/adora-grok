# Patio Creativo de SendyPro: ingeniería inversa

Cómo funciona el Patio Creativo de SendyPro (antes "Diseño IA" o "Diseñador IA"), sobre todo la creación de videos con IA. Escrito para que otro agente lo entienda sin repetir la investigación.

Fecha de la investigación: 2026-12-21. El producto cambia seguido; revisa precios y catálogos antes de usarlos.

## Lo esencial

- Hay **dos motores de video distintos**, no uno:
  - **V1, "la Fábrica"**: carrito de temáticas (animados, musicales, entrevista callejera, clonar un anuncio). Produce muchos videos en paralelo, en 2 a 5 minutos.
  - **V2, "Videos IA"**: persona hablando a cámara (UGC), podcast, moda, app, y también gráficos y animados. Trabaja por pasos con aprobación humana, en 10 a 20 minutos.
- Ninguno genera "un video desde un prompt". Son **cadenas de pasos**: ficha del producto → estrategia o ángulos → guion estructurado → imágenes clave → un clip corto por escena → voz y música → montaje.
- El **guion estructurado por escenas** es la pieza central: de él salen las imágenes, los clips, los subtítulos, el precio y el texto del anuncio.
- Lo barato (estrategia, guion, persona) no se cobra. Los créditos se **reservan al producir y se ajustan al entregar**.
- Cada imagen y cada clip pasan por un **revisor automático** que repite lo que salió mal.

## Orden de lectura

| Archivo | Para qué |
|---|---|
| [01-arquitectura.md](01-arquitectura.md) | Piezas del sistema, módulos, accesos y patrones comunes |
| [02-motor-v2-ugc.md](02-motor-v2-ugc.md) | Motor V2: pasos, endpoints, datos, formatos y estilos |
| [03-motor-v1-fabrica.md](03-motor-v1-fabrica.md) | Motor V1: carrito, temáticas, ángulos, clonación, estados |
| [04-api-y-mcp.md](04-api-y-mcp.md) | API pública y herramientas MCP, con sus diferencias |
| [05-creditos.md](05-creditos.md) | Tarifas, fórmulas, reserva, ajuste y devolución |
| [06-como-replicarlo.md](06-como-replicarlo.md) | Propuesta para construir algo equivalente (es diseño nuestro) |
| [07-video-de-prueba.md](07-video-de-prueba.md) | Un video real de V1: costo, pistas del modelo, tiempos, datos del MP4 y evaluación de calidad |
| [08-precios-modelos.md](08-precios-modelos.md) | Precios de los modelos candidatos en el proveedor original, fal.ai y Replicate |
| [09-modelos-para-campanas.md](09-modelos-para-campanas.md) | Los 10 modelos del informe de campañas: calidad, precio y agregador más barato |

## Niveles de evidencia

Todo dato importante lleva una de estas marcas:

- **[OBS]** Observado: respuesta real del MCP de SendyPro, o lo que mostró la app con la sesión iniciada.
- **[DOC]** Publicado por SendyPro en su documentación pública o en los esquemas de sus herramientas MCP.
- **[WEB]** Leído en el JavaScript o las imágenes que la app entrega al navegador.
- **[INF]** Inferencia nuestra. Puede estar equivocada.

## Fuentes

- MCP de SendyPro: `videos_opciones`, `videos_estado`, `videos_crear` (solo cotización), `disenador_saldo`, `disenador_historial`, `infoproductos_opciones` y los esquemas de las demás herramientas.
- Documentación pública: <https://api.sendypro.com/api/disenador/v1/docs> (Markdown, cubre V1 y V2) y <https://app.sendypro.com/disenador/api>.
- Bundle de la app clásica: `https://app.sendypro.com/static/js/main.2ce6457b.js`. Módulo webpack `30332` = interfaz V2; `37498` = cliente HTTP de V1. El hash cambia con cada despliegue.
- Bundle de Sendy 4.0: `https://app.sendypro.com/4.0/assets/` (`ModoTurbo-*.js`, `TraffickerIA-*.js`, `accesoRol-*.js`).
- Módulo del Patio en Sendy 4.0: `https://app.sendypro.com/4.0/modulos/assets/`. `disenador-CIK-iPhL.js` = portada y árbol de opciones; `Proyecto-eNw6loJm.js` = pantallas de V1 y V2.
- Recorrido por la app con la sesión del dueño de la cuenta, solo lectura: portada del Patio, "Videos con IA", "Mis videos" y el paso Temática de V1.
- Miniaturas de estilos: `https://app.sendypro.com/estilos/<id>.jpg`.

## Qué NO se sabe

- **El código y los prompts del servidor.** Nada de esto es visible desde fuera.
- **Qué modelo genera los clips de video, las voces y la música.** No aparece nombrado en ninguna fuente. El MP4 sugiere clips de 24 fps y de 4 a 6 s, lo que reduce la lista sin identificarlo: ver [07](07-video-de-prueba.md#modelo-de-ia-usado). Solo se nombran los modelos de imagen del avatar (GPT Image y Nano Banana Pro).
- **Con qué se componen las capas del montaje.** La codificación final es de FFmpeg; no se sabe si antes interviene otra herramienta.
- **La salida real de V2, y la de V1 en calidad normal.** Solo se analizó un video, de V1 en económica.
- **Si los segundos extra del video gratis se cobran más tarde.** Minutos después de terminar no se habían cobrado. Ver [05-creditos.md](05-creditos.md#video-gratis-y-segundos-extra).
- **Las respuestas reales de V2.** V2 está cerrado para esta cuenta por los dos caminos: el MCP responde que falta permiso y la app muestra "Muy pronto podrás crear con él" [OBS]. Sus pasos se documentan por [DOC] y [WEB].

## Lo que no se hizo

Se creó un solo video, con el gratuito del mes y autorización del dueño de la cuenta. No se envió ningún formulario de la app y no se llamó a mano a endpoints privados (solo a los que la propia app consulta al abrir cada pantalla).
