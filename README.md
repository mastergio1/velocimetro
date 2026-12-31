# VELOX

[VELOX](https://github.com/mastergio1/velocimetro) estima la velocidad de vehículos desde el navegador. **Tramo** detecta autos, camiones y buses en la cámara o en un video local. Muestra la velocidad media de cada paso completo en km/h o mph.

## Cómo medir en Tramo

1. Apoya el teléfono fuera de la vía. Elige un tramo recto con dos referencias visibles en el suelo y una separación **conocida** a lo largo del carril. Deja espacio en la imagen antes y después del tramo. Una vista lateral u oblicua facilita el seguimiento.
2. En **Tramo**, pulsa **Activar cámara** o **Abrir video**. En un video usa una grabación a velocidad normal, con cámara fija y sin cortes.
3. Marca la línea A con dos toques, uno por cada borde del carril. Repite en la línea B. Ambas deben atravesar el mismo carril, a la altura de las referencias. Usa **Deshacer** para corregir un punto.
4. Escribe la separación real en metros y pulsa **Medir**. Mantén el encuadre y el zoom fijos. El punto al pie de cada recuadro indica qué parte del vehículo se sigue.
5. Cuando el mismo vehículo atraviese ambas líneas verás su número, sentido, tiempo y velocidad media. Se conservan hasta cinco pasos durante la medición. Si cambias el encuadre, pulsa **Recalibrar**.

Como ejemplo de cálculo, un recorrido de 15 m en 0,90 s da 60 km/h. Un error del 10 % en la distancia produce un error del 10 % en la velocidad si el tiempo es correcto. Introducir una distancia inventada invalida la medición.

**Si aparece un guion**, aún falta un cruce válido. Prueba con más luz, un tramo más largo o un video grabado. Al abrir un archivo, VELOX lo reproduce a un cuarto de velocidad para analizar más cuadros y conserva los tiempos originales para el cálculo.

**Es una estimación óptica experimental.** El punto inferior del recuadro aproxima el contacto con el suelo. Las oclusiones, las sombras, los cambios de perspectiva y la vibración pueden afectar el resultado. El sistema no está homologado para fiscalización. [Pruebas, resultados y límites](docs/validacion.md).

## Modos y privacidad

- **Tramo** es el modo inicial en instalaciones nuevas. Usa EfficientDet-Lite0 INT8 mediante MediaPipe en un trabajador web. Los fotogramas y las mediciones se procesan localmente, sin clave de IA ni envío de imágenes al servidor de identificación. Cambiar de modo cierra la cámara.
- **Pista** y **Disparo** mantienen las estimaciones rápidas por movimiento, tamaño aparente y flujo óptico. Tienen mayor incertidumbre y pueden seguir objetos distintos de vehículos. La aplicación recuerda el último modo elegido.
- **Fichas y catálogo** siguen disponibles en los modos anteriores. Para identificar la marca y el modelo, Pista puede enviar automáticamente un recorte de la cámara al servidor tras mantener el objetivo. El botón Identificar también solicita una ficha. El servidor necesita `XAI_API_KEY`. La memoria y el catálogo se guardan en el dispositivo. Incógnito evita guardar fichas, pero sigue permitiendo la identificación remota.

## Desarrollo

Usa Node.js 22.13+ o 24 y un navegador reciente con WebAssembly, workers de módulo, OffscreenCanvas y WebGL 2. La primera preparación necesita conexión para descargar el [modelo de Google](https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/int8/1/efficientdet_lite0.tflite). El script comprueba su SHA-256 y reutiliza la copia local. Los recursos del detector se sirven desde el mismo origen que la app.

```bash
npm ci
npm run dev
```

Abre [localhost](http://localhost:8080) en el equipo de desarrollo. Para probar la cámara desde otro dispositivo usa HTTPS. En iPhone abre el enlace en Safari y permite el acceso a la cámara.

```bash
npm run typecheck
npm run test:speed
npm run build
```

La suite general se ejecuta con `npm test`. Para repetir el ensayo de velocidad con videos de VS13, sigue la [guía de validación](docs/validacion.md#reproducción).
