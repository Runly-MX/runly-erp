# Calidad OCR en fotografías: defecto abierto

> Continuación: el candidato neuronal ya está integrado en worker, API, visor,
> búsqueda y reprocesamiento versionado. Véanse [la evaluación de la integración](OCR_NEURAL_INTEGRATION.md)
> y [el procedimiento de actualización](../CONTENT_INTELLIGENCE_NEURAL.md).
> Este documento conserva la investigación previa; sus pendientes de implementación
> describen el estado de aquel diagnóstico. La aceptación global de calidad sigue abierta.

Fecha: 2026-12-03. Diagnóstico y prototipos locales; **sin certificación ni despliegue**.
Encontrar un identificador no acredita la calidad del resto del resultado.

## Causas verificadas

- `read_labels` une las lecturas global, PSM 6 y PSM 3. Una palabra sin solapamiento
  se incorpora sin verificar que su región contenga texto. El arbitraje por confianza
  resuelve colisiones, pero no rechaza ruido en lugares nuevos.
- `recognition_score` suma contribuciones positivas por carácter. Una lectura con
  muchas invenciones puede superar otra más limpia. Las pasadas globales se eligen;
  no se unen todas. La unión problemática ocurre dentro de las etiquetas heurísticas.
- El reconocimiento de bloque PSM 6 sobre binarización puede leer texturas como
  texto. En una foto real produjo 195 palabras; en otra, 193.
- La unión devolvía la puntuación global previa aunque cambiaban sus palabras.
  El parche recalcula la media ponderada sobre las palabras finales.
- La puntuación de Tesseract no está calibrada contra falsos positivos de fotografías.
  El panel ahora la identifica como puntuación del reconocedor sin calibrar.
  Esto corrige información del visor; **no corrige las detecciones falsas**.
  Los resultados ya almacenados conservan su puntuación anterior hasta reprocesarse;
  el cambio de etiqueta también aclara que esas puntuaciones antiguas no están calibradas.
- La evaluación histórica priorizaba CER, identificadores y búsquedas. No medía la
  precisión espacial ni exigía negativos vacíos. No sirve para aprobar estas metas.

Comparación de pasadas de la foto 1 en alta precisión:

| Pasada | Canvas procesado | Palabras |
|---|---|---:|
| Global, PSM 3 | 2596 × 1968 | 9 |
| Global, PSM 11 | 2596 × 1968 | 59 |
| Global binarizada, PSM 6 | 2596 × 1968 | 195 |
| Recorte 1, PSM 6 / PSM 3 | 2427 × 481 | 20 / 0 |
| Recorte 2, PSM 6 / PSM 3 | 1600 × 801 | 10 / 7 |
| Resultado fusionado | original orientado | 84 |

La lectura global elegida fue PSM 11. El crecimiento posterior de 59 a 84 cajas
procede de los recortes y su fusión, no de sumar las 195 palabras de PSM 6 global.
Una ablación que omite solo PSM 6 global deja las cuatro primeras fotos en
84/172/258/229 cajas y reduce la quinta de 187 a 17. Por tanto, eliminar esa
pasada por sí sola no resuelve la acumulación ni la detección del fondo.

## Línea base real

Cinco fotografías disponibles de una evaluación anterior, distintas del original
de producción solicitado. Archivos y resultados completos permanecen privados.
Fuente: worker actual montado sobre la imagen nativa existente, 1 CPU y 1 GiB.

| Foto | Cajas rápido | Cajas equilibrado | Cajas alta precisión |
|---|---:|---:|---:|
| 1 | 12 | 89 | 84 |
| 2 | 69 | 178 | 172 |
| 3 | 72 | 257 | 258 |
| 4 | 193 | 228 | 229 |
| 5 | 7 | 18 | 187 |

Estos son recuentos, **no tasas de falsos positivos**. Las superposiciones muestran
cajas sobre cartón, cinta y trazos gráficos; faltan anotaciones completas para
convertir esa observación en una precisión de detección reproducible.

## Comparación neuronal medida

Se ejecutaron RapidOCR ONNX 1.4.4 (ONNX Runtime 1.32.0) y PaddleOCR 2.10.0
(PaddlePaddle 3.0.0, detector inglés PP-OCRv3 y reconocedor inglés PP-OCRv4),
sin clasificador de orientación, con un hilo y límites de contenedor de 1 CPU/1 GiB.
Son comparadores concretos, no una comparación de todas las versiones o modelos
disponibles de esas familias. El híbrido usa el mismo detector de cada familia,
recortes ampliados hasta 4x para alcanzar 48 píxeles de altura y Tesseract 5.3.0
PSM 7 con español e inglés. No usa el modelo `best` de la línea base nativa;
esa diferencia impide atribuir todos los errores exclusivamente a la arquitectura.

| Comparador | Escala | Serial literal / 5 | Serial sin espacios / 5 | RSS máximo padre MiB |
|---|---:|---:|---:|---:|
| RapidOCR | 960 | 3 | 3 | 611,4 |
| RapidOCR | 1600 | 3 | 5 | 684,5 |
| Detector RapidOCR + Tesseract | 1600 | 4 | 4 | 687,1 |
| PaddleOCR | 960 | 3 | 4 | 990,2 |
| PaddleOCR | 1600 | 2 | 4 | 994,5 |
| Detector PaddleOCR + Tesseract | 1600 | 4 | 4 | 981,3 |

Se informa por separado la coincidencia literal y la coincidencia tras eliminar
espacios; no se corrigen caracteres ni se usan reglas de marca. Cinco fotos no
constituyen una estimación representativa del objetivo de recuperación del 95%.
Los RSS son máximos del proceso padre y no picos conjuntos del árbol de procesos.
El cgroup no registró OOM ni procesos muertos por OOM; sí presión contra el límite.
PaddleOCR quedó demasiado cerca del GiB para afirmar viabilidad de producción.
El laboratorio no ejecuta `run_job` ni su límite de espacio de direcciones:
también hay que verificar el efecto de `RLIMIT_AS` sobre ONNX/Paddle antes de integrar.

Prueba negativa: recorte de cartón real, inspeccionado visualmente sin texto,
derivado de la foto 1 y guardado con coordenadas de procedencia:

| Pipeline | Cajas en el negativo |
|---|---:|
| Actual, rápido | 0 |
| Actual, equilibrado | 0 |
| Actual, alta precisión | **125** |
| RapidOCR, ambas escalas | 0 |
| PaddleOCR, ambas escalas | 0 |
| Ambos híbridos, escala 1600 | 0 |

Esto mide una reducción del 100% en **ese único negativo**, no en el corpus de
aceptación. El motor actual no supera el requisito de negativos vacíos.
La comparación visual positiva también mejora, pero RapidOCR a escala 1600
todavía reconoce un gráfico como carácter con puntuación 0,887: elevar confianza
o recuperar el serial no basta para certificarlo.

## Diagnóstico reproducible

`apps/content-worker/diagnose_photos.py` admite manifiestos privados, conserva
salidas individuales de cada pasada Tesseract (PSM, canvas local, texto, palabras,
puntuación de selección y tiempo), y dibuja cajas por pasada y resultado final.
Las coordenadas finales se refieren al original orientado por EXIF; las de cada
pasada se refieren a su propio canvas y no deben compararse directamente.

Comparadores opcionales: `rapidocr`, `hybrid-rapidocr`, `paddle`, `hybrid-paddle`.
El híbrido usa el mismo detector y reconoce sus recortes con Tesseract PSM 7;
no reconoce otra vez el fondo completo. Escalas de entrada: lado mayor 960 y 1600.
No se unen escalas automáticamente: se miden separadas para evitar otra acumulación
de falsos positivos. La escala menor puede perder etiquetas legibles pequeñas.

Las dependencias neuronales son exclusivamente del laboratorio, no se añaden al
worker de producción. La imagen actual usa Alpine; las ruedas ONNX/Paddle ensayadas
son glibc. Una eventual adopción exige resolver empaquetado, seguridad, modelos
inmutables, hashes, licencias, protocolo y presupuesto conjunto del worker.

```sh
python diagnose_photos.py private-manifest.json private-output --quality accurate
python diagnose_photos.py private-manifest.json private-output-neural --backend rapidocr --detector-limit 1600
python diagnose_photos.py private-manifest.json private-output-hybrid --backend hybrid-rapidocr --detector-limit 1600
```

El manifiesto debe incluir transcripción completa, identificadores y cajas reales.
El diagnóstico se ejecuta en Linux, con las dependencias del comparador instaladas
de antemano; no instala paquetes ni crea servicios. Tesseract se puede ejecutar en
la imagen nativa existente, montando el directorio de código en modo de solo lectura.
Para negativos: `truth: ""`, `regions: []`, `annotationsComplete: true`.
La granularidad debe ser `word` para Tesseract o `line` para los detectores
neuronales. **No comparar directamente recuentos de palabras con líneas.**

`quality_metrics.py` mide correspondencia espacial uno a uno con IoU ≥ 0,5,
regiones falsas, omisiones, precisión/recall y negativos vacíos. Cuenta duplicados
como falsos positivos. También cuenta tokens adicionales y faltantes sin eliminar
códigos cortos ni símbolos. Los tokens adicionales incluyen errores de transcripción;
no equivalen por sí solos a alucinaciones espaciales. CER/WER e identificadores se
informan aparte. Sin anotaciones completas no se emite un PASS ni una tasa estimada.

En los comparadores neuronales `boxes`/`final.jpg` incluyen todas las detecciones,
incluso las rechazadas por reconocimiento; `acceptedBoxes`/`recognized.jpg` muestran
las líneas reconocidas aceptadas. Sus cajas de línea no implementan todavía
selección de palabras. Los umbrales de los reconocedores no son comparables entre sí.

## Reprocesado: requisito previo a actualizar el motor

La implementación actual de `enqueue(..., reprocess: true)` elimina el trabajo
terminado, y por cascada sus páginas, antes de crear otro. Los archivos originales
no se eliminan, pero **no hay conservación del resultado OCR anterior**.
El filtro `oldEngine` compara versión del motor; `pipeline_key` combina versión,
política y modelos para invalidar checkpoints, pero no es un historial recuperable.
No se debe ejecutar una reindexación masiva usando ese mecanismo como actualización
reversible.

La actualización pendiente debe:

1. Identificar motor, versión del pipeline, hashes de modelos y política en cada
   resultado y ejecución, incluyendo los resultados antiguos sin estos campos.
2. Conservar resultado activo y originales mientras se construye un candidato
   separado, con revisión de archivo y permisos de empresa actuales.
3. Promover texto, palabras, coordenadas e índice del candidato en una transacción
   solo tras éxito. Un fallo debe conservar el resultado anterior consultable.
4. Mantener historial recuperable con acceso y retención acotados; evitar duplicar
   índices activos o hacer búsquedas simultáneas sobre versiones diferentes.
5. Descubrir versiones obsoletas por lotes, con vista previa, pausa, reanudación,
   límite de recursos y rollback. No purgar todos los resultados existentes.
6. Invalidar PDF buscable y demás derivados de la versión sustituida de forma
   coordinada, conservando la posibilidad de restaurar el anterior.

Este protocolo está especificado; **la migración y su integración siguen pendientes**.
No se cambió la versión del motor ni se disparó reprocesado durante el diagnóstico.

## Gates de aceptación pendientes

- Original de producción indicado: está en una instancia sin acceso directo desde
  esta sesión, según confirmó el propietario. Las muestras locales de las mismas
  cajas reproducen el defecto y permiten avanzar; solo la reproducción exacta de
  ese archivo queda para la instancia. No es un bloqueo para investigar o corregir.
- Corpus representativo con anotaciones independientes y transcripciones completas.
- Negativos reales de cartón, madera, metal, rugosidad, cables y fondos industriales.
  Un recorte real de cartón verificado vacío es solo una prueba inicial.
- Reducción de falsos positivos ≥95%, seriales completos ≥95%, precisión espacial
  ≥95%, negativos vacíos y ninguna caja seleccionable sobre fondo sin texto.
- Alta precisión debe mejorar precisión y recuperación, no cantidad de caracteres.
- Selección de palabras, zoom, desplazamiento, rotación, EXIF y entrada táctil,
  contrastados visualmente con anotaciones. El diagnóstico offline no prueba el visor.
- Coherencia entre texto visible, copiado e indexado después de actualizar el motor.
- Medición de pico del árbol de procesos/cgroup, latencia y rendimiento sostenido con
  1 CPU y 1 GiB. RSS del proceso padre o máximo de un hijo no es el pico conjunto.
- Comparación visual y objetiva antes/después del motor candidato sobre fotos reales.
  Una mejora de un prototipo no acredita el comportamiento del producto desplegado.

No se aplican reglas específicas de una marca ni correcciones de sus identificadores.
No se descartan palabras por longitud. El defecto permanece abierto hasta cerrar
estos gates y preparar el reprocesado conservando resultados anteriores.
