# Validación de velocidad por tramo

## Decisión técnica

En la revisión original `8c9bd9c`, la cámara elegía manchas en movimiento. Todos los objetivos en vivo compartían el identificador `live`. La distancia dependía de un tamaño supuesto del vehículo y un campo de visión horizontal fijo de 70°. La sensibilidad multiplicaba directamente la velocidad. Además, el análisis recortaba a 16:9 aunque el visor fuera vertical. La identificación de marca ocurría después de seleccionar el objetivo.

Tramo separa cuatro tareas.

1. El [detector de MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/object_detector/web_js) con EfficientDet-Lite0 INT8 localiza autos, buses y camiones. La categoría puede cambiar entre cuadros. El detector se ejecuta en el dispositivo y procesa como máximo un cuadro a la vez.
2. El seguimiento asigna un identificador por trayectoria a partir de posición, escala y movimiento previo. Solo acepta asociaciones recíprocas con suficiente separación entre candidatos. Descarta recuadros recortados en la base o los laterales. El centro inferior aproxima el contacto con la calle.
3. Las dos líneas delimitan un tramo de longitud conocida. Se interpola el momento en que el punto cruza cada segmento. Se usan los tiempos del video mediante [requestVideoFrameCallback](https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback) o `currentTime` como alternativa. La velocidad media en km/h es `3,6 × metros / segundos`. El intervalo entre inferencias depende del dispositivo.
4. El cálculo exige al menos cinco observaciones, incluyendo los cuadros que delimitan los cruces. Se pierde la trayectoria tras un hueco mayor a 200 ms. Se descartan recorridos de menos de 220 ms, más de 30 s o más de 100 m/s. Son límites operativos iniciales. Un control del fondo puede pedir recalibrar si cambia la escena. En superficies con poca textura puede pasar por alto movimientos.

Los modos rápidos comparten ahora el recorte del visor para el análisis y la captura de fichas. Mantienen sus supuestos de distancia.

## Proyectos contrastados

| Referencia | Qué se aprovechó en VELOX |
| --- | --- |
| [Roboflow Supervision](https://github.com/roboflow/supervision/blob/develop/examples/speed_estimation/ultralytics_example.py) | Separar detección y seguimiento, usar un punto bajo del vehículo y calibrar cada vista. Supervision usa una transformación de perspectiva. Para estimar la media entre dos líneas basta conocer la distancia entre sus cruces en el carril. |
| [TrafficLens](https://github.com/safdar-hussain1/trafficlens) | Analizar en el navegador y condicionar la lectura a tener una escala. |
| [AI Speed Camera](https://github.com/jthomas/ai-speed-camera) | Contrastar el seguimiento con autos estacionados y varios vehículos en movimiento en una vista lateral. |
| [BrnoCompSpeed](https://github.com/JakubSochor/BrnoCompSpeed) | Distinguir la detección, la calibración y la evaluación contra una velocidad independiente. Este conjunto no intervino en los resultados de abajo. |

No se entrenó una red desde cero. El detector preentrenado ya encontró vehículos en las muestras diurnas. Para decidir si hace falta ajustarlo, conviene medir primero pérdidas de detección, cambios de identidad y falsos positivos por condición de luz. Una red mejor para clasificar un auto tampoco aporta por sí sola la distancia entre dos marcas.

## Ensayos en video

**Detección.** En los 13 videos de muestra de [VS13, A dataset for audio-video based vehicle speed estimation](https://slobodan.ucg.ac.me/science/vs13/) se obtuvo al menos una trayectoria de vehículo en cada clip, con un mínimo de 21 observaciones asociadas en la trayectoria más larga. Se analizaron 150 cuadros por clip. Cada muestra contiene un vehículo que se aproxima. Esta comprobación no cuantifica falsos positivos ni valida la velocidad de los 13. La cámara cambia de posición entre grabaciones.

**Velocidad.** Se eligieron siete grabaciones del mismo Kia Sportage con encuadres similares en el archivo completo de VS13. Se usaron las velocidades nominales indicadas en los nombres de los archivos. El conjunto registra pasadas con control de crucero. Los clips carecen de una distancia independiente medida entre las líneas elegidas. Se estimó una separación efectiva de 14,073 m usando solo la pasada a 89 km/h. Esa pasada queda fuera del cálculo del error. La misma escala y las mismas líneas se aplicaron a las seis restantes.

| Referencia (km/h) | Estimación (km/h) | Diferencia (km/h) | Observaciones |
| ---: | ---: | ---: | ---: |
| 86 | 88,61 | +2,61 | 11 |
| 91 | 91,74 | +0,74 | 10 |
| 93 | 94,55 | +1,55 | 10 |
| 96 | 98,72 | +2,72 | 10 |
| 98 | 99,30 | +1,30 | 10 |
| 100 | 94,60 | −5,40 | 10 |

Se obtuvo una lectura por clip en **6 de 6**. El error absoluto medio fue **2,39 km/h** y el máximo **5,40 km/h**. Dos ejecuciones del script de abajo dieron los mismos valores. Una exploración previa, con otra configuración del navegador y un único detector para varios videos, arrojó 2,71 y 5,13 km/h, respectivamente. La escala efectiva también varió, de 14,126 a 14,073 m. La variación exacta no se aisló.

El ensayo mide el detector y el seguimiento con tiempos de muestreo controlados. Omite la colocación manual de las líneas en el teléfono, la pérdida de cuadros por carga en tiempo real y el control del fondo. El rango de velocidades es estrecho y se usó un único auto en condiciones diurnas. **No se puede extrapolar el error a una calle o teléfono distintos.**

**Interfaz y tráfico.** Se reprodujo [Dene Road](https://github.com/jthomas/ai-speed-camera/blob/main/sample_data/dene_road.mp4) como archivo local y como entrada de cámara simulada en Chromium. En la zona central, entre el 30 % y el 70 % del ancho, se comprobaron tres pasos completos hacia la izquierda. Un auto rojo empezaba dentro del tramo y los estacionados quedaron sin lectura. La revisión visual de los cruces del auto oscuro, el furgón y el auto azul concuerda con intervalos de unos 1,27, 1,07 y 1,1 s. El video no proporciona velocidades independientes. Se probaron el cambio de orientación del visor, la repetición, la recalibración y el cierre de la cámara. Falta verificar teléfonos físicos.

## Reproducción

El repositorio no incluye videos de terceros. Descarga y descomprime el archivo de video **KiaSportage.zip** desde [VS13](https://slobodan.ucg.ac.me/science/vs13/). Con FFmpeg instalado, desde la raíz del proyecto, prepara los clips. Ajusta `source_dir` a la carpeta que contiene los MP4 originales.

```bash
source_dir=/ruta/a/KiaSportage
mkdir -p artifacts/vs13
for speed in 86 89 91 93 96 98 100
do
  ffmpeg -i "$source_dir/KiaSportage_${speed}.MP4" -an -map_metadata -1 \
    -vf scale=640:360 -r 30000/1001 -g 5 -preset ultrafast -crf 14 \
    "artifacts/vs13/${speed}.mp4"
done
npm ci
npm run dev
```

Con el servidor de desarrollo en el puerto 8080, abre otra terminal en el proyecto. Se requiere Chromium con soporte H.264. Si ya tienes un ejecutable compatible, define `CHROMIUM_PATH` con su ruta en lugar de descargar el de Playwright.

```bash
npx playwright install chromium
npm run benchmark:vs13 -- artifacts/vs13
```

El script procesa los cuadros pares del 90 al 178 a 30000/1001 fps de origen. Las líneas verticales están en el 24 % y 51 % del ancho y abarcan del 30 % al 93 % de la altura. Ejecuta el mismo trabajador que la aplicación y crea una instancia nueva por video. El valor inicial de 10 m solo permite extraer el tiempo de la pasada de calibración. El script calcula la escala con ese tiempo y los 89 km/h antes de evaluar los demás videos. Se utilizó FFmpeg 7.1.6, Node 24 y Chromium 158 bajo Playwright 1.63.

## Prueba de campo pendiente

Fija el equipo fuera de la vía y utiliza dos referencias en el mismo carril cuya separación esté medida de forma independiente. Contrasta las pasadas con un instrumento de referencia sincronizado. Registra las velocidades de referencia y estimadas, el sentido, los cruces perdidos, los duplicados, el dispositivo y la iluminación. Compara tanto el error como la proporción de vehículos con lectura. Conserva escenas completas fuera de la calibración para evaluar una versión nueva.
