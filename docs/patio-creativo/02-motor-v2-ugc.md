# 02. Motor V2: persona a cámara, gráficos y animados

Marcas de evidencia: ver [README](README.md#niveles-de-evidencia). Este motor no se pudo probar ni por MCP ni en la app: está cerrado para la cuenta usada. Ningún paso es [OBS].

## Idea

La unidad es un **proyecto** que avanza por pasos. En la app, la persona aprueba cada paso. Por API o MCP, el sistema elige solo lo recomendado y llega hasta el final [DOC].

## Pasos [WEB]

```mermaid
flowchart LR
  B[brief] --> E[estrategia y ángulos] --> G[guiones] --> A[avatar] --> P[producción] --> L[listo]
  G -->|nota de ajuste| G
  A -->|otras opciones| A
  L -->|reeditar sin costo| L
```

| Paso | Qué hace | Quién decide |
|---|---|---|
| `brief` | Ficha del producto y fotos | Persona |
| `estrategia` / `angulos` | Analiza y propone ángulos. Cerca de 1 min | Elige hasta 3; **cada ángulo es un video** |
| `guiones` | Un guion por ángulo, clip a clip | Ajusta con una nota libre |
| `avatar` | 4 opciones de persona. 1 a 2 min | Elige una, o pide otras con una nota |
| `produccion` | Graba y edita. 10 a 20 min | Nadie; corre sola |

Los formatos sin persona se saltan `avatar`. Los `animados` usan otro circuito, descrito abajo.

### Etapas de la producción

`plan` (planificar tomas) → `imagenes` → `clips` → `voz` (voz y música) → `montaje`.

### Qué devuelve la estrategia

- `vozCliente`: `dolores`, `deseos`, `objeciones`, y `textuales` (si salen de reseñas reales o son hipótesis).
- `mecanismo`: `problema` (por qué pasa) y `solucion` (por qué el producto lo resuelve).
- `nivelConsciencia`: `nivel` y `recomendacion`.
- `angulos[]`: `numero`, `nombre`, `tipo`, `hook`. Más `recomendados[]`.
- `suposiciones[]`: lo que la IA asumió. Buen detalle: lo muestra en vez de ocultarlo.

### Qué contiene un guion

- `titulo`, `nivel`, `emocion`, `montaje`, `porQueConvierte`.
- `clips[]`: `numero`, `funcion`, `rotulo`, `seVe` (lo visual), `dice` (lo hablado) y `hablante` (`voz` = voz en off, `B` = segunda persona).
- `creditosNormal` y `creditosEconomica`: el precio ya calculado.
- Si `seVe` contiene la marca `TOMA DE DESEO`, esa toma cuenta como **una escena más** al cobrar.

### Cómo se crea la persona

- Pide 4 candidatas a **dos modelos de imagen**: GPT Image y Nano Banana Pro.
- Un revisor da a cada una `puntaje` sobre 10, `motivo` y `recomendado` (la más real).
- El criterio buscado es "natural e imperfecta", para que no parezca IA.
- La elegida es la base de todo el video. Su registro guarda varios `archivos`; probablemente vistas o referencias de la misma persona [INF].
- Opciones de entrada: descripción, foto de inspiración, o "clónate" con 3 fotos de la cara (frente y ambos perfiles).

### Voz

| `modoVoz` | Resultado |
|---|---|
| `original` | La voz que genera cada clip |
| `fija` | Dos versiones: la de los clips y otra con voz de catálogo |
| `clonada` | Igual, con la voz del usuario. Pide audio de hasta 3 min y consentimiento explícito |

En `fija` y `clonada` se entrega `video` y `videoVoz`. Esto implica que **el modelo de video genera voz y labios juntos**, y que la voz mejorada se aplica después [INF].

El propio producto avisa que "a veces el generador de video rechaza la frase del precio y hay que regrabarla". Por eso, por defecto, el anuncio no dice precios.

## Reglas del resultado [DOC]

- Vertical 9:16. Escenas de 2 a 4 s; de 9 a 11 escenas en videos de 30 a 35 s en persona a cámara, moda y app.
- Cada escena en otro lugar, con otro plano y cámara en movimiento, y con algo pasando alrededor.
- Lo que ocurre en una pantalla se muestra en un **celular dibujado**, no filmado.
- Cierre con la foto real del producto, nombre, lista con ✓ y botón.
- Música con ritmo y sin melodía que tape la voz. Podcast y dualcast van sin música.

Ojo: la misma documentación, en precios, habla de 6 a 7 escenas de 4 a 5 s para 25 a 30 s. Las escenas cobradas y los cortes visibles no parecen ser lo mismo [INF].

## Formatos [DOC]

| Formato | Persona | Archivos | Calidad económica |
|---|---|---|---|
| `ugc-con-producto` | 1 | Foto del producto (la API la da por opcional; el MCP la exige) | Sí |
| `ugc-sin-producto` | 1 | Ninguno | Sí |
| `pantalla-dividida` | 1 | Foto opcional | Sí |
| `moda` | 1 | 1 a 4 fotos de prendas, obligatorias | Sí |
| `app` | 1 | Grabación de pantalla, obligatoria | Sí |
| `voz-en-off` | 1 | Foto opcional | Sí |
| `podcast`, `dualcast`, `sketch` | 2 | Foto opcional | Sí |
| `producto-solo` | 0 | 1 a 3 fotos, obligatorias | No |
| `historia-simple` | 0 | Foto opcional | No, precio fijo |
| `explicado` | 0 | Foto y hasta 4 capturas, opcionales | No, precio fijo |
| `animados` | 0 | Foto opcional | No |
| `trend` | ? | Video a replicar. Solo figura en el esquema MCP | ? |

`historia-simple` y `explicado` **no usan modelos de video**: se dibujan con código [DOC]. Por eso tienen precio fijo.

### Circuito de `animados` [WEB]

Investiga datos reales en la web → define cliente y ángulos (`titular`, `dolor`, `reframe`, `metafora`) → varios guiones, uno definitivo y variantes → storyboard y prompts por escena → auditoría → producción. La preparación tarda de 5 a 15 min.

## Opciones creativas [DOC]

- `estilo` (edición, subtítulos y sonido juntos): `casa` (defecto), `apple`, `metal`, `rotulador`, `minusculas`, `collado2`. Reemplaza a `edicion`, `subtitulos` y `sonido`; no se mezclan.
- `tipoAnuncio`: `resena`, `demostracion`, `unboxing`, `antes-despues`, `comparacion`, `mito`. Sin él, venta directa.
- `gancho`: `curiosidad`, `controversia`, `urgencia`, `transformacion`, `identificacion`, `lista`, `autoridad`, `comparacion`, `historia`, `shock`, `reto`. Sin él, rota.
- `grabacion`: `automatico`, `un-lugar`, `recorrido`, `dinamico`, `calle`.
- `acabado`: `perfecta` o `natural`.
- `estiloAnimacion`: `pixar`, `claymation`, `wes-anderson`, `apple`, `scifi`.
- `estiloGrafico` (solo `explicado`): `personajes`, `plano`, `neon`, `tarjetas`.

Según la documentación, el estilo `casa` pone letras gigantes **detrás** de la persona. Eso exige separar a la persona del fondo en cada cuadro [INF].

### Cómo se ve cada estilo [WEB]

La app publica una miniatura por estilo (`/estilos/<id>.jpg`, 440×320, dos cuadros cada una). Todas usan la misma persona, el mismo vestuario y un producto de ejemplo, "BlendGo":

| id | Lo que se ve |
|---|---|
| `casa` | Palabra clave enorme en amarillo o blanco con brillo, conector pequeño manuscrito, destellos, contador circular y recorte del problema |
| `apple` | Texto blanco discreto y tarjetas translúcidas con icono, rótulo y dato ("30 s") |
| `metal` | Mayúsculas en cursiva con degradado: rojo para el problema, azul para la solución. Etiqueta con la marca |
| `rotulador` | Letra manuscrita, palabra en naranja rodeada a mano, foto del producto en una esquina |
| `minusculas` | Palabra gigante detrás de la cabeza, ficha del producto abajo y cierre con fondo desenfocado, tarjeta y botón |
| `collado2` | Palabra amarilla gigante detrás de la cabeza y placas de color liso con el nombre del producto |
| `lineas` | Como `casa`, con contador sin círculo. Es un valor de `edicion`, la opción antigua: líneas blancas que van de la persona a cada icono [DOC]. No es un `estilo` |

Qué enseñan:

- Parecen **los mismos clips con distinta edición**. Encaja con que el montaje sea un paso separado y la reedición sea gratis.
- En `minusculas` y `collado2` la cabeza tapa parte de las letras: hay recorte de la persona de verdad. En la miniatura de `casa` el texto va por delante.
- El texto es nítido y uniforme entre cuadros: se compone por código sobre el clip, no lo dibuja el modelo de video [INF].
- El esquema se repite: problema en el primer cuadro, producto y dato en el segundo, con una o dos palabras destacadas.

## Reeditar

`videos_ugc_reeditar` rehace el montaje con los **mismos clips**, gratis, en unos 5 min. Demuestra que guardan los clips por separado y que el montaje es un paso independiente. Es una de las mejores decisiones del diseño.

## Endpoints internos de la app [WEB]

Prefijo `/disenador-v2`. Requieren sesión; no se llamaron.

| Método y ruta | Uso |
|---|---|
| `GET /catalogo` | Formatos, mercados, estilos, tarifa y `arbol` de opciones |
| `GET /proyectos` | Lista (la app consulta cada 15 s; se guardan 30 días) |
| `POST /proyectos` | Crea con `{formato, brief}` |
| `GET /proyectos/:id` | Detalle (cada 3,5 s mientras trabaja) |
| `POST /proyectos/:id/estrategia` | Repite la estrategia |
| `POST /proyectos/:id/angulos` | `{angulos:[números]}`: escribe los guiones |
| `POST /proyectos/:id/guiones/:guionId/ajustar` | `{nota}` |
| `POST /proyectos/:id/avatar` | `{nota}`: genera opciones |
| `POST /proyectos/:id/avatar/elegir` | `{archivo}` |
| `POST /proyectos/:id/animado/guion` | `{guion}`: elige variante |
| `POST /proyectos/:id/producir` | `{guiones, calidad}`: **aquí empieza el cobro** |
| `POST /proyectos/:id/videos/:guionId/editar` | Reedita sin costo |
| `POST /proyectos/:id/videos/:guionId/cancelar` | Solo en `en_cola` |
| `POST /proyectos/:id/kit` | Kit de imágenes: `{paleta, modo, mas}` |
| `GET /proyectos/:id/archivos/:archivo` | Imagen o MP4 |
| `POST /archivos` | Sube un archivo |

Estados del video: `en_cola`, `produciendo`, `listo`, `error`, `cancelado`. Además hay marcas `cancelando` y `reeditando`.
