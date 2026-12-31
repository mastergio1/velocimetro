# Validación de VELOX

## Auto

La cámara o el archivo de video se inician sin señalar un auto, trazar líneas o proporcionar una distancia. Se usan las mismas detecciones y el mismo sistema de asociación de trayectorias de Tramo. Se acepta una lectura cuando al menos cinco de las seis últimas categorías son de auto, incluida la actual. Si hay varios candidatos se conserva el objetivo activo mientras siga siendo válido. Al elegir uno nuevo se prioriza el más cercano al centro del encuadre. Los identificadores son temporales.

**Qué mide y qué supone.** Un vehículo grande y lejano puede proyectar la misma imagen que uno más pequeño y cercano. La escala física depende de un supuesto cuando falta una referencia métrica independiente. Es un problema conocido en la [estimación de velocidad por visión](https://doi.org/10.1049/itr2.12079). Las siguientes constantes son aproximaciones de diseño que se exploraron en videos de desarrollo. No representan una calibración de cada iPhone.

- **De perfil** se estima qué fracción del largo de la carrocería recorre el auto por segundo. Se usa un largo de referencia de 4,4 m. Si el auto mide realmente 5 m y se ve de perfil perfecto, ese supuesto por sí solo subestima la velocidad en un 12 %.
- **Al acercarse o alejarse** se usa el cambio de tamaño aparente y la posición del centro. Las coordenadas se normalizan al lado largo del video. Para una caja de ancho `w`, con centro horizontal `x` relativo al centro de la imagen, se aproxima la distancia axial como `Z = 0,78 × ancho efectivo / w` y la posición lateral como `X = x × ancho efectivo / w`. El ancho parte de 1,8 m y añade hasta 0,65 m en función de la proporción de la caja para representar parte del costado visible. El valor 0,78 aproxima una óptica de unos 65° en el lado largo. Se combinan las pendientes de X y Z. Este método es sensible al zoom, los cambios de lente y el tamaño real del vehículo.
- **Cuándo se descarta una lectura.** Se requieren al menos seis observaciones en 360 ms o más. La ventana conserva hasta 1,25 s y 48 observaciones. Se usan medianas de pendientes entre pares suficientemente separados y se rechazan cajas truncadas, saltos de más de 200 ms, asociaciones dudosas y movimiento de escala incoherente. Se omiten velocidades por debajo de 1,5 m/s o superiores a 55 m/s. En aproximación se exige un cambio de tamaño de al menos 1,65 veces. De perfil se exige un desplazamiento mayor a 0,55 veces el ancho visible, con poca variación de escala.
- **Movimiento del teléfono.** El control de fondo reinicia el seguimiento si detecta un cambio de encuadre. Es posible que no detecte movimientos pequeños, una escena con poca textura o un vehículo que se mueve junto con la cámara. No se validó filmando desde otro vehículo en movimiento.

**Compatibilidad.** Se comprobó en Chromium y WebKit de escritorio con vista móvil. En el WebKit probado los procesos en segundo plano ofrecían OffscreenCanvas pero carecían de WebGL 2. Se implementó una ruta alternativa en la página con el cargador clásico de MediaPipe y su binario WebAssembly correspondiente. En WebKit 26.6 se verificó detección, lectura, repetición y cambio a Tramo con un clip de Kia convertido a WebM. La reproducción del MP4 original en el entorno Linux de WebKit fue irregular. En Chromium se probó MP4 y cámara simulada. Quedan pendientes permisos, rendimiento, óptica y temperatura de un iPhone físico.

### Prueba de Auto sin distancia conocida

Para el desarrollo se exploraron los videos de muestra de VS13 y varias pasadas de Kia Sportage. Para la evaluación se reservaron **12 grabaciones diferentes** de Mazda3, Peugeot 208 y Volkswagen Passat, con los mismos tres modelos presentes en la exploración. Se eligieron las velocidades nominales más cercanas a 40, 60, 80 y 100 km/h disponibles por modelo, excluyendo las muestras de desarrollo. Todas las grabaciones proceden de [VS13](https://slobodan.ucg.ac.me/science/vs13/). Son aproximaciones diurnas al mismo entorno de carretera. Las velocidades nominales sirven para elegir y evaluar las grabaciones. El cálculo de Auto recibe solo las detecciones, el tamaño de imagen y el tiempo. La pasada de calibración de Tramo no se usa en Auto.

Se realizaron tres pruebas con las mismas 12 pasadas. Cada celda corresponde a la última estimación del vehículo en el clip, en km/h. El guion significa que la app no consiguió una lectura. El error absoluto medio se calcula sobre las lecturas obtenidas y la cobertura se informa por separado.

| Vehículo | Referencia | Muestreo fijo | Cámara simulada en desarrollo | Cámara simulada con la app compilada |
| --- | ---: | ---: | ---: | ---: |
| Mazda3 | 40 | 37,73 | 37 | 37 |
| Mazda3 | 60 | 63,39 | 61 | 60 |
| Mazda3 | 79 | 82,11 | 77 | 76 |
| Mazda3 | 99 | — | 96 | — |
| Peugeot 208 | 40 | 36,87 | 36 | 36 |
| Peugeot 208 | 60 | 60,10 | 58 | 58 |
| Peugeot 208 | 82 | 82,30 | 81 | 81 |
| Peugeot 208 | 96 | — | 96 | 99 |
| VW Passat | 40 | 35,56 | 34 | 34 |
| VW Passat | 60 | 55,77 | 54 | 54 |
| VW Passat | 80 | 73,65 | 70 | 69 |
| VW Passat | 100 | 99,41 | 93 | 93 |
| **Cobertura** | | **10/12** | **12/12** | **11/12** |
| **Error absoluto medio** | | **2,79** | **3,75** | **4,18** |
| **Error máximo** | | **6,35** | **10** | **11** |

En el ensayo con muestreo fijo se analizaron los 150 cuadros pares de cada clip a intervalos de unos 66,7 ms. Se usaron las detecciones del modelo y el seguimiento, sin control de fondo ni interfaz. En los ensayos de cámara se usó Chromium con una ventana móvil de 390 × 844, los videos horizontales convertidos a YUV4MPEG2 a su cadencia original, el control de fondo y el último valor entero de la interfaz durante el seguimiento. Cada archivo se introdujo como una fuente de cámara simulada mediante `--use-file-for-fake-video-capture`. Se comprobó que la cámara se cerraba al salir.

La tasa de inferencia, los cuadros omitidos, la elección del último cuadro y el redondeo de pantalla pueden cambiar el resultado. En una prueba de arranque anterior con el servidor local de vista previa, la carga de los archivos grandes tardó más que los propios clips y no se observaron lecturas durante sus primeros diez segundos. Para la columna compilada se sirvieron los recursos estáticos por HTTP local y se comprobó la disponibilidad del detector antes del paso del auto. La interfaz indica cuándo está cargando. Si un vehículo pasa antes de que el detector esté listo, se pierde.

La muestra es pequeña. En especial, el Passat a 80 km/h figuró como 69 km/h en la última prueba. No hay evidencia para afirmar el mismo rendimiento con otros lentes, una calle distinta, una fila de autos, de noche o con lluvia. Estas pruebas cuantifican autos que se acercan. El perfil y el alejamiento se cubren con proyecciones sintéticas, sin una referencia independiente de su velocidad en carretera.

### Cómo repetir el ensayo de Auto con muestreo fijo

Usa los archivos Mazda3, Peugeot208 y VWPassat de la sección de video y anotaciones de VS13. Ajusta la ruta a la carpeta que contiene los tres directorios extraídos.

```bash
source_dir=/ruta/a/vs13
mkdir -p artifacts/auto
for name in Mazda3_40 Mazda3_60 Mazda3_79 Mazda3_99 Peugeot208_40 Peugeot208_60 Peugeot208_82 Peugeot208_96 VWPassat_40 VWPassat_60 VWPassat_80 VWPassat_100
do
  ffmpeg -i "$source_dir/${name%_*}/$name.MP4" -an -map_metadata -1 \
    -vf scale=640:360 -r 30000/1001 -g 5 -preset ultrafast -crf 14 \
    "artifacts/auto/$name.mp4"
done
```

Con el servidor de desarrollo en el puerto 8080, Playwright y Chromium con soporte H.264 y WebGL 2 en workers, ejecuta en otra terminal lo siguiente.

```bash
npm run benchmark:vs13 -- artifacts/auto --auto
```

El proceso devuelve un código distinto de cero si alguna pasada carece de una lectura única. Esto permite detectar pérdidas de cobertura aunque el error medio resulte bajo.

## Tramo

### Decisión técnica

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

El script procesa los cuadros pares del 90 al 178 a 30000/1001 fps de origen. Las líneas verticales están en el 24 % y 51 % del ancho y abarcan del 30 % al 93 % de la altura. Ejecuta el mismo trabajador que la aplicación en Chromium y crea una instancia nueva por video. El valor inicial de 10 m solo permite extraer el tiempo de la pasada de calibración. El script calcula la escala con ese tiempo y los 89 km/h antes de evaluar los demás videos. Se utilizó FFmpeg 7.1.6, Node 24 y Chromium 158 bajo Playwright 1.63.

## Prueba de campo pendiente

Fija el equipo fuera de la vía y utiliza dos referencias en el mismo carril cuya separación esté medida de forma independiente. Contrasta las pasadas con un instrumento de referencia sincronizado. Registra las velocidades de referencia y estimadas, el sentido, los cruces perdidos, los duplicados, el dispositivo y la iluminación. Compara tanto el error como la proporción de vehículos con lectura. Conserva escenas completas fuera de la calibración para evaluar una versión nueva.
