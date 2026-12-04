# Actualizar una instalación existente al OCR neuronal publicado

Release de código/Installer: `110faef05f537264376c2ced1ecf3c2ece6e26f4`.
Installer `2026.12.03.2`. Imágenes linux/amd64 comprobadas el 4 de diciembre de
2026. [Seguridad y límites verificados](OCR_SECURITY_RELEASE.md).

Estos comandos se ejecutan por el propietario, en **Bash, desde la carpeta del
Installer existente del VPS**. No se ejecutaron en producción. Mantener los
archivos privados, credenciales, identidad de instancia, políticas y token
actuales; no sustituirlos con ejemplos ni generar un token nuevo.

## 1. Respaldo y pausa

Antes de migrar, verificar un respaldo completo y consistente de base, todos
los buckets, fuentes de módulos y configuración siguiendo
[backup-recovery.md](../deployment/backup-recovery.md). Un snapshot pendiente
o database-only no basta. Disponer de una ventana de mantenimiento y de su
procedimiento de restauración probado. No continuar sin ese respaldo.

Pausar procesamiento OCR de instancia/empresa y el descubrimiento histórico
en Administración. La pausa de backfill sola no detiene trabajos encolados.
Guardar configuración y las imágenes **realmente instaladas**; los digests
anteriores observados en Docker Hub pueden diferir de los de su VPS:

```bash
set -euo pipefail
test -f .env && test -f .env.local && test -f update-installer.mjs
umask 077
saved="$PWD/.runly-upgrade-backups/ocr-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$saved"
cp -p .env .env.local "$saved/"
compose=(docker compose --env-file .env -f docker-compose.yml)
test ! -f docker-compose.linux.yml || compose+=(-f docker-compose.linux.yml)
compose+=(-f docker-compose.content.yml)
for file in docker-compose.module-isolation.yml docker-compose.override.yml docker-compose.local.override.yml; do
  if test -f "$file"; then
    if test "$file" != docker-compose.module-isolation.yml || grep -Eq '^RUNLY_MODULE_CODE_ISOLATION=installer\s*$' .env.local; then
      compose+=(-f "$file")
    fi
  fi
done
compose+=(--profile local --profile content)
for service in runly-api-local runly-worker-local runly-web-local content-worker; do
  id=$("${compose[@]}" ps -q "$service")
  test -n "$id"
  docker inspect "$id" --format '{{.Name}} {{.Image}} {{.Config.Image}}' >> "$saved/installed-images.txt"
done
"${compose[@]}" stop content-worker runly-worker-local runly-api-local runly-web-local
printf 'Conservar este respaldo privado: %s\n' "$saved"
```

Conservar también las versiones del Installer y los overrides personalizados
en el respaldo completo. No borrar volúmenes. Detener aplicaciones no sustituye
el respaldo. Mantener la misma shell para los siguientes bloques.

## 2. Actualizar primero el Installer y después las imágenes

El updater verifica manifiesto y hashes; si detecta un conflicto local, detenerse
y resolverlo sin forzar ni reemplazar los archivos privados.

```bash
export RUNLY_RELEASE_SHA=110faef05f537264376c2ced1ecf3c2ece6e26f4
node update-installer.mjs --mode=local --root="$PWD" --ref="$RUNLY_RELEASE_SHA"
export RUNLY_API_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:f0acb634c6087a22aa670bb4b6cd449be40fda49559d14d37801993b57e661c2
export RUNLY_WORKER_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:402fb87484ec52b8748fd9d6d2e07a21231917965a3cf38ab852d2d61763ab87
export RUNLY_WEB_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:ac5a8069b4058b994e5e5335f8841d79155360f8827c62cae1d0391d28f52f45
export RUNLY_CONTENT_WORKER_IMAGE=raulbellosom/runlyerp@sha256:e9000812bab65143bd845158956e0b1210264c2a2bd96666c23be64fe4c0cb03
export RUNLY_CONTENT_MODE=local RUNLY_CONTENT_CPUS=1 RUNLY_CONTENT_MEMORY=1g
export RUNLY_CONTENT_HEIC=off RUNLY_CONTENT_OCR_BACKEND=onnx
export RUNLY_DOCS_REPO_REF="$RUNLY_RELEASE_SHA"
for image in "$RUNLY_API_LOCAL_IMAGE" "$RUNLY_WORKER_LOCAL_IMAGE" "$RUNLY_WEB_LOCAL_IMAGE" "$RUNLY_CONTENT_WORKER_IMAGE"; do
  docker pull "$image"
done
node setup-local.mjs
```

Las variables de imagen explícitas prevalecen sobre selecciones almacenadas;
el Installer registra los digests, respeta token/políticas/configuración y
ejecuta preflight antes de migrar. Mantener 768 MiB por trabajo y concurrencia
1 en la política existente. HEIC queda apagado. Si `setup-local` falla, no
desactivar guards ni arrancar imágenes mezcladas: diagnosticar o restaurar.

La migración 23 separa resultados candidatos/publicados. La 24 pausa históricos
activos y conserva cursor/contadores, reiniciando leases/checkpoints para el
motor nuevo. No crea un barrido global ni borra resultados. Los trabajos finitos
ya encolados pueden continuar al reanudar la política; revisarlos antes.

Volver a construir la variable `compose` del bloque anterior tras el updater
para incorporar archivos actualizados y comprobar:

```bash
"${compose[@]}" ps
"${compose[@]}" logs --tail 80 runly-api-local content-worker
"${compose[@]}" exec -T content-worker sh -c 'id; cat /sys/fs/cgroup/memory.max; cat /sys/fs/cgroup/cpu.max'
```

Comprobar acceso habitual, aislamiento por empresa, archivos originales y
resultados anteriores. Iniciar con un archivo elegido, verificar selección,
copia y búsqueda del identificador. Después reanudar la política cuando proceda.
No habilitar automáticamente el histórico completo.

## 3. Reprocesamiento selectivo y versionado

Usar un token de usuario autorizado y el contexto real de empresa; nunca el
token interno del worker. Definir URL base de API sin barra final, ID del
archivo y `RUNLY_COMPANY_ID` de esa sesión. El SDK envía el encabezado
`X-Runly-Company-Id`; incluirlo también en estas peticiones.

```bash
: "${RUNLY_API_URL:?}" "${RUNLY_USER_TOKEN:?}" "${RUNLY_FILE_ID:?}" "${RUNLY_COMPANY_ID:?}"
curl --fail-with-body -sS -X POST "$RUNLY_API_URL/content/files/$RUNLY_FILE_ID/process" \
  -H "X-Runly-Company-Id: $RUNLY_COMPANY_ID" \
  -H "Authorization: Bearer $RUNLY_USER_TOKEN" -H 'Content-Type: application/json' \
  --data '{"reprocess":true,"quality":"accurate"}'
curl --fail-with-body -sS "$RUNLY_API_URL/content/files/$RUNLY_FILE_ID" \
  -H "X-Runly-Company-Id: $RUNLY_COMPANY_ID" \
  -H "Authorization: Bearer $RUNLY_USER_TOKEN"
```

Confirmar `publishedEngine` neuronal, texto visible/copiado coherente y búsqueda
del identificador. El fallo de un candidato conserva publicación y búsqueda
anteriores. El éxito cambia índice y geometría en una transacción. No se
mantiene automáticamente una copia de la transcripción sustituida: el respaldo
es necesario para recuperar exactamente esa versión. Los originales se conservan.

Después, para el histórico elegido, copiar la versión de motor Tesseract
**realmente almacenada**; no adivinar su nombre. Habilitar histórico en las
políticas correspondientes solo cuando se decida iniciarlo y limitar carpeta/fechas:

```bash
: "${RUNLY_OLD_ENGINE:?Version exacta del resultado anterior}" "${RUNLY_FOLDER_ID:?}"
jq -n --arg engine "$RUNLY_OLD_ENGINE" --arg folder "$RUNLY_FOLDER_ID" \
  '{action:"start",filters:{mode:"oldEngine",engineVersion:$engine,folderId:$folder,quality:"balanced"}}' |
curl --fail-with-body -sS -X POST "$RUNLY_API_URL/content/admin/backfill" \
  -H "X-Runly-Company-Id: $RUNLY_COMPANY_ID" \
  -H "Authorization: Bearer $RUNLY_USER_TOKEN" -H 'Content-Type: application/json' --data-binary @-
# Pausa de descubrimiento; pausar también la política para detener trabajos encolados.
curl --fail-with-body -sS -X POST "$RUNLY_API_URL/content/admin/backfill" \
  -H "X-Runly-Company-Id: $RUNLY_COMPANY_ID" \
  -H "Authorization: Bearer $RUNLY_USER_TOKEN" -H 'Content-Type: application/json' \
  --data '{"action":"pause"}'
```

Puede añadirse `pipelineVersion` si existía en el resultado anterior. No purgar
tablas, resultados ni índices para forzar la actualización.

## 4. Reversión

Pausar OCR y detener los cuatro servicios con el mismo comando del bloque 1.
Restaurar el respaldo consistente completo siguiendo el runbook de recuperación;
reponer Installer/configuración/overrides e imágenes efectivamente instaladas
guardadas. No deshacer migraciones eliminando tablas ni bajar solo el worker
contra una API de protocolo distinto. La restauración puede perder escrituras
posteriores al snapshot: acordar el punto de recuperación antes de ejecutarla.

Estas son las referencias del registro previas a esta publicación, preservadas
también con tags `*-before-ocr-sec-8bcccff2f`; usarlas solo si corresponden al
respaldo y a las versiones que realmente tenía la instalación:

```bash
export RUNLY_API_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:ddc0bec880dd9e010aa14f54f697b68a3689b75eb0929bba19d417f98f039fcc
export RUNLY_WORKER_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:823013e45f593e43b4c3b5ff78fc3fb26f6291450227bd21c6373e964475d46c
export RUNLY_WEB_LOCAL_IMAGE=raulbellosom/runlyerp@sha256:ac1b9350a7239dcfcb740108de1f4ad93d5102870028db91ea21c73d0412e683
export RUNLY_CONTENT_WORKER_IMAGE=raulbellosom/runlyerp@sha256:c30d236af991510ba916b7b03ed23d4090e30443b526887b26b936fb5f6316d9
# Solo después de restaurar datos y configuración compatibles:
node setup-local.mjs
```

La reversión recupera las vulnerabilidades preexistentes de esas imágenes;
es una medida de recuperación, no una alternativa con la seguridad nueva.
No se ha ensayado esta restauración sobre la instalación real.
