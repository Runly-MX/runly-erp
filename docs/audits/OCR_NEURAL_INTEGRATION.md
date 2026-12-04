# Integración neuronal OCR: resultados y límites

Fecha: 2026-12-03. Motor `runly-neural-3`, pipeline `neural-photo-1`.

**El OCR neuronal está integrado y funciona localmente. No se aprueba todavía la
aceptación completa ni una publicación en producción.** La reducción de ruido es
grande, pero la precisión estricta de regiones no alcanza el 95% y quedan avisos
de seguridad de Expat. No hubo push, publicación de imágenes, despliegue ni
reindexación de una instancia real.

La arquitectura, configuración y actualización se documentan en
[el procedimiento operativo](../CONTENT_INTELLIGENCE_NEURAL.md). Los agregados
reproducibles están en [el resumen de métricas](content-intelligence-neural/metrics.json).

## Evidencia utilizada

Se reutilizaron las cinco fotografías industriales de la investigación anterior,
incluidas las dos muestras DESKO; no se dispuso del original de producción
`IMG_1116.jpeg`. El usuario confirmó que las muestras disponibles representan el
mismo tipo de caso. No se exigió acceso a producción para continuar la integración.

Se anotaron manualmente **192 regiones de texto** sobre las imágenes originales
orientadas y se transcribieron **20 regiones legibles** para comparar CER/WER de
los motores existentes. Las anotaciones, transcripciones, fotos y capturas reales
son privadas y no se incorporan a Git. Se conserva por separado el corpus
sintético existente de **160 archivos**, con su verdad conocida y sus resultados
por archivo y perfil.

Los negativos incluyen seis recortes reales comprobados sin texto: cartón,
plástico/fondo industrial y superficies oscuras. Proceden de esas mismas cinco
fotos, por lo que no son seis fotografías independientes. Además pasan seis
texturas procedurales de cartón, madera, metal, rugosidad, cables y fondo industrial
en los tres modos, y ocho negativos del corpus sintético. **Falta un corpus
independiente de fotografías negativas reales de madera, metal y cables.**

## Falsos positivos y geometría en fotografías reales

La métrica de fondo cuenta una palabra como no sustentada cuando menos del 50%
del área de su caja queda dentro de alguna región de texto anotada. Es una medida
espacial independiente del CER y del acierto de un serial; no equivale a medir
todas las sustituciones de caracteres. Se aplica igual a las palabras publicadas
por Tesseract y por el nuevo pipeline.

| Foto | Palabras anteriores | Palabras neuronales Alta | Cajas sin soporte anteriores | Cajas sin soporte neuronales |
|---|---:|---:|---:|---:|
| 1 | 84 | 13 | 45 | 1 |
| 2 | 172 | 87 | 90 | 2 |
| 3 | 258 | 174 | 114 | 1 |
| 4 | 229 | 143 | 77 | 1 |
| 5 | 187 | 9 | 173 | 0 |
| **Total** | **930** | **426** | **499** | **5** |

Reducción observada: **99,0%**, de 99,8 a 1,0 cajas sin soporte por foto. Esta
cifra corresponde a estas muestras y a esta definición; no acredita una tasa
general del 99% en producción. Dos de las cinco cajas restantes son discrepancias
de localización frente a las anotaciones; persisten también tres regiones falsas
sobre trazos gráficos. No se ocultaron sus rectángulos para aprobar la evaluación.

La precisión de regiones se calcula aparte mediante emparejamiento uno a uno con
**IoU ≥0,5**, penalizando duplicados y divisiones que no corresponden a una región
anotada. Alta precisión publica 164 regiones: **154 coincidentes, 10 no
coincidentes y 38 regiones anotadas omitidas**. Precisión: **93,90%**; recuperación:
**80,21%**. Parte del desacuerdo procede de dividir una línea en varias regiones,
pero no se cambió la métrica para convertirlo en aprobado. Las anotaciones son
una primera revisión manual, no un dataset certificado por anotadores externos.

En el recorte de cartón del defecto original se pasa de **125 cajas falsas a 0**.
Los seis negativos reales quedan con texto, palabras y códigos vacíos en todos
los perfiles. Eso no elimina los falsos positivos sobre gráficos en fotos positivas.

Se conservaron tres comparaciones visuales privadas finales: las cinco fotos
antes/después en una lámina, el detalle de una etiqueta DESKO y el negativo de
cartón. Muestran las cajas reales de cada resultado sobre los mismos píxeles.
También se revisaron capturas del visor en escritorio, móvil, EXIF, QR y PDF.

## Selección del motor

Se completaron las métricas espaciales y de transcripción usando las salidas ya
conservadas de RapidOCR, PaddleOCR y los híbridos, sin repetir su instalación ni
la investigación. La siguiente tabla compara **regiones aceptadas/publicadas**,
no mezcla todas las cajas crudas de un detector con las filtradas de otro.

CER/WER se calculan exclusivamente sobre las 20 regiones transcritas: se incluyen
omisiones y lecturas adicionales en ellas y solo se normaliza espacio en blanco.
No son el CER/WER íntegro de las cinco fotografías, cuyo texto diminuto no está
completamente transcrito. El WER puede superar 100% por inserciones.

| Comparador | CER acotado | WER acotado | Precisión de regiones | Serial literal / sin espacios, de 5 | RSS padre MiB |
|---|---:|---:|---:|---:|---:|
| Tesseract anterior, Alta | 68,60% | 135,85% | No comparable: cajas de palabra | 4 / 4 | No registrado en esta ejecución |
| RapidOCR anterior, 960 | 39,02% | 83,02% | 78,83% | 3 / 3 | 611,4 |
| RapidOCR anterior, 1600 | 14,63% | 83,02% | 90,00% | 3 / 5 | 684,5 |
| Detector RapidOCR + Tesseract, 1600 | 21,65% | 58,49% | 82,74% | 4 / 4 | 687,1 |
| PaddleOCR, 960 | 37,20% | 83,02% | 78,34% | 3 / 4 | 990,2 |
| PaddleOCR, 1600 | 17,38% | 79,25% | 85,25% | 2 / 4 | 994,5 |
| Detector PaddleOCR + Tesseract, 1600 | 15,24% | 49,06% | 74,88% | 4 / 4 | 981,3 |
| Runly ONNX Equilibrado | 10,67% | 30,19% | 93,87% | 5 / 5 | 363,3 |
| Runly ONNX Alta precisión | **6,71%** | **28,30%** | **93,90%** | **5 / 5** | 357,6 |

Los comparadores anteriores usan modelos y runtimes concretos descritos en
[la investigación original](OCR_PHOTO_QUALITY.md), no todas las versiones de esas
familias. Su reconocedor RapidOCR por defecto no cubría bien el español; se
seleccionó el modelo Latin v5 para conservar su alfabeto. No se cargan todos los
motores a la vez. Paddle rozaba el GiB incluso sin respetar el límite por trabajo
de 768 MiB; el híbrido conservaba errores de reconocimiento y costaba más tiempo.
Las salidas previas no registraban CPU de cada comparador: no se inventó ese dato.

## Perfiles y corpus sintético

En las fotos reales, Rápido recupera 3/5 identificadores completos; Equilibrado y
Alta recuperan 5/5, tanto literalmente como al ignorar solo espacios. No se
corrigen letras, ceros ni otros caracteres para contar los aciertos.

Persisten ambigüedades de caracteres: el E2E sintético recuperó su identificador
principal, pero leyó un campo secundario `I1` como `11`. Ese acierto de búsqueda
no se considera una aprobación de toda la transcripción.

Alta recupera una región legible adicional que Equilibrado omitía y conserva las
lecturas primarias dudosas cuando no hay evidencia suficiente para sustituirlas.
En los 20 campos transcritos reduce CER de 10,67% a 6,71%, sin aumentar las cinco
cajas sin soporte. No mejora todos los archivos: en muchos devuelve exactamente
el resultado de Equilibrado. El coste medio observado de las cinco fotos es
1,05/1,49/3,75 s para Rápido/Equilibrado/Alta, respectivamente. Incluye el
diagnóstico y su representación; no es un SLA del worker en producción y mezcla
primera carga y sesiones reutilizadas. CPU activa media por foto: 1,02/1,48/3,72 s.

Se evaluaron los **160 archivos sintéticos en los tres perfiles** con un proceso
por trabajo y límite de direcciones de 768 MiB. Los cambios posteriores se
verificaron repitiendo solo los casos afectados y reconstruyendo los agregados.
Por perfil hay **152 extracciones válidas**, incluidas ocho vacías, y **ocho
rechazos HEIC previstos**, sin otros errores. La siguiente tabla excluye esos
ocho formatos desactivados del CER/WER, pero no los oculta del informe completo.

| Perfil | CER medio por archivo | WER medio por archivo | Identificadores exactos compatibles | s medio / p95 | RSS máximo MiB |
|---|---:|---:|---:|---:|---:|
| Rápido | 0,505% | 1,111% | 167/168 | 0,67 / 1,49 | 295,2 |
| Equilibrado | 0,633% | 1,355% | 168/168 | 0,80 / 1,79 | 368,1 |
| Alta precisión | 0,633% | 1,355% | 168/168 | 0,85 / 1,93 | 368,1 |

Los 168 son apariciones de identificadores de fixtures de distintos tipos, no
168 seriales reales independientes. Incluyendo los ocho HEIC rechazados, Alta y
Equilibrado obtienen 168/176 identificadores. Office y PDF digitales mantienen
extracción directa; se probaron PDF escaneados, híbridos y giros de 90/270 grados.
La evaluación detectó y corrigió un orden de líneas incorrecto en páginas giradas.

El informe por archivo conserva también tokens adicionales/omitidos, tiempo,
CPU y memoria. Los tokens adicionales incluyen sustituciones de reconocimiento:
no se presentan como una tasa pura de alucinaciones. Las búsquedas offline sobre
verdad conocida se separan de las pruebas reales de búsqueda y permisos de la API.

## Recursos y comprobaciones

La integración mantiene 1 CPU/1 GiB, concurrencia recomendada 1 y presupuesto
medio configurado de CPU 80%. El límite de 768 MiB por trabajo se mantiene;
no se relajó para hacer pasar ONNX. El ajuste de arenas evita el fallo de memoria
observado inicialmente al encadenar imágenes de tamaños diferentes.

En la última serie real Alta, el máximo RSS del proceso fue 357,6 MiB y el máximo
muestreado del cgroup fue 307,7 MiB, cada 20 ms, sin eventos de OOM ni de alcanzar
el límite. Son medidas distintas: páginas compartidas pueden cargarse a otro
cgroup. Este kernel no expone `memory.peak`; el valor muestreado no es un máximo
exacto del kernel. También se impusieron los límites duros de cgroup y del proceso.
El mayor RSS sintético fue 368,1 MiB. Esto acredita los casos probados, no todas
las imágenes que alcancen el máximo permitido de píxeles.

La inferencia diagnóstica activa usa aproximadamente 98% de una CPU; omite las
esperas del gobernador. El worker real mantiene el presupuesto medio mediante
su deuda/espera entre trabajos, comprobada en pruebas dirigidas. No se midió
todavía una carga sostenida en el servidor real de producción.

La verificación incluye:

- Suite del worker: 39 pruebas, 38 aprobadas y una omitida intencionalmente por
  excluir el decodificador HEIC; el corpus comprueba además sus ocho rechazos.
- PostgreSQL/API con worker Docker real: 12 pruebas; descarga, reconocimiento,
  checkpoint, búsqueda, permisos, revisión, reprocesado por versiones, conservación
  tras fallo/parcial, rollback de publicación e instantánea coherente al publicar
  entre lecturas. Los workers antiguos tampoco pueden producir nuevos PDF.
- Pruebas de esquema, política, superposición, caché por publicación, formateador
  compartido e Installer, incluidas expansiones reales de Compose y conservación
  de configuración y token al actualizar.
- Chromium con los componentes reales del visor y el SDK, y transporte de
  fixtures a partir de salidas reales. Zoom, pan, cuatro giros, resize, selección,
  copia individual/por línea/completa, búsqueda compacta, reemplazo de publicación,
  EXIF, QR sin palabras, negativo vacío y gestos táctiles de móvil.
- PDF de dos páginas: búsqueda de una página con geometría diferida, copia exacta,
  aislamiento de la coincidencia entre páginas, zoom y rotaciones de 90/180 grados.
  La carga diferida alimenta la misma versión de palabras que usa la copia y no
  se pierde al consultar de nuevo el estado.

Los fixtures del navegador no sustituyen el E2E de API/PostgreSQL, que se ejecutó
por separado con un worker real. La emulación táctil Chromium no certifica Safari
ni un dispositivo Android/iOS físico. React Doctor y el control de privacidad se
ejecutaron sobre los cambios; no se suprimieron reglas para ocultar hallazgos.

## Gates que siguen abiertos

| Objetivo | Medición | Estado |
|---|---|---|
| Reducir FP ≥95% | 499→5 cajas sin soporte, 99,0%, en cinco fotos | Alcanzado en la muestra; falta validación representativa |
| Seriales completos ≥95% | 5/5 reales; 168/168 identificadores de fixtures compatibles | No certifica el objetivo poblacional |
| Precisión de regiones ≥95% | 154/164 = 93,90% | **No alcanzado** |
| Negativos vacíos | 6/6 recortes reales; ocho sintéticos; seis texturas procedurales | Aprobado en estos casos; faltan negativos reales de más materiales |
| Ninguna caja espuria | Persisten tres regiones sobre gráficos en fotos positivas | **No alcanzado** |
| Alta precisión mejora calidad | Mejora CER acotado y una región real sin añadir FP de fondo | Mejora medida; no universal |
| 1 CPU/1 GiB y trabajo 768 MiB | Sin OOM en los corpus probados | Compatible en la muestra; falta carga sostenida real |
| Publicación segura | Avisos altos Expat | **Publicación no aprobada** |

El escaneo de la imagen detectó herramientas de empaquetado vulnerables que no
se necesitan en ejecución; se retiraron pip, setuptools y wheel. Permanecen tres
avisos altos del paquete Expat de Debian Trixie: [CVE-2026-117610](https://security-tracker.debian.org/tracker/CVE-2026-117610),
[CVE-2026-118370](https://security-tracker.debian.org/tracker/CVE-2026-118370) y
[CVE-2026-137992](https://security-tracker.debian.org/tracker/CVE-2026-137992).
Los dos primeros tienen corrección en versiones posteriores y el tercero tiene
[una corrección upstream fusionada](https://github.com/libexpat/libexpat/pull/1537),
pero el paquete estable observado sigue afectado. No se añadió una exclusión de
escáner para declararlos resueltos. Los límites de XML y el rechazo de DTD/entidades
son defensa adicional, no una declaración de ausencia de vulnerabilidades.

Para cerrar aceptación se necesita ampliar y revisar independientemente el
corpus real, corregir los errores de localización/segmentación y los gráficos
confundidos con texto, y validar la imagen con Expat corregido. Si se requiere un
detector mayor, debe medirse en un presupuesto separado; el comparador Paddle
observado no cabe con margen en el presupuesto actual. No se proponen más recursos
ni se cambian los límites de producción sin esa evidencia.

## Commits y cierre de recursos

Implementación en `main`: `3d97a70b5` y `34e877034`. Se preservaron los cambios
concurrentes de otras sesiones; no se crearon ramas ni PR y no hubo push.

Se iniciaron y retiraron un contenedor Python de diagnóstico, PostgreSQL 18 con
datos en tmpfs, contenedores transitorios de verificación y un servidor local del
visor. **No quedan servicios de esta sesión ni se creó ningún volumen persistente.**
La capa escribible del contenedor de diagnóstico era de 411 MB. Se reutilizó el
constructor `runly-multiplatform`, sin crear otro constructor ni hacer una purga.

Se construyeron cinco variantes locales de imagen; todas se eliminaron, incluido
el tag de verificación final. La última tenía 953 MB lógicos: Docker atribuía
705,7 MB exclusivos y 247,4 MB compartidos con otras imágenes al medirlos. En las
intermedias atribuyó 182,2/182,2/25,54/25,54 MB exclusivos. Esos valores **no se
suman como espacio físico recuperado en Windows**: las bases y la caché del
constructor mantienen referencias a capas. No se compactó ni interrumpió WSL y
no se eliminaron imágenes, contenedores o volúmenes ajenos.

Se eliminaron 28,45 MB de descargas duplicadas, trazas, imágenes intermedias y
otros temporales regenerables. Se conservan aproximadamente **8,2 MB de evidencia
privada final**: resultados completos, anotaciones, transcripciones acotadas,
comparaciones, capturas, inventario del artefacto y fixtures pequeños para repetir
la comprobación del visor. Se mantienen intactos los originales y el corpus
preexistente utilizado como entrada. La evidencia privada está excluida de Git.

Espacio Windows observado: C: **176,43→169,48 GiB**, D: **219,05→219,04 GiB**.
El cambio de C: incluye almacenamiento/caché de construcción; no se presenta la
retirada de manifiestos Docker como una devolución equivalente de bytes al host.
