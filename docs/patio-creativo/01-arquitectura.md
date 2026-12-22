# 01. Arquitectura

Marcas de evidencia: ver [README](README.md#niveles-de-evidencia).

## Vista general

```mermaid
flowchart TD
  U[App web] --> P1["/video-anuncios (V1)"]
  U --> P2["/disenador-v2 (V2)"]
  U --> P3["/empleado/* (imágenes)"]
  K[API Key] --> A1["/api/disenador/v1"]
  K --> A2["/api/disenador/v2"]
  M[Agente por MCP + OAuth] --> MC["/mcp"]
  T[Trafficker IA y Modo Turbo] --> S
  P1 --> S[Servidor: valida, cotiza, reserva créditos]
  P2 --> S
  P3 --> S
  A1 --> S
  A2 --> S
  MC --> S
  S --> C[Cola de trabajos]
  C --> G[Modelos de IA: texto, imagen, video, voz]
  G --> R[Revisor automático]
  R -->|sale mal| G
  R -->|bien| E[Montaje]
  E --> F[MP4 + guion + texto del anuncio]
```

Las entradas y las rutas son [DOC]/[WEB]. La cola se deduce del estado `en_cola` y del texto "apenas haya un turno libre en la fábrica" [WEB]. Que todas las entradas compartan el mismo servicio interno es [INF].

## Piezas técnicas

| Pieza | Dato | Evidencia |
|---|---|---|
| API | `https://api.sendypro.com`, Express detrás de Cloudflare | cabeceras HTTP |
| App clásica | React con webpack y Material UI. Incluye una copia del Patio Creativo | [WEB] |
| Sendy 4.0 | React con Vite y HeroUI, en `/4.0/`. Ruta `/disenador`; `/sendy` redirige allí | [WEB] |
| Patio en 4.0 | Módulo aparte en `/4.0/modulos/assets/`, sin iframe. Usa los mismos endpoints de video que la app clásica | [OBS] [WEB] |
| Avance de trabajos | Consulta periódica; no se vieron websockets en estos módulos | [WEB] |
| Archivos en la app | Se piden autenticados como blob | [WEB] |
| Archivos por API | MP4 con enlace firmado (`?t=<token>`), sin cabeceras | [DOC] |
| Permiso | Área de acceso `disenador` en el perfil del usuario | [WEB] |

## Módulos del Patio Creativo [WEB]

| id | Qué crea | Ruta interna |
|---|---|---|
| `video` | Video anuncios | `/disenador-v2` y `/video-anuncios` |
| `pintor` | Anuncios en imagen | `/empleado/pintor-imagen` |
| `landing` | Secciones de landing en imagen | `/empleado/pintor-imagen` y `/lote` |
| `mockup`, `foto-pro`, `portada-curso`, `thumbnail` | Estudio IA | `/empleado/estudio` |
| `logos` | Logo, isotipo, avatar, mascota | `/empleado/logo-imagen` |
| `infoproducto` | Ebooks PDF | `/infoproductos` |
| `descargable` | Imprimibles PDF | `/descargables` |

V2 incluye además un formato `imagenes`: un kit de anuncios estáticos con análisis estratégico previo y 7 formatos [WEB].

La asignación de `landing` a `pintor-imagen` sale del campo `modoDiseno` (`anuncio` o `landing`) y de `sectionType`.

## Entrada a los videos en Sendy 4.0 [WEB]

La portada "Videos con IA" une los dos motores para que la persona no tenga que conocerlos:

1. `GET /disenador-v2/catalogo` devuelve un `arbol`: tipo de video → `tematicas[]` → `capas[]` (opciones con una `recomendada`).
2. Cada temática trae `motor` y `destino`. Con `motor: v1` abre la Fábrica; si no, crea un proyecto V2 con `formato = destino`.
3. Las capas elegidas se vuelcan al brief: `grabacion`, `acabado`, `gancho`, `edicion`, `subtitulos`, `sonido`, `estiloEdicion`, `estilo` (el "mundo" de los animados), `tipoAnuncio`, `generoPersona` y `estiloGrafico`. Los valores automáticos no se envían.
4. `puedeCrear` decide si V2 está abierto. Si la petición falla, la app usa `{formatos: [], mercados: [], puedeCrear: false}` y muestra el aviso "Muy pronto".

En la cuenta usada el estado era exactamente ese valor de respaldo [OBS]. O sea, el aviso no prueba que V2 esté sin terminar: lo más probable es que el servidor rechace a este usuario, igual que hace el MCP [INF]. V1 sí estaba habilitado, desde la tarjeta "Mis videos animados, clonados y anteriores" [OBS].

Buena idea para copiar: **el catálogo y el enrutado viven en el servidor**, así que se pueden agregar temáticas o cambiarlas de motor sin publicar otra versión de la app.

## Patrones que se repiten en todo el Patio

1. **Trabajo asíncrono con estado y etapa.** Crear responde al instante con un id; luego se consulta.
2. **"Director" antes de producir.** Los PDF usan los mismos nombres de estado que V1 (`en_cola`, `dirigiendo`, `completado`, `fallido`) y cambian solo la producción (`generando`, `ensamblando`). Sugiere una base común [INF].
3. **Cotizar, aceptar, ejecutar.** Toda acción con costo exige `costoAceptado`. Sin él, solo cotiza.
4. **Idempotencia en imágenes.** Cada pedido lleva un id de solicitud. Si la red falla, el cliente consulta `/disenador/imagenes/solicitudes/<id>` (hasta 36 veces, cada 5 s) en vez de repetir, para no cobrar dos veces [WEB].
5. **Reserva y devolución.** Ver [05-creditos.md](05-creditos.md).
6. **Revisor automático con repetición.** En V2 cada pieza guarda cuántos `intentos` tuvo [WEB].

## Quién más usa los videos

- **Modo Turbo**: chat con IA de Sendy 4.0 que puede proponer y crear videos. Junta en una galería los resultados de V1, V2, imágenes y PDF [WEB].
- **Trafficker IA**: campañas de Meta Ads que generan creativos y convierten imágenes ganadoras en video (acción `evolucionar_video`). Usa por defecto `formatoVideo: auto` y `estiloVideo: casa` [WEB].
- **Cazador de Winners**: busca anuncios ganadores; sirve de insumo para ángulos y clones [DOC].
