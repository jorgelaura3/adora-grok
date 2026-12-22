# 05. Créditos

Marcas de evidencia: ver [README](README.md#niveles-de-evidencia). Tarifas del 2026-12-21.

## Tarifas [DOC], V1 confirmada con [OBS]

| Producto | Costo en créditos |
|---|---|
| Video normal (HD) | 1000 por clip o escena de 4 s, más 220 por segundo extra |
| Video económico | 600 por clip o escena de 4 s, más 130 por segundo extra |
| `animados` (V2) | 1300 por escena |
| `historia-simple`, `explicado` (V2) | 5200 fijos |
| Imagen | 250 |
| PDF | 75 por página o ilustración |

Gratis cada mes: 1 video (compartido entre V1 y V2), 15 imágenes y 1 PDF de hasta 15 páginas.

El cliente calcula ese precio fijo como `clipsHistoria × creditosPorClip`, con 4 como valor por defecto [WEB]. Como 5200 / 4 = 1300, `creditosPorClip` sería 1300 [INF].

## Ejemplos

- V1, 6 clips, normal: 6 × 1000 = **6000** como base.
- V1, 6 clips, económico: 6 × 600 = **3600** como base.
- V2, 25 a 30 s: 6000 a 7500 en normal, 3600 a 4500 en económico [DOC].

## Ciclo del cobro

```mermaid
flowchart LR
  Q[Cotizar] --> OK[costoAceptado] --> R[Reservar base] --> P[Producir]
  P -->|listo| A[Ajustar con la duración real]
  P -->|falla o se cancela a tiempo| D[Devolver reserva]
```

- **V1** reserva el precio base. Los segundos extra se cobran al entregar, **aunque el saldo quede negativo**. Con saldo negativo no se crean videos nuevos y la deuda sale de la próxima recarga [DOC].
- **V2** reserva lo que estima el guion y ajusta por escena al entregar [DOC].
- Cancelar: V1 en `en_cola`, `dirigiendo` o `produciendo`; V2 solo antes de grabar [DOC].
- Rehacer o grabar de nuevo se cobra entero. Reeditar en V2 es gratis.

## Video gratis y segundos extra

- El catálogo de la cuenta trae `cobro.gratisDisponible: true` [OBS].
- El cliente pone en 0 solo el **precio base del primer video** del carrito, y en la misma pantalla avisa que "los segundos extra se cobran al terminar el video" [WEB].
- **Prueba real [OBS]:** 6 clips en económico duraron 35,87 s, con 24 s incluidos. Minutos después, `segundosExtra` seguía en `null`, `creditos` en 0 y el saldo no había cambiado.
- Parece que el video gratis cubre los segundos extra, pero `liquidado` seguía en `false`: no se descarta un cobro posterior [INF].
- Si se cobraran, a 130 créditos por segundo serían unos 650 (contando solo las escenas, 29,03 s) o 1540 (contando también la tarjeta final) [INF].
- **Precio equivalente de ese video si fuera pagado:** 3600 de base [OBS] más los segundos extra, entre 4250 y 5140 en total [INF]. Detalle en [07-video-de-prueba.md](07-video-de-prueba.md#costo-en-créditos).
- Para presupuestar un video pagado, no confíes en la estimación de duración de la app: aquí se quedó corta por 8 s.

## Costo real para SendyPro

El servidor calcula el costo en USD por video (`costoUsd`, `usdClips`, `usdIA`) y la interfaz sabe mostrarlo, pero no vimos ningún valor. No hay base para estimar su margen.

## Recargas

Paquetes `whop_5` (15 000), `whop_10` (32 500) y `whop_15` (50 000 créditos) [OBS]. Se paga por Whop: la app crea un checkout con un `solicitudId` y luego verifica la recarga [WEB]. Los sufijos podrían ser el precio en dólares [INF].
