# OCR neuronal: integración y actualización

Estado: candidato integrado localmente, con precisión de regiones del 95,65% en
las cinco fotografías evaluadas. La publicación sigue bloqueada por avisos de
seguridad de API/worker/web ajenos a Expat. No hay imágenes publicadas ni cambios
en producción. Véase el [cierre medido](audits/OCR_NEURAL_FINAL.md) y la
[evaluación anterior](audits/OCR_NEURAL_INTEGRATION.md).

## Motor y ejecución

El backend predeterminado es RapidOCR ONNX, con detector PP-OCRv4 móvil,
clasificador de orientación y reconocedor **Latin PP-OCRv5 móvil**. Los tres
artefactos están fijados por SHA-256 en `apps/content-worker/models.json`; la
imagen verifica sus hashes durante la construcción y antes de cargarlos.
`requirements.txt` fija versiones y hashes de todas las dependencias. No se
descargan modelos durante los trabajos ni se envían imágenes a servicios externos.

El supervisor no carga ONNX. Cada proceso de trabajo carga un único conjunto de
sesiones, compartido entre sus páginas, y lo libera al terminar. Se mantienen
usuario sin privilegios, raíz de solo lectura, red interna exclusiva con la API,
límites de procesos, temporales y tiempo, y el límite de espacio de direcciones
por trabajo. Los asignadores y las bibliotecas numéricas usan un hilo y evitan
retener arenas grandes entre páginas de tamaños distintos.

PDF digitales y Office mantienen su extracción directa. Un PDF híbrido solo
reconoce las páginas que lo necesitan. Tesseract permanece como alternativa
explícita mediante `RUNLY_CONTENT_OCR_BACKEND=tesseract`; no se ejecuta junto a
ONNX en cada fotografía. Cada backend tiene una identidad de pipeline distinta.
HEIC está habilitado desde 2026-12-04 con una cadena solo de decodificación certificada; Ver [MEDIA_COMPATIBILITY.md](audits/MEDIA_COMPATIBILITY.md).

## Perfiles

| Perfil | Detección | Lecturas adicionales |
|---|---|---|
| Rápido | Lado máximo 960 px | Ninguna |
| Equilibrado | Lado máximo 1280 px | Ninguna |
| Alta precisión | Base de Equilibrado | Hasta cuatro vecindades pequeñas o ambiguas; máximo ocho pasadas adicionales de detección |

El reconocimiento muestrea los píxeles originales, rectifica cada región y
compensa su orientación. El rescate amplía únicamente vecindades de texto
detectado. Una región nueva necesita corroboración geométrica y dos lecturas
compatibles; la comparación tolera espacios y puntuación, pero no sustituye
caracteres de identificadores ni modifica la transcripción elegida. No se añaden
islas nuevas formadas solo por puntuación. Las regiones primarias pueden conservar
puntuación y se admiten letras, dígitos y códigos de un solo carácter.

La fusión elige una lectura completa por lugar: no une todas las palabras de las
variantes. Un fragmento no desplaza una línea completa. Las sustituciones necesitan
cobertura suficiente y puntuación del reconocedor de al menos 0,90, además de
superar la lectura anterior. Estos umbrales no son probabilidades calibradas.

Las palabras usan alineación CTC y transformación inversa de perspectiva. Si la
alineación es incoherente o se extiende a la zona de relleno del reconocedor, se
conserva la línea completa con su región real. No se inventan cajas equidistantes.
El orden de las líneas sigue la dirección predominante de lectura, incluso en
fotografías y páginas giradas.

ZXing-C++ decodifica códigos lineales, QR y Data Matrix localmente. Devuelve tipo,
valor y polígono separados de `words`; sus barras se enmascaran antes de detectar
texto. El formateador compartido añade estos valores al índice y a la copia sin
convertirlos en palabras OCR seleccionables.

## Visor y publicación

El lienzo conserva las coordenadas originales normalizadas por EXIF. El visor
transforma imagen y SVG juntos al ampliar, desplazar o girar. La selección por
líneas utiliza identificadores de línea y se invalida cuando cambia la publicación.
El panel y la superposición comparten la búsqueda de identificadores separados
por espacios. Las palabras táctiles excluyen los gestos generales del visor.

El OCR neuronal no publica una confianza global. Las puntuaciones individuales
se identifican expresamente como valores del reconocedor sin calibrar.

Identidad actual: motor `runly-neural-3`, pipeline `neural-photo-2`, protocolo de
worker 3 y hashes de modelos. Los resultados antiguos sin pipeline también son
identificables. El protocolo 3 es obligatorio tanto para OCR como para crear PDF
con texto invisible a partir de los nuevos polígonos.

Los checkpoints se guardan en `runly_content.candidate_page`, sin búsqueda ni
acceso público. Una transacción sustituye páginas, texto, códigos, metadatos e
índice y retira el PDF buscable obsoleto. El resultado anterior continúa visible
y consultable durante el trabajo; un fallo o una sustitución parcial lo conserva.
La respuesta del visor lee una sola instantánea de publicación, texto y geometría.
Los intentos se conservan y el contador de reintentos se reinicia por generación.
Los originales y su revisión no cambian. Después de una sustitución correcta se
retira el resultado OCR sustituido: esto no constituye un archivo de todas las
transcripciones históricas ni un rollback automático.

## Procedimiento de actualización

1. Resolver los gates de calidad y seguridad documentados en la evaluación antes
   de autorizar publicación/despliegue. Verificar la arquitectura de destino: la
   imagen local se probó en **linux/amd64**; los hashes de dependencias incluyen
   arm64, pero esta sesión no certifica esa plataforma.
2. Respaldar la base conforme al procedimiento operativo de la instalación,
   pausar admisión/procesamiento y detener el worker anterior. No purgar resultados.
3. Aplicar la migración aditiva
   `20270123000000_content_neural_results` con el mecanismo normal de migraciones
   de Runly. Conserva las publicaciones terminales anteriores y aparta checkpoints
   que todavía no eran una publicación. No activa políticas ni crea un escaneo.
   La migración `20270124000000_content_neural_upgrade_queue` invalida leases y
   checkpoints pendientes del motor anterior, conserva publicaciones e intentos,
   reinicia el presupuesto de reintentos y pausa los recorridos históricos que
   estaban activos. No elimina su cursor; requieren reanudación explícita.
4. Actualizar API, frontend y worker de forma coordinada. El worker anterior no
   puede reclamar trabajos del protocolo nuevo. Seleccionar explícitamente la
   imagen verificada mediante `RUNLY_CONTENT_WORKER_IMAGE`; esta sesión no ha
   actualizado ningún tag publicado. El manifiesto fuente del Installer queda en
   `2026.12.03.1`, todavía sin distribuir.
5. Mantener `RUNLY_CONTENT_OCR_BACKEND=onnx`, HEIC según `RUNLY_CONTENT_HEIC` (encendido por defecto), 1 CPU, 1 GiB,
   concurrencia 1, **768 MiB por trabajo** y presupuesto medio de CPU 80% en las
   políticas de instancia y empresa. Las políticas existentes no se amplían
   silenciosamente; revisar sus límites efectivos. Equilibrado es la recomendación
   para uso general e histórico. El gobernador de CPU sigue activo; los tiempos
   de inferencia del informe no incluyen su espera entre trabajos.
6. Probar primero archivos elegidos manualmente: resultado, palabras, copia,
   búsqueda y códigos. Comprobar que un reprocesamiento fallido conserva lo previo.
7. Cuando se autorice el histórico, activar su permiso en ambos ámbitos y crear
   un escaneo explícito desde Administración OCR. Elegir «Motor o pipeline anterior»,
   «Fallidos» o «Sin texto». Limitar por carpeta, tipo, fechas y, opcionalmente,
   **versión de motor/pipeline de origen**, con los valores realmente almacenados.
   «Anterior» compara también los hashes contra el worker que reclama los trabajos.
   Se conservan pausa, reanudación y límites de cola. No ejecutar una purga global.

«Baja calidad» no está disponible como filtro automático mientras no exista una
métrica calibrada. Una puntuación elevada o encontrar un serial no valida una
fotografía que contiene palabras inexistentes.

## Repetir las comprobaciones

En la imagen candidata, con red desactivada y los límites de producción, montar
`apps/content-worker` en `/evaluation` de solo lectura. Mantener `/app` como
directorio de trabajo y `PYTHONPATH=/opt/python:/app:/evaluation`: se cargará el
motor empaquetado y los módulos de evaluación montados por separado.

```sh
python -m unittest test_neural test_evaluate
python -m evaluate /corpus /evidence/result --memory-mib 768
python -m diagnose_photos /private/manifest.json /evidence/photos --backend runly --quality accurate
```

El manifiesto de diagnóstico admite verdad transcrita, identificadores y regiones
anotadas de la misma granularidad que el detector. Nunca convierte la falta de
anotaciones en un aprobado. Las imágenes, transcripciones reales y capturas se
guardan en evidencia privada, fuera de Git. La aceptación requiere revisar
negativos, falsos positivos espaciales y texto omitido además de CER/WER.
