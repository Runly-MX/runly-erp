# Runly Media Compatibility: HEIC seguro, normalización y recuperación

Fecha: 2026-12-04. Versión de normalización: `runly-media-1`. Alcance: Content Intelligence
(worker, API, admisión, visor y administración) e Installer. Los datos de producción no se
consultaron; las fotografías reales usadas son muestras públicas, fuera de Git.

## 1. Diagnóstico

Las fotos de iPhone terminaban en `unsupported` por tres causas encadenadas, comprobadas en el
código (no se asumió que todo `UNSUPPORTED` fuera HEIC):

| Causa | Dónde | Efecto |
|---|---|---|
| Decodificador HEIC ausente | La imagen del worker no traía `pillow_heif` (`ModuleNotFoundError`) y el Installer rechazaba `RUNLY_CONTENT_HEIC=on` | Todo HEIC/HEIF terminaba `UNSUPPORTED` |
| Detección por MIME declarado | El worker decidía por el tipo declarado; iOS «Archivos» entrega `application/octet-stream` | HEIC con tipo genérico: rechazado al subir (`files-service`) o no admitido en la cola |
| Error sin causa | `UNSUPPORTED`/`PARSER` sin detalle | No se distinguía formato apagado, códec, archivo dañado o tipo falso |

AVIF, BMP y GIF tampoco tenían ruta; un JPEG/PNG con tipo declarado incorrecto se rechazaba.

## 2. Arquitectura

```
original (Storage, intacto) -> worker: bytes -> media.sniff (firmas y marcas ISO-BMFF)
  -> decodificador acotado (Pillow / libheif) -> imagen principal, orientada una vez, RGB 8 bits
  -> reducción al presupuesto de píxeles (misma proporción) -> RapidOCR (sin cambios)
  -> páginas + palabras con coordenadas del lienzo orientado -> publicación transaccional
  -> (solo HEIC/HEIF/TIFF) copia de visualización WebP acotada -> derivado display-image
```

Infraestructura reutilizada, sin servicios nuevos: el proceso hijo por trabajo con `RLIMIT_AS`,
plazo y supervisión; la cola, los arrendamientos y la publicación candidata/actual; la tabla de
derivados (misma vida que el PDF buscable: se borra con el archivo o la revisión); el recorrido
histórico (`backfill`) con cursor, pausa y reanudación; RapidOCR y sus perfiles, sin cambios.

Módulos nuevos: `apps/content-worker/media.py` (detección, límites, normalización, causas),
`apps/api/src/services/content-intelligence/recovery.js` (selección de recuperables) y
`apps/desktop/src/modules/runly.files/lib/content-causes.js` (mensajes por causa).

## 3. Decodificador: elección y seguridad

| Componente | Versión | Origen | Configuración |
|---|---|---|---|
| libde265 | 1.1.3 | fuente oficial, `ADD --checksum` sha256 `554228bd…3905` | solo biblioteca; sin herramientas, codificador ni AVX-512 |
| libheif | 1.23.7 | fuente oficial, sha256 `f7483e81…2475` | solo decodificación HEVC con libde265 integrado; sin codificadores, sin otros códecs, sin carga de plugins, sin decodificación paralela de teselas, sin ejemplos |
| pillow-heif | 1.9.0 | sdist, sha256 `8a13d151…ea4c`, backend de construcción fijado por hash | enlazado contra la libheif anterior |
| AVIF | libavif 1.4.2 + dav1d | incluido en la rueda de Pillow 13.0.0 ya certificada | sin biblioteca nueva |

Justificación: la rueda binaria de pillow-heif incluía x265 (codificador GPL) y bibliotecas que
ningún escáner veía; F-13 quedaba abierto. Compilar desde fuente fijada elimina toda superficie
de codificación y deja una cadena inspeccionable. La compilación **falla** si la extensión no
enlaza la libheif compilada o si aparece cualquier biblioteca x265, x264, aom, dav1d, kvazaar,
openh264, svt, rav1e, ffmpeg, jpeg u openjpeg. Enlace verificado: `_pillow_heif` → libheif.so.1
→ libde265.so.0, más libc/libstdc++. `libheif_info()` en la imagen: decodificador
`libde265 HEVC decoder, version 1.1.3`; codificadores: solo `mask` (interno de libheif, sin códec).
Procedencia y licencias en `/usr/share/doc/content-heif-provenance.txt` y
`/usr/share/licenses/content/`.

Avisos revisados (consulta 2026-12-04): CVE-2026-62291 es del codificador sin comprimir de
libheif, corregido en 1.23.1 y además no compilado; los GHSA de libheif publicados están
corregidos en 1.23.7; GHSA-vv8h (CVE-2026-49346) y GHSA-x27c de libde265 afectan a ≤1.0.19.
OSV para Debian 13 no muestra avisos abiertos de libheif ni libde265 en estas versiones; libavif
1.4.2 sin avisos abiertos. **Límite:** Docker Scout no inventaría bibliotecas compiladas desde
fuente; esta revisión manual se repite en cada actualización de esas versiones.

Escaneo de la imagen (Docker Scout 1.24.0, todas las severidades, sin exclusiones): 0 críticos,
5 altos, 7 medios, 58 bajos en 21 paquetes. Los 5 altos son los avisos de identificación de
Expat ya registrados en [OCR_SECURITY_ADVISORIES.md](OCR_SECURITY_ADVISORIES.md) (corregidos en
el snapshot c878885, avisos retenidos). Perfil igual al de la versión certificada anterior
(0/5/7/59); ningún aviso nuevo procede de la cadena HEIF.

Aislamiento sin cambios: contenedor de solo lectura, `cap_drop: ALL`, red interna exclusiva con
la API, 1 CPU y 1 GiB; cada trabajo en un proceso hijo con `RLIMIT_AS` 768 MiB, tamaño de archivo
y plazo. Límites propios: lado ≤ 32768 px y píxeles ≤ min(50,4 MP, 4 × presupuesto) comprobados
en la cabecera antes de decodificar; un hilo de decodificación; miniaturas, profundidad y
auxiliares nunca se decodifican.

## 4. Formatos y comportamiento

| Formato | Detección | Comportamiento |
|---|---|---|
| JPEG, PNG, WebP, TIFF, BMP, GIF | firma | Pillow restringido al formato detectado; orientación EXIF aplicada; transparencia sobre blanco; animaciones/multipágina: primer fotograma o hasta el límite de páginas (parcial si se omiten) |
| HEIC / HEIF (HEVC) | marcas `ftyp` (`heic`, `heix`, `hevc`, `mif1`, `MiHE`…) | imagen principal solamente; rotación `irot`/`imir` aplicada por libheif una sola vez (la orientación EXIF residual se descarta); colecciones/ráfagas marcadas como parciales |
| AVIF | marcas `avif`/`avis` | Pillow + libavif, primer fotograma |
| Tipo declarado falso | los bytes deciden | un HEIC declarado `image/jpeg` u `octet-stream` se lee como HEIC; un PDF declarado imagen termina `MIME_MISMATCH` |

HDR y profundidad: imágenes de 10/12 bits se convierten a 8 bits para OCR
(`convert_hdr_to_8bit`). Es una representación para reconocimiento: **no conserva HDR ni gama
amplia**, y la copia de visualización tampoco. El original conserva todo y se descarga intacto.

Causas específicas (`error_detail.cause`), compatibles con los códigos históricos que leen los
consumidores existentes (`UNSUPPORTED`, `PARSER`, `LIMIT`, `RESOURCES`, `TIMEOUT`):
`FORMAT_DISABLED`, `DECODER_UNAVAILABLE`, `CODEC_UNSUPPORTED`, `FORMAT_UNKNOWN`, `MIME_MISMATCH`,
`CORRUPT`, `DIMENSIONS`, `MEMORY`, `TIMEOUT`, `ENCRYPTED`, `POLICY`. El panel del archivo muestra
el motivo en español y qué puede cambiar un reproceso.

Subida: `files-service` acepta `.heic`, `.heif` y `.avif` con tipo vacío u `octet-stream` (como
ya hacía con DWG/ZIP), y la admisión automática (`enqueue_file`, migración
`20270125000000_content_media_compatibility`) incluye esas fotos y AVIF/BMP/GIF.

## 5. Visor

Coordenadas: el OCR se expresa sobre el lienzo orientado y reducido; el visor alinea por
proporción, así que reducción y orientación no desplazan el resaltado (verificado con la foto
girada: lienzo 1800×800, cajas de palabra presentes). Para originales que el navegador no dibuja
(HEIC/HEIF/TIFF), el worker sube una copia WebP de visualización (lado largo ≤ 2560 px, ≤ 4 MB,
calidad 88→70), servida con enlace firmado de 300 s y la misma ACL del archivo. Sin copia, el
visor lo indica y ofrece la descarga. El original siempre se descarga sin modificar.

## 6. Recursos (1 CPU, 1 GiB, `RLIMIT_AS` 768 MiB, sin cambiar el presupuesto)

Medición en la imagen construida, un proceso hijo por archivo, política por defecto
(16 MP, balanced):

| Archivo | Original | Normalizado | Tiempo total (decodificación + OCR) | Pico RSS |
|---|---|---|---:|---:|
| JPEG 12 MP | 4032×3024 | 4032×3024 | 1,69 s | 447 MiB |
| HEIC 12 MP 8 bits | 4032×3024 | 4032×3024 | 1,75 s | 406 MiB |
| HEIC 12 MP 10 bits | 4032×3024 | 4032×3024 | 1,93 s | 407 MiB |
| JPEG 48 MP | 8064×6048 | 4032×3024 (libjpeg a 1/2) | 1,96 s | 453 MiB |
| HEIC 48 MP 8 bits | 8064×6048 | 4618×3464 | 3,46 s | 461 MiB |
| HEIC 48 MP 10 bits | 8064×6048 | 4618×3464 | 4,11 s | 460 MiB |
| 5 HEIC reales (iPhone 12 Pro ×3, iPad Air, Samsung) | 3024×4032 / 4032×3024 / 3000×4000 | igual | 1,72–1,95 s | 401–405 MiB |

Antes de optimizar, los 48 MP fallaban por memoria: `to_pillow()` duplicaba el búfer completo de
libheif. Ahora la reducción se hace por franjas directamente del búfer del decodificador
(Lanczos con filas de contexto: resultado igual al de un solo redimensionado, diferencia ≤ 1
nivel, probado) y el búfer se libera antes del OCR; en JPEG, libjpeg decodifica a escala reducida
cuando conserva al menos el 56 % del presupuesto. Un fallo de asignación de ONNX Runtime se
informa como `RESOURCES/MEMORY`.

## 7. Almacenamiento

No se guardan PNG ni copias para OCR: la normalización vive en memoria. Solo se guarda la copia
de visualización para HEIC/HEIF/TIFF: 380 KiB–1,1 MiB por foto real de 12 MP (≈ 40 % de un HEIC
de 1,7 MiB) y 944 KiB para 48 MP. JPEG/PNG/WebP/AVIF/BMP/GIF no generan copia. La copia se borra
con el archivo o al cambiar su revisión, como el PDF buscable.

## 8. OCR antes y después

| Entrada | Antes | Después |
|---|---|---|
| HEIC/HEIF (cualquier tipo declarado) | `unsupported` | texto con coordenadas; etiqueta sintética: todas las series leídas (`ABC123XYZ`, importes, fecha) |
| JPEG/PNG/WebP | texto | idéntico (mismo RapidOCR y perfiles; JPEG 12 MP: 41 caracteres antes y después) |
| AVIF, BMP, GIF | `unsupported` | texto |
| Foto con tipo falso | `unsupported` | texto según los bytes |

## 9. Recuperación de archivos existentes

Administración → Indexación histórica → «Recuperar archivos» (modo `recoverable`). La consola
muestra cuántos archivos ya son compatibles antes de empezar. Filtros: carpeta, tipo declarado,
formato detectado, estado previo (nunca procesado / no compatible / fallido), versión de motor,
versión de normalización, fechas y calidad. Se pausa, reanuda y cancela como cualquier recorrido;
el avance muestra pendientes, recuperados, sin texto, fallidos, aún no compatibles y ETA.

Reglas de selección (solo imágenes de la empresa, revisión y objeto actuales):

- nunca procesadas; o
- `unsupported`/`failed` sin resultado publicado y no por política, y además:
  - resultados anteriores a las causas (`UNSUPPORTED`/`PARSER` sin detalle): se reintentan una vez;
  - causas de versión (`FORMAT_UNKNOWN`, `CODEC_UNSUPPORTED`, `CORRUPT`, `MIME_MISMATCH`): solo si
    cambió `runly-media-*`;
  - causas de capacidad (`FORMAT_DISABLED`, `DECODER_UNAVAILABLE`): solo si el worker conectado
    anuncia ese formato.

Nunca se encolan resultados publicados válidos (RapidOCR), no hay duplicados (`file_id, revision`
único) ni bucles (una causa con la misma versión no se vuelve a seleccionar). La publicación es
transaccional: un fallo conserva el resultado anterior. **Ninguna actualización del Installer
inicia una recuperación masiva**: solo la inicia un administrador.

Prueba de aceptación (worker real en Docker, PostgreSQL 18 desechable): un HEIC girado guardado
como `application/octet-stream` con un trabajo `unsupported` heredado → recorrido `recoverable`
filtrado por HEIC → `done`, texto buscable, orientación aplicada una vez, cajas de palabra, copia
WebP de 25 KB, original sin cambios (clave, tipo, revisión) y `recovered_from='unsupported'`.

## 10. Installer

`RUNLY_CONTENT_HEIC` pasa a `on` por defecto (Compose, ejemplos y configuración). El marcador
`RUNLY_CONTENT_HEIC_POLICY=2` distingue: un `off` heredado del bloqueo anterior se cambia a `on`
una sola vez; un `off` escrito después por el administrador se conserva en todas las
actualizaciones. Versión del Installer: `2026.12.04.1`. Procedimiento de actualización sin
cambios: `cd /opt/runly-installer && ./update-local.sh`.

Para desactivar HEIC de forma explícita y persistente:

```bash
cd /opt/runly-installer && RUNLY_CONTENT_HEIC=off ./update-local.sh
```

Con HEIC apagado los archivos quedan `FORMAT_DISABLED` y son recuperables al volver a activarlo.

## 11. Validación

| Suite | Resultado |
|---|---|
| Worker en la imagen (`test_worker`, `test_security`, `test_governor`, `test_neural`; 1 CPU, 1 GiB, red desactivada) | 52/52, sin omisiones |
| PostgreSQL 18 + worker real en Docker (`postgres.test.js`, incluida la recuperación HEIC) | 14/14 |
| Installer (`content-config.test.mjs`, expansión real de Compose) | 8/8 |
| API (política, MIME de subida), `file-kinds` | verdes |
| `eslint` de los archivos cambiados, `build:web` | sin errores |

Fixtures sintéticos versionados (≈ 160 KB, sin fotos reales ni personales): HEIC 8 bits,
girado por EXIF, 10 bits, colección con imagen principal no primera, y AVIF; se regeneran con
`apps/content-worker/make_media_fixtures.py` en un contenedor desechable con codificador de prueba.
Fotos reales: 5 muestras públicas (heic.digital), SHA-256 registrados en la evidencia privada,
montadas de solo lectura.

## 12. Pendientes

- Prueba con un iPhone físico (cámara y selector de Fotos/Archivos) y QA visual en navegador del
  visor y de la consola de recuperación: no se ejecutaron en esta sesión (sin servidores de
  desarrollo en marcha; no se arrancan los del propietario). No hay capturas.
- Corpus privado real de producción: no disponible; validar con algunos archivos reales tras
  actualizar, antes de una recuperación masiva.
- `worker.py` sigue por encima del límite blando de 1000 líneas (1222; ya lo estaba).
- P-1 (imgproxy) sigue siendo un hallazgo de plataforma independiente; `SUPABASE_IMAGE_TRANSFORMS=off`
  continúa forzado.

## 13. Publicación (2026-12-04)

Código en `main`: `9ee4d0736` (API, migración, visor y consola), `28c4163f0` (worker, imagen e
Installer) y `0188acc01` (documentación). `main` también contiene los commits del trabajo offline
`c798345e3`, `71e59b378` y `71771609e`, publicados por su sesión; no forman parte de esta entrega.

Imágenes construidas con `infra/docker/release-selective.mjs` desde el commit `48d80bbe3092`
(etiqueta local `release/media-compat-48d80bbe3092`): árbol igual a `0188acc01` **sin** los tres
commits offline, por lo que la API y la web publicadas conservan el comportamiento offline
anterior, coherentes entre sí. No se reconstruyó el worker general (no usa el código cambiado).

| Imagen | Tag inmutable | Digest (amd64) | `-latest` anterior (reversión) |
|---|---|---|---|
| api | `api-48d80bbe3092` | `sha256:a708c3b2c25f443015dd5fa441c242a1cb5635e6984b3ead98ebc717f5b1d011` | `sha256:f0acb634c6087a22aa670bb4b6cd449be40fda49559d14d37801993b57e661c2` |
| web | `web-48d80bbe3092` | `sha256:b15cec430d3f8a24a2c4e432b1480c1df7ef740cb0b5b4436c057145451308ff` | `sha256:ac5a8069b4058b994e5e5335f8841d79155360f8827c62cae1d0391d28f52f45` |
| content-worker | `content-worker-48d80bbe3092` | `sha256:bc1f1d1549e132cd4d6aa279eda8cc7f4709640d74587f65050a0e431cd1d40f` | `sha256:6ff59166f58c33df2016ae509972889bb49356978abbb35cdbcf2dde5e4bd7e3` |

Cada `-latest` es un índice que apunta exactamente al digest de la tabla (verificado en el
registro). Antes de publicar, las imágenes de entrega pasaron: capacidades del worker (HEIC,
HEIF, AVIF), la suite PostgreSQL con el worker de entrega (14/14, recuperación HEIC incluida),
la migración y el código nuevo presentes en la API, y la consola nueva en el bundle web.
Installer público: versión `2026.12.04.1`, 56 archivos, idéntico entre `48d80bbe3` y `main`.

Actualización (sin digests manuales): `cd /opt/runly-installer && ./update-local.sh`
(descarga, migra y recrea). No se desplegó en ningún servidor.

Reversión de imágenes (en el equipo de publicación):

```bash
docker buildx imagetools create -t raulbellosom/runlyerp:api-latest raulbellosom/runlyerp@sha256:f0acb634c6087a22aa670bb4b6cd449be40fda49559d14d37801993b57e661c2
docker buildx imagetools create -t raulbellosom/runlyerp:web-latest raulbellosom/runlyerp@sha256:ac5a8069b4058b994e5e5335f8841d79155360f8827c62cae1d0391d28f52f45
docker buildx imagetools create -t raulbellosom/runlyerp:content-worker-latest raulbellosom/runlyerp@sha256:6ff59166f58c33df2016ae509972889bb49356978abbb35cdbcf2dde5e4bd7e3
```

Después, `./update-local.sh` en cada servidor. La migración `20270125000000` es aditiva (columnas
y un índice nuevos, función de admisión ampliada) y la API anterior la ignora, así que no hace
falta revertirla. Con el worker anterior, los HEIC vuelven a terminar `unsupported` sin perder
originales ni resultados publicados.
