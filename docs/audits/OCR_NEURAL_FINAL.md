# Cierre medido del OCR y bloqueo de publicación

Actualización posterior: el [cierre de seguridad y publicación](OCR_SECURITY_RELEASE.md)
resuelve los bloqueos descritos aquí y registra los artefactos publicados.
Este documento conserva el estado y las mediciones de la evaluación original.

Fecha de evaluación: 3 de diciembre de 2026, México.

El cambio de OCR está verificado. **La release no está aprobada**: los escaneos
de API, worker de aplicación y web encontraron avisos críticos y altos fuera de
Expat. No se realizó push, publicación de imágenes, promoción a `latest`, acceso
al VPS ni reprocesamiento de producción. No ejecutar una actualización con estas
candidatas. Este informe continúa la evaluación anterior; no la sustituye por
un corpus nuevo ni una auditoría general del ERP.

Código: `969ed828ce413018386b83f9e7c2eb00c49088a9`.
Corrección del generador Installer al comprobar archivos desde un archivo de
release: `01a24295a4f468407c372b29080a52fc1c2d2965`.

## Comparación objetiva y visual

Mismas cinco fotografías, mismos modelos y mismas 192 regiones anotadas.
Las imágenes y transcripciones empresariales permanecen fuera de Git.

| Métrica | Antes de este cierre | Equilibrado final | Alta precisión final |
|---|---:|---:|---:|
| Cajas de palabra fuera del texto anotado | 5 (499 con Tesseract) | 2 | 2 |
| Reducción frente a Tesseract | 99,0% | 99,60% | 99,60% |
| Precisión de regiones, IoU ≥0,5, correspondencia uno a uno | 154/164 = 93,90% (Alta) | 153/160 = 95,63% | 154/161 = 95,65% |
| Regiones anotadas omitidas | 38 (Alta) | 39 | 38 |
| Seriales completos exactos | 5/5 | 5/5 | 5/5 |
| Recortes fotográficos negativos vacíos | 6/6 | 6/6 | 6/6 |
| CER en 20 líneas transcritas | — | 10,67% | 6,71% |
| WER en esas líneas | — | 30,19% | 28,30% |

Las líneas transcritas finales son idénticas a las anteriores salvo las tres
lecturas sobre gráficos eliminadas. Por tanto, los CER/WER acotados anteriores
siguen siendo aplicables; no se presentan como una transcripción completa del
corpus. Alta precisión recupera una región adicional y mejora el CER frente a
Equilibrado. No garantiza reconocer todas las etiquetas ni todos sus códigos.

Origen de las cinco cajas: una letra inventada sobre bloques de color, dos
lecturas de puntos sobre trazos de un gráfico y dos localizaciones de palabras
reales con poco solapamiento respecto de la anotación. No eran acumulaciones de
pasadas ni valores de códigos de barras. El rescate multiescala conserva su
selección de lecturas completas y corroboración previa.

La corrección exige acuerdo de reconocimiento bajo binarización local cuando
el recorte está dominado por bloques sólidos o solo contiene puntuación; una
lectura de puntos tampoco se acepta si la evidencia visual son trazos altos.
No aplica patrones de marca, correcciones de identificadores ni filtros por
longitud. Las pruebas conservan letras, dígitos y puntuación legítima aislada.
No se ocultaron cajas: la misma salida filtrada alimenta texto, palabras e índice.

Las dos localizaciones restantes se conservaron: son texto real, no ruido que
deba borrarse para mejorar una cifra. El objetivo de precisión se alcanza con
las anotaciones originales. Los siete desacuerdos de regiones restantes también
incluyen líneas divididas y geometrías que no alcanzan el IoU; no se reanotaron
para aprobar. Las cinco fotos y los recortes negativos de esas fotos no permiten
certificar una tasa universal sobre todos los fondos industriales. Se reutilizó
la evaluación previa de 160 archivos y las pruebas de superficies sintéticas.

Evidencia privada: `.artifacts/content-intelligence/ocr-final/metrics.json`,
`balanced.json`, `accurate.json`, `before-after-final.jpg` y `viewer/`.
Se inspeccionaron visualmente la comparación de las cinco fotografías, los
gráficos rechazados, las dos geometrías restantes y el visor con la etiqueta.

## Expat: corrección y evidencia

La base Python fijada contenía Expat 2.9.0 integrado estáticamente en `pyexpat`.
Debian también suministraba `libexpat1` 2.9.0-1~deb13u1, introducido en runtime
por fontconfig/libfontconfig1, usado por Poppler. Corregir solamente apt dejaba
la copia de Python sin corregir. La capa base y la capa de instalación nativa
están identificadas en los Dockerfiles e inventarios privados.

| Aviso | Corrección incluida |
|---|---|
| CVE-2026-117610 | Incluida en upstream 2.11.0: inicialización de entidad externa vacía |
| CVE-2026-118370 | Incluida en upstream 2.11.0: desbordamiento en atributos |
| CVE-2026-137992 | `accaab524822d6191bc2ddbeeb7f01e0a56c37fc`: detección completa de ATTLIST duplicado |
| CVE-2026-141595, encontrado al volver a escanear | PR 1535: evitar recorrido por etiqueta de atributos sin valor |
| CVE-2026-141596, encontrado al volver a escanear | PR 1545: suspensión en CDATA dentro de entidad interna |

Se compiló el snapshot upstream **inmutable**
`c878885fe8fbee8b63ab2d7068be70c83cd7f1b4`, que incluye ambas PR y sus pruebas.
No es una release oficial 2.12.0. El paquete declara honestamente
`2.11.0+git20261202.c878885+runly.1`. Archivo fuente SHA-256:
`b842107833af970c7bf2a8b77648a69edc00610af83b9d27c25028009a178b4c`.

La suite upstream completa ejecutada por CTest aprobó. Se recompiló `pyexpat`
desde CPython 3.11.18 con fuentes fijadas por hash; Python, ElementTree y
fontconfig cargan la misma biblioteca nueva. SHA-256 del binario Expat probado:
`2b940970b3dc31b29501fb8a895d822281dada2ea28c9a767272f898c287785e`.
El contenedor incluye procedencia, hashes y licencia. Las pruebas dirigidas
validan la vinculación, versión, XML normal, entidades vacías y ATTLIST repetido.

Alcanzabilidad: los lectores XML y Office pasan por `safe_xml`, que rechaza DTD,
ENTITY, NUL y tamaño excesivo antes de ElementTree. Los tres avisos originales
requieren entidades externas, atributos enormes o DTD repetido. Fontconfig lee
su configuración de sistema de solo lectura; Poppler procesa los PDF no
confiables. Estas barreras reducen exposición, pero la solución reemplaza ambos
binarios en lugar de declarar el componente inalcanzable.

Debian todavía clasifica estas cinco CVE con rango `>0`, incluso para el paquete
corregido. Se conservan los SARIF originales con **5 HIGH**. La declaración
[OpenVEX de esta candidata](content-intelligence-neural/expat-final.vex.json)
aplica exclusivamente a su digest y paquete, con justificación
`inline_mitigations_already_exist` y evidencia del código/binario corregido.
El escaneo con esa evaluación da **0 CRITICAL / 0 HIGH** para OCR. No se aplicó
esa declaración a otros componentes ni se borraron los avisos originales.

Fuentes: [release upstream 2.11.0](https://github.com/libexpat/libexpat/releases/tag/R_2_11_0),
[ATTLIST duplicado](https://github.com/libexpat/libexpat/pull/1537),
[atributos sin valor](https://github.com/libexpat/libexpat/pull/1535),
[suspensión CDATA](https://github.com/libexpat/libexpat/pull/1545),
[semántica OpenVEX en Docker](https://docs.docker.com/scout/how-tos/create-exceptions-vex/).

## Gate de publicación bloqueado

| Imagen candidata linux/amd64 | CRITICAL | HIGH |
|---|---:|---:|
| content-worker, evaluación técnica de Expat aplicada | 0 | 0 |
| api | 8 | 104 |
| worker de aplicación | 8 | 104 |
| web | 1 | 8 |

Son avisos por imagen; no se suman como CVE distintas. Entre los críticos de
API/worker aparecen `websocket-driver` 0.7.5, `cross-spawn` 7.0.3/7.0.6,
`tar` 6.2.1, binarios Go 1.23.12 y zlib 1.3.2-r1. Web también incluye el aviso
crítico CVE-2026-4738 de zlib, además de avisos de OpenSSL, libxml2, musl y
BusyBox. El escáner señala versiones corregidas; no se ha demostrado la
alcanzabilidad de cada aviso ni descartado ninguno. No se declara que el simple
recuento equivalga a explotabilidad, ni que sean falsos positivos. Su resolución
requiere actualizar/recortar dependencias nativas y Node y validar el empaquetado;
no se inició otra auditoría ni se modificó todo el ERP para cerrar este informe.

Las cuatro imágenes se construyeron mediante `infra/docker/build-push.mjs`, con
`--build --tag=ocr-969ed828c`, desde `git archive` del commit verificado. La
corrección del generador Installer no cambia los bytes de runtime. Se excluyeron
cambios pendientes de otras sesiones. El mecanismo permite tags inmutables y
ya no purga imágenes ajenas tras una compilación local.

No hay SHA publicado ni digests de registro nuevos. Estos son **digests locales
de candidatas**, no instrucciones de pull desde el VPS:

| Tag local en `raulbellosom/runlyerp` | Digest local |
|---|---|
| content-worker-ocr-969ed828c | `sha256:354af8624067c462719103caaf34a5ea0c1c0901bcbe512872b72e488fa61880` |
| api-ocr-969ed828c | `sha256:d9b98a4dd25567a45e137cabbb2389b85930bdcee36e6e4a132b07143482162c` |
| worker-ocr-969ed828c | `sha256:7ff2151d45a69ec41dc1a9090f1ff14519a79cdf1a3c638d85b1dd028c06ef1d` |
| web-ocr-969ed828c | `sha256:085e0e4d4e2377db864c1600ffcfe33df2b71401092ba8ad4f4db1fe22d63a86` |

## Validación y presupuesto de producción

Worker: **41 aprobadas, 1 omitida** por HEIC. API/PostgreSQL: **12 aprobadas**;
el flujo Docker/API se ejecutó por separado y también aprobó. Visor: **34/34**
comprobaciones, incluyendo zoom, desplazamiento, rotación, EXIF, selección táctil,
copia exacta y consultas de páginas diferidas. Installer: **7/7** pruebas y
verificación de hashes/contrato aprobadas. Mecanismo de tags: **2/2** pruebas.
No se ejecutaron suites generales del ERP.

Las diez ejecuciones fotográficas (cinco por perfil) y doce negativas usaron
el motor empaquetado, red desactivada, filesystem de solo lectura, usuario 10001,
1 CPU, 1 GiB de cgroup y **RLIMIT_AS de 768 MiB**. Máximo de memoria actual del
cgroup muestreado cada 20 ms: **311.853.056 bytes = 297,4 MiB**. El kernel no
expone `memory.peak` en este host; no se presenta el muestreo como máximo exacto.
El máximo RSS de proceso informado por Linux fue 368.828 KiB; no es la misma
métrica que memoria actual del contenedor. Equilibrado tardó aproximadamente
0,6–2,6 s/foto y Alta precisión 2,3–6,2 s/foto en esta medición; no incluye
espera del gobernador entre trabajos.

Mantener local, SMART, Equilibrado, spa+eng, concurrencia 1, 1 CPU, 1 GiB,
768 MiB por trabajo y HEIC off. No se aumentaron recursos de producción.

## Actualización, reprocesamiento y reversión

**No hay una release segura publicada para actualizar ahora.** No se entrega un
comando que descargue tags inexistentes o el `latest` anterior fingiendo que
contiene este cambio. Una vez cerrados los avisos anteriores, la publicación debe
registrar los cuatro digests de registro y el SHA público, y usar el Installer
verificado. La secuencia preparada para ejecutar en la carpeta Installer del VPS
es la siguiente; las variables deben proceder de esa publicación aprobada:

```sh
set -eu
: "${RUNLY_RELEASE_SHA:?Falta el SHA publico aprobado}"
: "${RUNLY_API_LOCAL_IMAGE:?Falta API fijada por digest}"
: "${RUNLY_WORKER_LOCAL_IMAGE:?Falta worker fijado por digest}"
: "${RUNLY_WEB_LOCAL_IMAGE:?Falta web fijada por digest}"
: "${RUNLY_CONTENT_WORKER_IMAGE:?Falta OCR fijado por digest}"
for image in "$RUNLY_API_LOCAL_IMAGE" "$RUNLY_WORKER_LOCAL_IMAGE" \
  "$RUNLY_WEB_LOCAL_IMAGE" "$RUNLY_CONTENT_WORKER_IMAGE"; do
  case "$image" in *@sha256:*) ;; *) echo 'Se exige digest' >&2; exit 1;; esac
  docker buildx imagetools inspect "$image" >/dev/null
done
# Antes: respaldo completo verificado y pausa OCR en Administracion.
# Guardar .env, .env.local y los digests efectivamente instalados para rollback.
docker compose --env-file .env -f docker-compose.yml \
  -f docker-compose.linux.yml -f docker-compose.content.yml \
  --profile local --profile content stop content-worker
node update-installer.mjs --mode=local --root="$PWD" --ref="$RUNLY_RELEASE_SHA"
RUNLY_CONTENT_MODE=local RUNLY_CONTENT_CPUS=1 RUNLY_CONTENT_MEMORY=1g \
  RUNLY_CONTENT_HEIC=off RUNLY_CONTENT_OCR_BACKEND=onnx node setup-local.mjs
```

Es una secuencia preparada, no un ensayo sobre el VPS ni una certificación de
rollback de la instalación real. El Installer respeta `.env.local`, políticas y
token existentes; no reemplazar esos archivos con los de ejemplo. Utiliza los
overrides locales registrados al ejecutar `setup-local.mjs`.

La migración 23 conserva publicaciones anteriores y separa candidatos. La 24
pausa los recorridos históricos activos, conserva cursor/contadores y reinicia
leases/checkpoints pendientes con el motor nuevo. Los trabajos finitos ya
encolados continúan según política cuando se reanuda el procesamiento; no se
crea un escaneo global. Los cambios de pipeline también reinician reintentos sin
borrar el historial. Una publicación nueva sustituye índice y geometría en una
transacción únicamente tras completar correctamente el reconocimiento.

Primero reprocesar un archivo elegido, usando un token de usuario autorizado
y el contexto de empresa habitual de esa instalación (no el token del worker):

```sh
: "${RUNLY_API_URL:?}" "${RUNLY_USER_TOKEN:?}" "${RUNLY_FILE_ID:?}"
curl --fail-with-body -sS -X POST \
  "$RUNLY_API_URL/content/files/$RUNLY_FILE_ID/process" \
  -H "Authorization: Bearer $RUNLY_USER_TOKEN" -H 'Content-Type: application/json' \
  --data '{"reprocess":true,"quality":"accurate"}'
```

Comprobar texto visible/copiado, búsqueda y `publishedEngine` mediante
`GET /content/files/:id`. Para Tesseract, copiar la versión antigua realmente
almacenada; no adivinar su nombre. En Administración OCR habilitar histórico en
instancia y empresa cuando se decida iniciarlo, y limitar por carpeta/fechas.
El equivalente de selección explícita por versión es:

```sh
: "${RUNLY_OLD_ENGINE:?Version exacta consultada del resultado antiguo}"
: "${RUNLY_FOLDER_ID:?Carpeta elegida}"
jq -n --arg engine "$RUNLY_OLD_ENGINE" --arg folder "$RUNLY_FOLDER_ID" \
  '{action:"start",filters:{mode:"oldEngine",engineVersion:$engine,folderId:$folder,quality:"balanced"}}' |
curl --fail-with-body -sS -X POST "$RUNLY_API_URL/content/admin/backfill" \
  -H "Authorization: Bearer $RUNLY_USER_TOKEN" -H 'Content-Type: application/json' \
  --data-binary @-
# Pausar el descubrimiento; los trabajos ya encolados requieren la pausa de politica.
curl --fail-with-body -sS -X POST "$RUNLY_API_URL/content/admin/backfill" \
  -H "Authorization: Bearer $RUNLY_USER_TOKEN" -H 'Content-Type: application/json' \
  --data '{"action":"pause"}'
```

Puede añadirse `pipelineVersion` al filtro si la publicación antigua lo tenía.
No purgar resultados. Un fallo conserva la publicación anterior y el buscador.
Las peticiones requieren también los encabezados de contexto que use la sesión
de empresa de la instalación; estos comandos no inventan una identidad/contexto.

Reversión: pausar OCR y detener API/worker antes de restaurar; reponer la selección
de imágenes y archivos privados guardados y restaurar el respaldo completo
consistente con esas versiones siguiendo el [runbook de recuperación](../deployment/backup-recovery.md).
No bajar de versión solo el worker contra una API de protocolo distinto ni
deshacer las migraciones eliminando tablas. Una sustitución OCR ya completada no
archiva automáticamente la transcripción anterior: volver al resultado exacto
anterior requiere el respaldo. Los originales permanecen disponibles.

## Recursos de esta sesión

Se reutilizó el constructor compartido, sin crear otro ni purgar cachés. El
PostgreSQL dirigido usó tmpfs; se retiró junto con los contenedores transitorios
y el servidor de visor. No se creó ningún volumen persistente ni se iniciaron
servicios en el VPS. Las imágenes intermedias y candidatas Node/web se retiran;
se conserva únicamente la candidata OCR local (953.488.329 bytes lógicos) para
revisión, junto con evidencias privadas finales. No equivale a espacio exclusivo
ni a almacenamiento ya recuperado por Windows. La caché compartida de BuildKit
sigue su política existente; no se compacta WSL ni se elimina trabajo ajeno.

La limpieza de archivos queda **bloqueada por revisión automática**: rechazó
tanto la eliminación agrupada como la eliminación por ruta literal, con el
único motivo «blocked by policy». No se intentó eludirla mediante otro shell o
API. Permanecen identificados en el área privada: copia de fuentes de release
(181.499.622 bytes), su tar (188.723.200 bytes), descargas y evidencia final;
el directorio completo de esta intervención ocupa 403.668.792 bytes. Scout dejó
642.118.144 bytes de archivos temporales correspondientes a tres digests propios
(web y las dos candidatas OCR escaneadas). Permanece también una caché Python
regenerable de 4.536 bytes, fuera del commit. No hay contenedores ni servidores
propios activos, pero la limpieza pendiente impide declarar cerrada la tarea.

Espacio Windows observado: C: **169,57 → 161,62 GiB**, D:
**219,04 → 218,64 GiB**. Incluye caché compartida y otras referencias; no se
atribuye toda la variación a bytes exclusivos ni a espacio liberado al retirar
tags. La evidencia original y los corpus anteriores se conservaron.
