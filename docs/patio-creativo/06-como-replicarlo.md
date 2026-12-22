# 06. Cómo construir algo equivalente

> Esto es **propuesta nuestra**, no una descripción de SendyPro. Se apoya en los patrones de los documentos anteriores.

## Decisiones que vale la pena copiar

1. **Guion en JSON como contrato.** Todo lo demás se deriva de él. Valídalo con un esquema.
2. **Imagen clave antes que clip.** Corregir una imagen cuesta mucho menos que un clip de video.
3. **Clips guardados por separado.** Permite reeditar gratis y repetir solo la escena que falló.
4. **Cobrar tarde.** Estrategia y guion gratis; el gasto empieza al aprobar.
5. **Texto y tarjeta final con código**, nunca dibujados por el modelo: así precio, marca y botón siempre salen bien. SendyPro hace lo contrario con la tarjeta final de V1: parece una imagen generada con el texto dentro. Queda más vistosa, pero hay que revisar el texto.
6. **Pantallas de app como gráficos**, no como filmación.
7. **Revisor entre pasos**, con un máximo de intentos.
8. **Temáticas como estructuras narrativas** guardadas en datos, no en código.

## Orden sugerido

| Fase | Resultado |
|---|---|
| 1 | Ficha → ángulos → guion en JSON, editable |
| 2 | Imágenes clave, con la foto real del producto como referencia |
| 3 | Un clip por escena, en paralelo, con reintento por escena |
| 4 | Voz, subtítulos, música, tarjeta final y montaje |
| 5 | Revisor automático y medición de costo por video |
| 6 | Créditos: cotizar, reservar, ajustar, devolver |
| 7 | Persona consistente (V2) y clonación de anuncios |

Empieza por una sola temática con narrador, sin personas hablando. Evita el problema más difícil: labios sincronizados y la misma cara en todas las escenas.

## Contrato mínimo del guion

```json
{
  "titulo": "",
  "angulo": "",
  "escenas": [
    {
      "numero": 1,
      "objetivo": "gancho | problema | producto | resultado | oferta",
      "tipo": "narrador | dialogo | cancion | mudo",
      "hablante": "",
      "voz": "Lo que se dice",
      "queSeVe": "Lo que se muestra"
    }
  ],
  "cierre": { "titular": "", "oferta": "", "detalle": "", "llamado": "", "voz": "" },
  "copy": { "titulo": "", "textoPrincipal": "", "mensajePrecargado": "" }
}
```

Los campos son los observados en V1; `inicio` y `fin` se agregan cuando ya existe el audio.

## Trabajo por escena

Guarda cada escena como tarea propia: `estado`, `intentos`, `imagen`, `clip`, `audio`, `duracionReal`, `costo`, `error`. Con un id de solicitud único por pedido, repetir una llamada no duplica gastos.

## Riesgos

- **Personas**: clonar cara o voz exige consentimiento verificable. Un avatar de IA que da una "reseña" como cliente puede ser publicidad engañosa según el país y las reglas de Meta.
- **Clonar anuncios**: copia la estructura, no frases, marca ni imágenes ajenas.
- **Promesas**: bloquea testimonios, cifras y efectos de salud que el cliente no haya dado.
- **Marca**: toma los patrones, no los textos, nombres ni el código de SendyPro.

## Para cerrar las dudas

1. Pedir a un administrador permiso UGC y ejecutar `videos_ugc_opciones`.
2. Con aprobación del dueño, usar el video gratis del mes en V1 y registrar estados, tiempos y guion completo.
3. Analizar ese MP4 con `ffprobe`: resolución, fps, códec, etiquetas y cortes de escena.
