# 04. API pública y MCP

Marcas de evidencia: ver [README](README.md#niveles-de-evidencia). La referencia oficial está en <https://api.sendypro.com/api/disenador/v1/docs>; aquí van el mapa y las trampas.

## Autenticación

- API: cabecera `X-Api-Key` o `Authorization: Bearer`. La clave (`sk_sendy_...`) se obtiene en la app. **No la guardes en el repositorio.**
- MCP: `https://api.sendypro.com/mcp` con OAuth, sin clave. Hereda los permisos del usuario conectado.

## API V1 [DOC]

Base `https://api.sendypro.com/api/disenador/v1`

| Ruta | Uso |
|---|---|
| `GET /cuenta` | Saldo y catálogo |
| `POST /angulos` | Ideas, gratis |
| `POST /fotos`, `POST /referencias` | Subidas |
| `POST /videos` | Crea el carrito. Responde 202 con `loteId` |
| `GET /lotes/:loteId` | Estado inmediato |
| `GET /lotes/:loteId/esperar?timeout=20` | Espera larga, máximo 22 s por llamada |
| `POST /lotes/:loteId/cancelar`, `POST /videos/:id/cancelar` | Cancela |

Estados del lote: `en_progreso`, `completado`, `completado_con_errores`.

## API V2 [DOC]

Base `https://api.sendypro.com/api/disenador/v2`

| Ruta | Uso |
|---|---|
| `GET /formatos`, `GET /precio` | Catálogo y tarifas |
| `POST /videos` | Crea **un** video |
| `GET /videos/:id` | `trabajando` (con `paso` y `progreso`), `listo` o `error`. Consultar cada 30 a 60 s |
| `POST /videos/:id/cancelar` | Solo antes de grabar |

La API V2 es una versión automática del proyecto de la app: no expone la elección de ángulo, guion ni persona.

## Herramientas MCP

| Herramienta | Motor | Nota |
|---|---|---|
| `videos_opciones`, `videos_estado` | V1 | Solo lectura |
| `videos_crear` | V1 | Sin `costoAceptado` solo cotiza |
| `videos_rehacer` | V1 | Cobra como video nuevo |
| `videos_cancelar` | V1 | Por `id` o `loteId` |
| `videos_ugc_opciones`, `videos_ugc_estado` | V2 | Solo lectura |
| `videos_ugc_crear` | V2 | Un video por llamada |
| `videos_ugc_reeditar` | V2 | Gratis, unos 5 min |
| `videos_ugc_cancelar` | V2 | Solo antes de grabar |
| `crear_enlace_para_archivos` | ambos | Da el `subidaId` de fotos y videos |

### Cotización real [OBS]

`videos_crear` con 1 `mecanismo-3d` de 6 clips y 2 `entrevista-callejera` de 8 clips, en calidad económica:

```json
{
  "requiereConfirmacion": true,
  "costoCreditos": 9600,
  "videos": [
    { "tematica": "mecanismo-3d", "clips": 6, "creditos": 0 },
    { "tematica": "entrevista-callejera", "clips": 8, "creditos": 4800 },
    { "tematica": "entrevista-callejera", "clips": 8, "creditos": 4800 }
  ]
}
```

(Recortado: faltan `calidad`, saldo y textos de ayuda.) El video gratis del mes se aplicó al **primero** del carrito, no al más caro. Conviene poner primero el que tenga más clips.

## Trampas

1. **`costoAceptado` significa cosas distintas.** En `videos_crear` es el **total**. En `videos_ugc_crear` es el precio **por escena** (1000, 600 o 1300) [DOC].
2. **Permisos separados.** El mismo usuario pudo usar `videos_*` y recibió "no tiene permiso" en `videos_ugc_*` [OBS]. La app también le cierra V2, con el aviso "Muy pronto podrás crear con él" [OBS]. No sabemos si lo abre un administrador de la cuenta o si depende de que SendyPro lo habilite.
3. **Nombres de calidad.** V1 usa `clips` y `economica`. V2 usa `normal` y `economica`.
4. **Países.** V2 admite además `AR` y `ES`.
5. **Nombres de estado final.** V1: `completado`. V2: `listo`.
6. **La documentación se contradice** en cancelar todo: `/videos/cancelar` en el Markdown y `/videos/cancelar-todos` en la web. También sugiere `timeout=45` y luego fija un máximo de 22.
7. **Foto en `ugc-con-producto`.** La API la llama opcional; el MCP, obligatoria. Sin foto, usa `ugc-sin-producto`.
8. **Parámetros solo de API V2:** `duracion` (15 a 40 s) y `plantilla`. **Solo de MCP:** `trend`.
9. **Límites de archivos.** API V2: imagen 15 MB, video 80 MB. App V1: foto 12 MB.

## Flujo recomendado para un agente

1. `videos_opciones` o `videos_ugc_opciones`: catálogo, saldo y si queda el gratis.
2. Reunir la ficha del producto. No inventar cifras ni testimonios.
3. V1: escribir 3 a 5 ángulos y dejar elegir.
4. Cotizar sin `costoAceptado` y mostrar el costo.
5. **Solo con un sí explícito**, repetir con `costoAceptado`.
6. Consultar estado: V1 cada 1 a 2 min, V2 cada 30 a 60 s.
