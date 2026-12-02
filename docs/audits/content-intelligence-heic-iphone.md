# Fotografías HEIC de iPhone: subida, almacenamiento y OCR

Fecha de revisión: 2026-12-01. Alcance: código actual de `main`, consultas agregadas
de solo lectura sobre la base configurada y pruebas unitarias existentes. No se
probó un iPhone físico ni se certificó una versión de iOS. No se ejecutaron
transformaciones de HEIC, servicios nuevos ni decodificadores HEIC.

## Diagnóstico

**Runly no convierte automáticamente todas las fotografías HEIC al subirlas.**
El servicio general guarda exactamente el `arrayBuffer` recibido y conserva el
MIME y el nombre. Una foto tomada originalmente en HEIC puede llegar ya en JPEG
por una decisión del selector de iOS; eso sucede antes del backend y no implica
que Runly conserve dos representaciones.

| Entrada | Comportamiento del código actual | Consecuencia para Content Intelligence |
|---|---|---|
| Cámara del iPhone mediante selector | `ImageSourceSheet` y `ChatAttachMenu` usan `input type=file`, `accept=image/*`, `capture=environment`; entregan el `File` sin recodificar. Archivos usa el selector general de `FileUploader` | Si iOS entrega JPEG, OCR puede leerlo; si entrega HEIC, la capacidad HEIC apagada lo rechaza. `capture` no garantiza un formato ni una resolución |
| Galería de Fotos | El selector devuelve un `File`; `FileUploader`, `AIUploadDropzone` y los controladores de adjuntos no convierten sus bytes | iOS puede entregar JPEG compatible o HEIC según selector, sistema y formatos aceptados; no hay garantía universal de conversión |
| HEIC original desde la app Archivos de iOS | Con MIME `image/heic` o `image/heif`, el servicio general acepta hasta 10 MiB y conserva el original. Con MIME vacío u `application/octet-stream`, lo rechaza: HEIC no está en el fallback por extensión | HEIC aceptado sigue sin OCR con el decodificador apagado; un archivo rechazado no se almacena. Renombrarlo `.jpg` no lo convierte |
| Cámara web de escritorio | `CameraCaptureDialog` captura el vídeo en canvas y crea JPEG a calidad 0.9, con las dimensiones del vídeo | Es una captura JPEG explícita; no es la ruta habitual de cámara táctil del iPhone ni garantiza resolución de fotografía |

El comportamiento de iOS se distingue de lo comprobado en Runly: el
[reporte de WebKit para iOS 15](https://bugs.webkit.org/show_bug.cgi?id=239001)
documenta JPEG desde Fotos y originales desde «Choose files». Es evidencia de
esa versión, no una certificación del iPhone actual. Apple permite configurar
[Cámara → Formatos → El más compatible](https://support.apple.com/en-us/116944)
para que las **nuevas** fotos sean JPEG. No convierte fotos históricas.

## Dónde hay conversión y qué se conserva

- **Subida general:** `apps/api/src/services/files-service.js`, `storeAsset`.
  `useFilesUpload.js` y `useAttachmentsController.js` envían el mismo `File` por
  `FormData`. Storage recibe los bytes originales, sin conversión al escribir.
- **Lectura visual:** `apps/api/src/lib/image-variants.js` pide transformaciones
  a Storage/imgproxy mediante URL firmada. `content` limita el ancho a 1600 px,
  calidad 80; `preview`, a 640 px, calidad 75; las teselas, a 256 px. No hay un
  segundo `FileAsset` JPEG persistido ni una relación de derivado de imagen.
  La respuesta puede usar un formato compatible según negociación del servicio;
  no se debe deducir el formato por la extensión del original en la URL.
- **Transformaciones desactivadas:** `SUPABASE_IMAGE_TRANSFORMS=off` firma el
  original. El visor HEIC pide `content`, pero en ese caso recibe HEIC otra vez:
  ver una miniatura en otra instalación no demuestra que aquí exista un JPEG.
- **Inventarios/recibos/MirAI:** `prepareVisionImage` en `vision-image.js` usa
  Sharp para producir JPEG temporal, orientación corregida, dentro de 2000×2000,
  hasta 3 MiB, calidad 85/70/55/40. No lo guarda como representación reutilizable
  ni lo entrega a Content Intelligence. MirAI también crea una previsualización
  de 320×240, calidad 55, que tampoco es una fuente adecuada para OCR pequeño.
  Que Sharp soporte AVIF bajo el nombre `heif` no prueba soporte HEIC/HEVC: la
  instalación local solo anuncia `.avif`. El soporte HEVC requiere otra cadena
  nativa; véase la [documentación de Sharp](https://sharp.pixelplumbing.com/api-output/#heif).
- **Edición manual:** el editor/cropper puede exportar JPEG/PNG por canvas. Es
  una acción explícita, con límites propios (lado de trabajo 1800 px), no una
  conversión automática ni una representación garantizada del original.

Archivos y los adjuntos ordinarios de Inventarios y otros módulos comparten
`/files/upload` → `createFilesService` → Storage + `file_asset`. **No todos los
productores llaman a la misma función:** resguardos (`inventory-custody-files.js`)
y adjuntos de invitados (`inventory-guest-items.js`) escriben directamente en
`runly-files` y crean `FileAsset`, también sin convertir. La lectura con IA de
Inventarios es otro pipeline; su resultado no equivale a indexación OCR.

## Content Intelligence y resolución

`service.js`, `download`/`storedStream`, descarga el objeto original con URL
firmada **sin** transformaciones. No consulta variantes ni previews de MirAI.
Los derivados existentes de Content Intelligence son PDF buscables, exclusivos
de originales PDF; no son representaciones JPEG de fotos HEIC.

`worker.py` reconoce HEIF por cabecera `ftyp`, antes de los lectores raster,
incluso si se declara JPEG. `decode_heif` devuelve `UNSUPPORTED` antes de importar
`pillow_heif` si `RUNLY_CONTENT_HEIC` no vale `on` (por defecto `off`). Que las
políticas/cola admitan `image/heic` e `image/heif` no significa que un worker
pueda procesarlos. El fallback por cabecera tampoco evita los filtros de MIME
anteriores a la descarga. Las variantes MIME `*-sequence` no están en la lista
de procesamiento de Content Intelligence.

**No existe una representación compatible persistida, vinculada y certificada
que se pueda reutilizar de forma general para los HEIC históricos.** Pedir ahora
`content` dispararía la cadena imgproxy pendiente de evaluación. Su ancho de
1600 px tampoco acredita lectura de series pequeñas: reducir 4032 a 1600 px
conserva aproximadamente el 40 % de la resolución lineal; un carácter de 20 px
queda en unos 8 px. Ampliarlo después no recupera el detalle.

El OCR raster existente trabaja con el original y su orientación, sujeto a
`maxPixels` (16 millones por defecto, configurable hasta 40 millones). No se debe
rebajar ese original a una miniatura para conseguir compatibilidad. Las fotos
de alta resolución que superen el límite requieren una política compatible con
el presupuesto de recursos, no eliminar el límite. La aceptación de una futura
conversión debe comprobar series exactas y texto pequeño con fotos reales, a
resolución original dentro de esos límites, sin recortes automáticos; también
debe verificar orientación y alineación de las coordenadas del texto.

## Histórico y límites del conteo

Se consultaron `file_asset` (incluidos deshabilitados), `file_asset_version` y
`storage.objects`, dentro de transacciones `READ ONLY`, con timeout, sin leer
imágenes. Se buscaron MIME HEIC/HEIF, sus variantes `-sequence`, y extensiones
`.heic`/`.heif` tanto en nombre original como en clave del objeto. Los conteos de
la instancia se entregan por el canal privado de la tarea y no se versionan.

El catálogo de Storage incluye objetos sin `FileAsset`; no se suman los tres
conteos porque se solapan. Un conteo cero por metadatos no descarta HEIC con
nombre/MIME falsos. No se descargó todo Storage para identificar cabeceras ni se
extrapoló a otras instalaciones. La base consultada no tiene las tablas
`runly_content.job`/`derivative`: no permite medir estados OCR ni certificar un
despliegue de Content Intelligence. La exclusión potencial es cada HEIC genuino
sin fuente compatible evaluada, mientras el decodificador siga apagado.

## Decisión y entrega

1. **Solución inmediata con lo existente:** recibir JPEG del iPhone (nuevas
   fotos en «El más compatible», o exportación compatible conservando resolución)
   y procesar ese único objeto con el OCR existente, cuando Content Intelligence
   esté instalado y habilitado en instancia y empresa con OCR de imágenes.
   No generar copias auxiliares ni cambiar originales ya almacenados. Una
   captura/galería que ya entregue JPEG no necesita ninguna conversión de Runly.
2. **HEIC originales:** mantenerlos intactos y descargables con sus permisos;
   no afirmar que se pueden buscar por su texto hasta resolver la capacidad.
   El requisito de actualizar/evaluar bibliotecas nativas o imgproxy queda en
   [la auditoría de plataforma](../PLATFORM_FINDINGS_FROM_CONTENT_INTELLIGENCE.md).
   Preferir conversión efímera dentro del procesamiento evaluado, que solo guarde
   texto y coordenadas, si finalmente se aprueba; no crear JPEG persistidos por
   defecto. No implementar esa ampliación en esta revisión.
3. **Sin cambio de ejecución:** no se encontró una corrección pequeña que haga
   OCR de HEIC con la infraestructura certificada disponible. No ampliar el
   fallback de MIME ni cambiar `accept` como supuesta solución: aceptar otro
   archivo no incorpora un decodificador y el selector necesita prueba física.

Validación ejecutada: 24 pruebas aprobadas, sin omisiones, de `image-variants`,
`vision-image`, política de Content Intelligence y URL interna de Storage.
Cubren firma sin transformación al apagarla, límites de preparación JPEG y
políticas; **no** acreditan OCR HEIC, exactitud de series ni comportamiento en
iPhone. Se conservan las conclusiones de seguridad existentes sin reabrir sus
decodificadores ni recertificar versiones nativas.

No se instalaron dependencias, iniciaron servicios, construyeron imágenes,
crearon volúmenes ni laboratorios. Solo se añade esta evidencia y el requisito
de plataforma. No quedan corpus ni copias de fotos de esta revisión.
