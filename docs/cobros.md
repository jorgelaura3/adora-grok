# Cómo cobrar a los clientes

Notas para cuando Adora AI salga de la beta cerrada. **Nada de esto está construido**, salvo lo que se indica en «Lo que ya existe». Datos del 28-12-2026, en USD.

Este repo es público: aquí no se anotan márgenes ni precios de venta.

## Decisiones tomadas

- En la beta cerrada los invitados no tienen límite de gasto. Solo se lleva la cuenta para cobrarles después.
- El invitado ve precios totales, nunca modelos ni proveedores.

## Propuesta: créditos prepagados

1. **Precio fijo** según estilo, duración y calidad, calculado sobre el máximo más el margen.
2. **Reservar los créditos antes de empezar**, y no crear el video si no alcanzan.
3. **Correcciones automáticas incluidas.** Los cambios que pida el cliente cuestan créditos aparte, con el precio a la vista.
4. **Devolver los créditos** si el video falla por culpa del sistema.
5. **Cobrar en dos partes:** una pequeña por el borrador animado y el resto al aprobarlo. En ese punto ya hay guion, imágenes y voz del narrador, así que el estimado de los clips es más preciso.

El rango de costo queda solo para el administrador. El cliente ve un número.

## De dónde sale el rango de costo

Lo que cambia son los intentos, no la tarifa. Una entrevista de 15 s en 720p, sin cierre a medida:

| Parte | Si sale a la primera | Con todas las correcciones |
|---|---|---|
| Guion y revisiones | 0,21 (7 pedidos) | 0,69 (14 pedidos) |
| Imágenes de 3 escenas | 0,21 (3 imágenes) | 0,62 (9: hasta 3 intentos por escena) |
| Clips | 0,63 | 0,63 |
| Voz | menos de 0,01 | menos de 0,01 |
| **Total** | **1,05** | **1,95** |

- Los clips no se rehacen solos, por eso casi no varían. En videos más largos cambian un poco, porque cada frase puede durar más o menos.
- Casi toda la diferencia ocurre **antes** del borrador animado. Al aprobarlo, lo que falta por gastar se conoce bastante bien.
- El máximo no cuenta las entregas que fallan y se repiten, ni los cambios que pide la persona.

## Costos para calcular tarifas

Estimado del estudio, sin cierre a medida (el cierre suma entre 0,05 y 0,17):

| Video | 480p | 720p | 1080p | 2K |
|---|---|---|---|---|
| Entrevista, 15 s | 0,74–1,63 | 1,05–1,95 | 1,68–2,58 | 2,76–3,66 |
| Entrevista, 30 s | 1,42–3,37 | 2,05–4,21 | 3,31–5,89 | 5,47–8,77 |
| Entrevista, 60 s | 3,26–7,76 | 4,73–9,72 | 7,67–13,64 | 12,71–20,36 |
| Animado con narrador, 15 s | 0,52–1,42 | 0,62–1,53 | 0,87–1,77 | no hay |
| Animado con narrador, 30 s | 1,10–2,86 | 1,46–3,22 | 2,28–4,04 | no hay |
| Animado con narrador, 60 s | 2,37–6,42 | 3,05–7,09 | 4,57–8,61 | no hay |
| Cantado, 30 s | 0,83–2,44 | 1,04–2,76 | 1,50–3,50 | no hay |

Cobro real medido, todos en 720p:

| Video | Costó |
|---|---|
| Entrevista, 3 escenas, 16 s | 1,09 |
| Entrevista, 5 escenas, 24 s | 2,35 |
| Plastilina con guion propio, 24 s | 1,14 |
| Anuncio con coro, 28 s, con un clip rehecho | 1,41 |

Son muy pocos videos para fijar tarifas. El mínimo de la entrevista se ajustó además con el primero de esta tabla. Conviene empezar cobrando sobre el máximo y, cuando haya decenas de videos por estilo, revisar la tarifa con el costo promedio real.

## Para que el cliente sepa si le alcanza

- Una tabla de precios pública por estilo, duración y calidad, visible antes de recargar.
- En cada paquete, cuántos videos salen: «alcanza para unos N videos de 15 s en 720p».
- Antes de crear: precio, saldo actual y saldo que quedará.
- Si no alcanza: cuánto falta, y opciones que sí caben (menos calidad o menos duración).

## Costos que no se ven en el precio de un video

- **Gastos sin video:** ideas y ángulos, analizar un anuncio para clonarlo, crear personas y las muestras de voz. Hay que decidir si van incluidos, con un tope gratis, o se cobran.
- **Borradores que nadie aprueba:** ya se gastó en guion, imágenes y voz. Es la razón de la primera parte del cobro.
- **Videos que fallan:** si se devuelven los créditos, lo ya gastado en el proveedor lo pone el negocio. Runware no cobra lo que rechaza al validar ni lo que frena su moderación.
- **Fijos y comisiones:** servidor, almacenamiento, comisión de la pasarela de pago, impuestos y cambio de moneda.
- **El proveedor cambia sus precios:** la tarifa debe poder cambiarse sin tocar los videos ya pedidos. Cada pedido guarda el precio que aceptó el cliente.

## Lo que ya existe

- Página «Gasto por invitado», solo para el administrador, con CSV. Con Runware guarda lo cobrado de verdad; con los demás motores, un estimado.
- Página «Mi uso»: cada invitado ve lo que lleva acumulado y en qué se fue, sin modelos. Muestra el costo, sin margen, y aclara que el importe final lo confirma quien administra.
- El gasto se conserva aunque se borre el video.
- Precio por calidad antes de crear, y desglose por modelo solo para el administrador.
- El borrador animado, que es el punto natural para la segunda parte del cobro. Paso a paso todavía no lo tiene.

## Lo que falta antes de cobrar

1. **Cuentas de verdad.** Hoy la clave de invitado es compartida y el nombre no lleva contraseña: cualquiera podría gastar el saldo de otro.
2. **Saldo y movimientos:** recarga, reserva, cobro, devolución y ajuste, cada uno con fecha y motivo. Una misma operación repetida no debe cobrar dos veces.
3. **Tarifas** que el administrador pueda editar.
4. **Pasarela de pago** y paquetes de recarga.
5. **Reglas escritas para el cliente:** qué incluye un video, qué cuesta un cambio, cuándo se devuelve, si los créditos vencen y qué pasa al cancelar a medias.

## Cómo lo hace SendyPro

Cobra un precio base por clip, reserva los créditos al producir y los devuelve si falla. Los segundos extra se cobran al final, aunque el saldo quede negativo. Ese ajuste sorpresa es justo lo que un precio fijo evita. Detalle en [patio-creativo/05-creditos.md](patio-creativo/05-creditos.md).
