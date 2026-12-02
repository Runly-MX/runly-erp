# Content Intelligence V1: Release Candidate

## Checklist único de liberación — 2026-12-02

**Preparación de release; autorización de piloto/producción pendiente.** V1 permanece
congelado. Este checklist prevalece sobre instrucciones operativas históricas de
este documento, especialmente sobre el SQL destructivo de reversión del laboratorio.
No exige repetir las 38 comprobaciones funcionales aprobadas ni investigar HEIC.

### Estado y responsables

| Comprobación | Estado y evidencia | Responsable de cierre |
| --- | --- | --- |
| Integración funcional | Aprobada: 16 formatos, 4/5 series, siete visores; commits `4b9e57fbf` y `a82b35686`. Se conserva el alcance certificado, sin prometer 5/5. | Content Intelligence, cerrado |
| Publicación del código | Tras `git fetch origin`, `main` y `origin/main` coinciden en `62db41d45503e8c2e9ef9a72b88549ea96bd5daa`, diferencia 0/0. Ambos commits de integración ya están en remoto. Al empezar esta revisión no había commits pendientes ni cambios de trabajo. El nuevo checklist sí requerirá publicación posterior. | Responsable de release |
| Privacidad | `pnpm check:privacy`: 8249 archivos, cero hallazgos antes de editar. No había un rango local pendiente de publicación que auditar. Repetir sobre el árbol final; no equivale a una auditoría de secretos de todo el historial. Fotos, términos privados y evidencias operativas permanecen fuera de Git. | Responsable de release |
| CI automática del SHA publicado | [Quality Gates](https://github.com/Runly-MX/runly-erp/actions/runs/46884808772), [Security Gates](https://github.com/Runly-MX/runly-erp/actions/runs/46884808507), [UUID Policy](https://github.com/Runly-MX/runly-erp/actions/runs/46884808749) y [Supabase Schema Ownership Policy](https://github.com/Runly-MX/runly-erp/actions/runs/46884808589): aprobados para `62db41d4`. Quality usa `fast`; `disposable-stack` está omitido. | CI, aprobación rápida confirmada |
| Regresión completa del ERP/RME3 | **Bloqueante.** No hay ejecución manual de Quality Gates sobre ese SHA en la consulta de Actions. La última manual encontrada es del 26 de noviembre, otro SHA. La línea base actual de fallos está vacía; el informe de estabilización registra 6916 pruebas, cero fallos y 22 omitidas en una ejecución anterior. Esto no certifica los cambios posteriores de Builder ni sus flujos con DB/navegador. No se afirma una regresión nueva sin prueba ni se dan por resueltas las pendientes con el gate rápido. | Auditoría general / Application Builder y CI |
| P-1/imgproxy | **Bloqueante de seguridad operativo.** Consultados el registro cerrado de la sesión de plataforma y [sus hallazgos](PLATFORM_FINDINGS_FROM_CONTENT_INTELLIGENCE.md); no existe conformidad activa registrada para este release. Requiere confirmación del responsable de plataforma, sin repetir la investigación desde Content Intelligence. | Auditoría de plataforma |
| HEIC, P-8 y F-13 | HEIC excluido; `RUNLY_CONTENT_HEIC=off`. Hallazgos de plataforma abiertos, no cerrados por esta exclusión. No habilitar decodificadores ni usar imgproxy pendiente de evaluación. | Auditoría de plataforma; fuera de V1 |
| Distribución instalable | **Bloqueante.** Fijar y certificar digests de API, worker general y web compatibles, imagen independiente del worker de contenido, y revisión/manifiesto del Installer. El éxito en modo fuente no certifica esos artefactos. La última release de escritorio consultada (`v0.2.0`) no identifica la versión instalada del servidor. | Responsable de distribución/plataforma |
| Overlay opcional | **Bloqueante de instalación demostrado por configuración.** `infra/installer/docker-compose.content.yml` conecta `runly-worker-local/external` a `content-private` con alias `api`; los servicios API reales del Compose base son `runly-api-local/external`. La imagen del worker de contenido necesita alcanzar estos últimos. Corregir esos dos nombres y validar el Compose efectivo/heartbeat antes de instalar; no añadir otro alias `api` conservando el destino incorrecto. Además, el overlay no figura en `release-files.json`: la actualización estándar no lo distribuye. | Mantenimiento del Installer / distribución |
| Actualización y reversión de artefactos | **Bloqueante.** Registrar versión realmente instalada, contratos, backup completo recuperable y ensayo dirigido anterior → candidato → reversión compatible en la ventana compartida de plataforma. No reconstruir laboratorio ni repetir integración completa por este checklist. | Operador de la instancia y plataforma |
| Admisión del piloto | **Pendiente.** Cumplir seguridad, artefactos, regresión, recuperación y mediciones mínimas descritas abajo. | Plataforma + propietario de la instancia |

### Seguridad necesaria para liberar V1 con HEIC excluido

- [ ] Plataforma acepta por escrito una de estas condiciones: imgproxy actualizado y
  certificado por su auditoría, o transformaciones completamente desactivadas y
  servicio retirado/aislado de rutas accesibles a entradas no confiables.
- [ ] En la segunda opción: API con `SUPABASE_IMAGE_TRANSFORMS=off`, Storage con
  `ENABLE_IMAGE_TRANSFORMATION=false` y verificación de que la ruta directa de
  renderizado no permite eludir la desactivación. El interruptor de API solo no basta.
  Registrar la configuración efectiva del Supabase destinatario, también si es externo.
- [ ] Worker con HEIC apagado. Usar una lista explícita de MIME de los formatos
  aprobados, excluyendo `image/heic` y `image/heif`, en instancia y empresa piloto.
  La admisión histórica del esquema acepta esos MIME: sin filtrado pueden aparecer
  trabajos `unsupported`; esto no significa extracción HEIC ni pérdida del original.
- [ ] No exponer el token del worker al navegador, logs o Git; red interna solo hacia
  API, sin credenciales de base ni Storage en el worker; originales conservados.

Estas condiciones permiten considerar V1 sin HEIC para liberación; no constituyen
una aprobación actual de producción ni cierran P-1/P-8/F-13 a nivel de plataforma.

### Publicación coordinada y CI (comandos preparados, no ejecutados)

- [ ] Reservar ventana con las sesiones de plataforma y Builder. Fijar en el registro
  privado un SHA completo aprobado y congelar modificaciones durante publicación/CI.
  Releer `.git/agent-sessions`, `git status` y el rango real; no publicar cambios ajenos
  automáticamente. Si main avanza, revisar de nuevo el candidato y la autorización.
- [ ] Desde PowerShell en el repositorio principal, únicamente tras autorizar el push:

```powershell
git fetch origin
git status --short
git rev-list --left-right --count origin/main...main
git log --oneline origin/main..main
git diff --stat origin/main..main
git diff origin/main..main -- docs/CONTENT_INTELLIGENCE_V1_RELEASE_CANDIDATE.md
pnpm check:privacy
if ($LASTEXITCODE -ne 0) { throw 'Privacidad pendiente' }
# RELEASE_SHA debe proceder del registro aprobado, no calcularse para aprobarse solo.
if ((git branch --show-current) -ne 'main') { throw 'Se requiere main' }
if ((git status --porcelain)) { throw 'Árbol de trabajo pendiente' }
if ((git rev-parse HEAD) -ne $env:RELEASE_SHA) { throw 'Candidato distinto' }
git merge-base --is-ancestor origin/main HEAD
if ($LASTEXITCODE -ne 0) { throw 'main remoto divergente; coordinar' }
git push origin HEAD:main
if ($LASTEXITCODE -ne 0) { throw 'Publicación rechazada; no forzar' }
```

Si el rango sigue vacío, omitir el push. Nunca usar force. La revisión debe abarcar
todos los archivos del rango autorizado, no solo el documento del ejemplo.

- [ ] Sobre el `main` publicado y estable, ejecutar estos workflows existentes mediante
  GitHub Actions. Los siguientes comandos requieren GitHub CLI autenticado en la
  máquina operadora; no está disponible en esta sesión y no se instaló:

```powershell
gh workflow run quality-gates.yml --repo Runly-MX/runly-erp --ref main -f tier=release -F full_suite=true
gh workflow run security-gates.yml --repo Runly-MX/runly-erp --ref main -F disposable_stack=true
gh run list --repo Runly-MX/runly-erp --branch main --commit $env:RELEASE_SHA --limit 20
# Repetir para cada RUN_ID identificado por workflow, evento y headSha.
gh run view $env:RUN_ID --repo Runly-MX/runly-erp --json headSha,event,status,conclusion,jobs,url
gh run watch $env:RUN_ID --repo Runly-MX/runly-erp --exit-status
```

- [ ] Exigir `headSha == RELEASE_SHA`, todos los jobs requeridos aprobados y conservar
  enlaces/resultados. Push dispara además `uuid-policy.yml` y
  `supabase-schema-ownership-policy.yml`. Un run omitido no es una aprobación.
  `release + full_suite=true` ejecuta build/presupuestos, seguridad y suite general
  comparada con la línea base vacía; no escribir una nueva baseline para ocultar fallos.
- [ ] Revisar omitidas y contratos RME3 de la [aceptación de plataforma](audits/RUNLY_RC_ACCEPTANCE_CHECKLIST.md).
  La suite general excluye orquestadores de laboratorios y puede omitir DB; el contrato
  HTTP requiere `RUNLY_CONTRACT_API`. Si no existe entorno configurado, registrar esos
  escenarios pendientes para la ventana compartida, no declararlos certificados por CI.
  No ejecutar ahora suites locales pesadas ni repetir el cierre de Content Intelligence.
- [ ] Los workflows anteriores no distribuyen imágenes ni despliegan. El workflow
  `shared-packages.yml` publica paquetes y no es un requisito automático de este cierre.
  La publicación de artefactos del servidor requiere su propia autorización y el
  [procedimiento existente del Installer](deployment/STUDIO_INSTALLER_CLOSURE_LOCAL.md).

### Actualización, instalación opcional y activación

- [ ] Inventariar versión instalada real, modo `local`/`external`, Compose/overrides,
  `images.json` y `.runly-installer/state.json` privados. Registrar digests anteriores
  y nuevos, contrato compatible `studio-realtime-1`, revisión inmutable del Installer
  y hashes vigentes. No sustituir una imagen rechazada por `latest`. No usar el overlay
  RC1 que excluye Content Intelligence como si certificara esta entrega.
- [ ] Backup `complete` verificado de DB, buckets, módulos y configuración; conservar
  fuera del host claves de recuperación y versiones. Comprobar restauración según
  [backup/recovery](deployment/backup-recovery.md), RPO/RTO acordados y espacio para
  originales, derivados, backup y convivencia temporal de imágenes. `database-only`
  no basta. Coordinar ventana por los índices no concurrentes de `file_asset`.
- [ ] Mantener Content Intelligence OFF en instancia y empresas. Fijar en la
  configuración privada las imágenes aprobadas y `RUNLY_INSTALLER_REF` (40 caracteres).
  Desde la carpeta instalada y con Bash, elegir **solo** el modo ya existente:

```bash
RUNLY_INSTALLER_REF="$RELEASE_SHA" npm run runly:update:local
# Alternativa, no ejecutar ambos:
RUNLY_INSTALLER_REF="$RELEASE_SHA" npm run runly:update:external
```

`RELEASE_SHA` aquí identifica el commit que contiene el Installer aprobado; si difiere
del código de producto, registrar ambos. Los wrappers existentes descargan por SHA,
verifican hashes, conservan entornos y ejecutan pull, preparación, migraciones y
recreación. El contrato debe pasar antes de migrar; no omitir migraciones ni falsificar
`_prisma_migrations`. Revisar las seis migraciones de contenido de §5, ausencia de fallos
y de pendientes en el historial Prisma, y logs/health del setup. No modificar SQL entregado.

- [ ] Antes del worker: comprobar login y Archivos (subir/descargar un archivo sintético),
  Administración en OFF/sin worker y ausencia de nuevos trabajos. Es el ensayo dirigido
  del artefacto actualizado; su comportamiento funcional ya fue aprobado en modo fuente.
- [ ] Resolver primero el bloqueante del overlay y su distribución verificada. Token
  privado aleatorio de al menos 32 caracteres, igual en el env del servicio API y del
  worker de contenido; no reutilizar una contraseña de DB. El worker general de Runly
  y el worker de contenido son servicios distintos. Fijar la imagen de contenido por
  digest, no construirla ni descargar una variante sin evaluación en la instancia piloto.
- [ ] Preparar una única invocación Compose que reproduzca **todos** los archivos y
  perfiles efectivos del setup, sus overrides, proyecto y `--env-file` del modo.
  Añadir el overlay de contenido corregido/verificado; en Linux conservar
  `docker-compose.linux.yml`. En Bash, después de configurar el array privado
  `COMPOSE_ARGS` con esos argumentos exactos, los comandos operativos son:

```bash
# COMPOSE_ARGS incluye -f docker-compose.yml, overrides y overlay de contenido,
# --env-file del modo y --profile local O external, además de --profile content.
test "${#COMPOSE_ARGS[@]}" -gt 0 || exit 1
docker compose "${COMPOSE_ARGS[@]}" config --quiet
docker compose "${COMPOSE_ARGS[@]}" pull content-worker
docker compose "${COMPOSE_ARGS[@]}" up -d --no-deps "$API_SERVICE" content-worker
docker compose "${COMPOSE_ARGS[@]}" ps "$API_SERVICE" content-worker
```

`API_SERVICE` debe ser `runly-api-local` o `runly-api-external`. La recreación incorpora
token/red de la API. Validar DNS privado, heartbeat conectado/protocolo 2 y HEIC falso
desde Administración. No ejecutar este bloque con el overlay actual defectuoso.
El array debe quedar registrado privadamente por el operador antes de autorizarlo;
no se puede fijar aquí sin conocer la instalación y sus overrides.

- [ ] En Administración → Content Intelligence, guardar la política piloto completa
  primero en instancia y después en empresa; comprobar la política efectiva (se aplica
  la más restrictiva). Las rutas existentes son GET/PUT `/content/admin/instance` y
  `/content/admin/company`: no enviar un PATCH parcial al PUT, pues campos omitidos
  reciben defaults. Conservar la política previa para desactivación/reversión.
- [ ] Probar un archivo sintético representativo: trabajo terminado, búsqueda con
  permisos y visor. Mantener histórico apagado hasta aprobar recursos y este smoke.
  Después habilitar histórico en ambos ámbitos, seleccionar carpeta/fechas y modo
  `never`; máximo cuatro pendientes. `/content/admin/backfill` admite
  `start`, `pause`, `resume`, `cancel` con filtros. Comenzar por una carpeta pequeña,
  observarla y ampliar gradualmente; no activar todo el histórico de una vez.

### Desactivación y reversión segura

- [ ] Para detener admisión/procesamiento: perfil OFF de instancia, histórico apagado
  y búsqueda desactivada si se quiere retirar la función de los usuarios. Pausar/cancelar
  recorridos históricos por empresa. OFF no sustituye la terminación de una tarea ya
  en ejecución: para parada inmediata del proceso, con el mismo array Compose:

```bash
docker compose "${COMPOSE_ARGS[@]}" stop content-worker
docker compose "${COMPOSE_ARGS[@]}" ps content-worker
```

Verificar ausencia de worker activo y nuevos trabajos; Archivos debe seguir permitiendo
subida/descarga. No usar purge para apagar ni borrar los originales o índices útiles.

- [ ] Reversión ordinaria: mantener OFF y worker detenido; restaurar referencias por
  digest y configuración anterior de API/worker general/web **solo si su contrato y
  compatibilidad con el esquema resultante están comprobados**. Reutilizar el Installer
  fijado correspondiente. Conservar las migraciones aditivas de contenido aplicadas;
  no ejecutar down migrations, `rollback-4c-4d.sql`, DROP ni borrar historial Prisma.
  El rollback transaccional de scripts del Installer no revierte la DB ni la aplicación.
- [ ] Si el conjunto de migraciones de plataforma aplicado impide regresar a esas
  imágenes, abortar la reversión binaria: restaurar backup completo consistente con
  versiones anteriores según el runbook, con API y jobs detenidos y aceptación del
  RPO. No mezclar DB restaurada con Storage actual sin reconciliación. Verificar health,
  login, originales y flujos RME3 afectados antes de reabrir. Este ensayo sigue pendiente
  con artefactos reales y se coordina con plataforma, no con otro laboratorio aquí.

### Configuración piloto y capacidad

- [ ] **Base recomendada de planificación, no mínimo certificado:** Linux x86_64 con
  cgroup v2, Docker Engine/Compose compatibles con el Installer, Node 22 para sus scripts,
  SSD, 4 vCPU y 8 GiB para una instancia pequeña; reservar además 1 vCPU y 768 MiB para
  contenido dentro de la capacidad disponible, sin quitar recursos necesarios a DB/API.
  Dimensionar disco por datos reales y backup; no admitir piloto si falta reserva para
  originales, índices, derivados y recuperación. No hay capacidad garantizada por usuario
  o páginas/hora. El host de certificación dedicada existente exige 8 vCPU/16 GB y
  60 GB libres (100 GB para soak); esos valores no son mediciones de mínimo del piloto.
- [ ] Worker: `RUNLY_CONTENT_HEIC=off`, `RUNLY_CONTENT_CPUS=1`,
  `RUNLY_CONTENT_MEMORY=768m`, una réplica, token separado e imagen por digest.
  Conservar aislamiento, tmpfs 256 MiB, pids 64, read-only, capacidades eliminadas,
  no-new-privileges y logs rotados 5 MiB × 2 del overlay. El presupuesto interno de
  512 MiB no sustituye el límite del contenedor.
- [ ] Política inicial de instancia/empresa: `profile=SMART`, `quality=balanced`,
  `languages=[spa,eng]`, `concurrency=1`, `threads=1`, `memoryMiB=512`,
  `cpuBudgetPercent=80`, `dailyProcessingSeconds=1800`, `maxPending=4`,
  `maxFileBytes=10485760`, `maxPages=10`, `maxPixels=16000000`,
  `timeoutSeconds=120`, `retries=2`, `historical=false`; extracción digital y OCR
  de imágenes/PDF habilitados, `autoOcr=true`, `automaticProcessing=true`.
  Ventanas de baja carga acordadas en `America/Mexico_City`; sin ventanas se procesa
  todo el día hasta consumir presupuesto. Lista MIME explícita de formatos certificados
  sin HEIC/HEIF, conservando los tipos reales usados por la instancia. Mantener originales
  y su retención de Archivos; `retentionDays` de contenido no es una política para borrarlos.
- [ ] **Indispensable antes de autorizar piloto:** seguridad y recuperación anteriores,
  métricas basales del host y del ERP, presupuesto de disco, un smoke del artefacto,
  ausencia de OOM/errores no explicados, cola acotada, parada/reinicio comprobables,
  responsables/alertas y SLO de latencia/errores acordado. Si no hay margen de recursos,
  mantener OFF; no tomar los tiempos offline como capacidad del servidor.
- [ ] Monitorear heartbeat, estado operativo/pausa por recursos, edad/tamaño de cola,
  intentos, fallos/unsupported, CPU, RSS/límite, OOM/restarts, espacio libre y latencia
  API/DB. Alertar por desconexión, cola sin progreso y degradación del SLO; no incluir
  texto extraído ni datos privados en alertas. Ante degradación, aplicar OFF + stop.
- [ ] **Requiere host dedicado para afirmaciones sostenidas:** rendimiento por perfil,
  percentiles/throughput estables con carga ERP simultánea, crecimiento de índice y
  derivados, consumo diario y estabilidad prolongada. No están certificados. La
  observación del piloto es obligatoria, pero no demuestra capacidad general de perfiles.
  No convertir Extended, soak o benchmarks generales en trabajo de esta sesión ni
  reabrir desarrollo funcional para obtener esas mediciones.

## Estado de adopción actualizado — 2026-12-01

**APTO PARA PRUEBAS AISLADAS. Integración funcional de V1 aprobada; no certificado
para staging, piloto ni producción.** El desarrollo continúa congelado salvo
defectos reproducibles durante integración.

Se ejecutó `vertical-closure.mjs --run` con la API real de Archivos, Storage,
Auth, PostgreSQL, worker y Chromium: **16 formatos y cinco fotos privadas**,
4/5 series recuperadas, búsqueda exacta/parcial/con espacios, fragmentos,
búsqueda combinada de imágenes/PDF/Office, histórico con cola máxima de cuatro,
pausa/reanudación, permisos e aislamiento multiempresa. Se generó y descargó un
PDF buscable de dos páginas y otro lector extrajo su texto. Los siete casos de
visor (PNG, PDF escaneado y cinco fotos) pasaron resaltado, selección y copia.
Resultado final: 38 registros agrupados aprobados y limpieza sin errores.

Se corrigió **un defecto de producto**: la capa nativa de texto PDF interceptaba
los clics del overlay OCR. El overlay compartido se coloca ahora por encima,
conservando el paso de eventos cuando no es interactivo. No se cambió el motor
para forzar 5/5 ni se ampliaron formatos, Office incrustado o PDF mixto.
Commit de corrección y arnés: `4b9e57fbf`.

API/Prisma se fijaron en `5c850d95d221`; frontend de esa base más la corrección
PDF; worker con `0757ade43` y `0dc5ecad4`. Se verificaron código, contrato,
306 migraciones y topología del laboratorio. No se mezclaron cambios ajenos
sin confirmar. Es una ejecución en modo fuente con dependencias reutilizadas,
no una certificación de imágenes de release ni de todos los cambios posteriores
de Application Builder.

En el mismo entorno pasaron funcionamiento sin worker y OFF por defecto,
subida/descarga normal sin crear trabajos, activación/desactivación, presión
de memoria acotada con pausa y recuperación sin pérdida, límites y recuperación
de resultado/búsqueda tras reiniciar worker y API. Los tiempos observados por
formato y todos los límites están en el
[informe de certificación actualizado](CONTENT_INTELLIGENCE_V1_CERTIFICATION_REPORT.md).
No se ejecutaron otra vez el corpus offline, Extended, soak ni benchmarks generales.

**Bloqueantes reales para ampliar la clasificación:** P-1 de plataforma y la
configuración segura de la instalación destinataria; regresión completa del ERP;
actualización/reversión con los artefactos publicados. P-8 y F-13 siguen fuera del
alcance funcional: HEIC permaneció apagado. En el laboratorio no hubo imgproxy y
se desactivaron las transformaciones tanto en Storage como en la API; esto no
certifica ni actualiza el servicio del instalador. El ensayo previo de migraciones
se conserva como evidencia de DB, sin presentarlo como actualización completa.
La capacidad sostenida por perfil requiere host dedicado.

Regresión preparada en el workflow existente **Quality Gates**, ejecución manual
`tier=release`, `full_suite=true`, sobre el SHA de publicación coordinado. No se
activó el workflow, no se hizo push ni despliegue. El laboratorio, sus volúmenes,
redes, imagen temporal y snapshots regenerables se retiraron; solo se conservaron
evidencias/drivers privados pequeños y las fotos originales intactas. No quedan
recursos temporales de infraestructura pendientes de cierre.

Las secciones históricas siguientes describen etapas anteriores; las afirmaciones
de fotografías pendientes quedan actualizadas por este cierre.

Estado del alcance: **congelado**. Desde esta etapa solo se admiten seguridad, estabilidad, compatibilidad, privacidad, corrección de defectos y preparación de lanzamiento.
No se incorporó reconocimiento de objetos, QR, códigos de barras, embeddings, modelos generativos, autocompletado de Inventarios ni servicios externos.
Este documento declara un Release Candidate **preparado**, no certificado. La certificación operativa y de rendimiento del ERP es la etapa 5.

## 1. Resumen ejecutivo

Se auditó de forma crítica todo el código de Content Intelligence y se corrigieron dos defectos P1 de corrección de coordenadas (CropBox ignorado; texto girado mal orientado en PDF buscables),
siete P2 (red del worker, 500 en rutas de administración, objetos huérfanos de derivados, errores de parser sin código, PDF cifrados, capa de texto Windows-1252, índice de descubrimiento)
y se reconcilió la política de ciclo de vida de derivados. Se verificó con identidades reales (32/32) que no hay exposición entre empresas ni acceso indebido a derivados.
La imagen del worker, endurecida y sin red salvo la API, mantiene 0 críticas y 1 alta (falso positivo de Scout ya corregido en Alpine 3.24).
**El decodificador HEIC se dejó apagado por defecto** porque sus bibliotecas nativas no están certificadas (CVE-2026-62291 de libheif sin versión corregida, x265 sin evaluar).
HEIC sigue disponible como capacidad explícita; cuando se enciende, la foto se ve en Chromium y Firefox mediante el servicio de transformación de imágenes que ya existía.

## 2. HEAD inicial y final, commits

- HEAD inicial de la etapa: `08ebc346f`.
- Commits de la etapa 4C (cinco, no seis; el sexto referido en el encargo no existe): `324e4721e` (Office), `2434f5af6` (HEIC), `e371a09f6` (PDF buscables, selección, perspectiva), `22c5e23d2` (acciones, polígonos, drag, flujos), `08ebc346f` (resultados 4C).
  Intercalados en `main` hay commits ajenos de otras sesiones (`3ae266cf5`, `0048f394f`, `cccd9ddc8`) que no se tocaron.
- Commits de la etapa 4D (desde `08ebc346f`, incluyen cambios ajenos de otras sesiones que no se tocaron; los de esta etapa son los de tipo `fix(content)`, `feat(files)`, `docs(content)`, `chore`):
- `be480a22e` fix(content):  HEIC as explicit capability off by default, viewer toolbar no longer clips at 320 px, certification driver me
- `263ae081a` fix(rehearsal):  catalog review step keeps its dollar quoting and regex; isolation networks get their own subnet when Docker's
- `59ece41bc` feat(files):  HEIC photos display through the existing image-transform variant in every browser; HEIC viewer flow (Chromium
- `995c4713c` fix(content):  CropBox-aware rasterization, rotated text layers, Unicode PDF text layer with ToUnicode, encrypted/signed PDF
- `65d30027a` fix(backup):  retention groups snapshots by host and tags so old ones are pruned; rehearsal harness reviews the platform ca
- `3bded97ef` fix(installer):  API health probe reads the published port and bind address from the shell or the sibling .env like Compose do
- `c00af43b7` fix(web):  root redirect to /app/ is relative so the published port is kept
- `4414f81ee` test(files):  a pending invitation and a revoked share deny by hiding (404) or refusal (403), the same denial set the file 
- `f182be253` test(isolation):  model the website domain registry and tenant context the public site and dist routes now require; every asser
- `a273d5bd0` fix(offline):  sync push checks create/update/delete permissions; logout or user switch wipes the previous identity's synced

## 3. Clasificaciones (independientes)

| Dimensión | Estado | Justificación |
|---|---|---|
| Funcional | **Funcionalmente completo en laboratorio** para el alcance congelado | Todas las funciones prometidas existen y están verificadas con flujos reales. Falta certificar con fotografías reales y Extended, que son compuertas de la etapa 5, no funciones |
| Seguridad | **Pendiente de certificación** | Compuertas de seguridad superadas en laboratorio salvo: HEIC sin certificar (apagado por defecto), sin host dedicado, sin RLS directo vía PostgREST con tokens de usuario |
| Operativo | **APTO PARA PRUEBAS AISLADAS** | Sin certificación de rendimiento, instalación/actualización/reversión con dos versiones publicadas, soak ni host dedicado. No eleva a staging |

## 4. Compuertas de salida de la etapa

| Compuerta | Resultado |
|---|---|
| P0/P1 de seguridad sin resolver | Ninguno |
| Exposición cruzada de datos entre empresas | No observada |
| Acceso no autorizado a derivados | No observado |
| Bibliotecas nativas relevantes sin evaluar y habilitadas | Ninguna habilitada: HEIC apagado por defecto |
| Vulnerabilidades altas explotables sin mitigación | Ninguna |
| Corrupción silenciosa de texto | No observada; defectos de coordenadas P1 corregidos |
| Resultados de versiones antiguas presentados como vigentes | No observado |
| Pérdida de originales | No observada |
| Derivados incompletos presentados como correctos | No observado |
| Errores críticos de instalación opcional | Ninguno observado; una instalación sin worker no cambia (el worker es perfil opcional) |
| Defectos de concurrencia que comprometan integridad o privacidad | Ninguno abierto (carreras de derivados cubiertas; ver revisión de seguridad §6) |

## 5. Migraciones

Orden y naturaleza (todas aditivas, forward-only; ninguna toca migraciones entregadas):

| Migración | Contenido |
|---|---|
| `20270115000000_content_intelligence` | Esquema privado `runly_content`, RLS sin políticas, triggers de invalidación y admisión |
| `20270116000000_content_intelligence_consolidation` | Intentos, totales, mantenimiento, admisión que respeta interruptores |
| `20270117000000_content_intelligence_heic` | `enqueue_file()` admite `image/heic|heif` |
| `20270118000000_content_searchable_pdf` | Tabla `derivative` (única por archivo/revisión), RLS, índices |
| `20270119000000_content_derivative_reconcile` | Columna `bucket`, tabla `derivative_orphan` con CHECK de prefijo, trigger BEFORE DELETE, índice parcial de descubrimiento |
| `20270120000000_content_least_privilege` | Revoca el EXECUTE de PUBLIC de las 4 funciones de disparador de `runly_content`; los disparadores siguen funcionando (EXECUTE se verifica al crear el disparador, no al ejecutarlo) y la llamada directa de cualquier rol distinto del propietario se rechaza |

Verificado: cadena completa sobre un esquema vacío (prueba PostgreSQL: 7 superadas, 1 omitida por requerir Docker), aplicación incremental sobre la base del laboratorio (instalación existente) y reversión (`audits/content-intelligence-stage4d/rollback-4c-4d.sql`, ejecutada sobre la base desechable: tablas e índice eliminados).
`CREATE INDEX` sobre `file_asset` no es `CONCURRENTLY` (el sistema de migraciones usa transacción): en instalaciones muy grandes créese antes con `CREATE INDEX CONCURRENTLY IF NOT EXISTS file_asset_entity_enabled_id_idx ON file_asset (entity_id, id) WHERE enabled` y la migración quedará sin efecto.
Rollback: las migraciones son aditivas; revertir significa parar API y worker nuevos, ejecutar el SQL de reversión (descarta derivados y sus objetos) y restaurar la definición de `enqueue_file()` de la consolidación si debe dejar de admitirse HEIC.
Los workflows de integración (`uuid-policy`, `supabase-schema-ownership-policy`, `verify-postgrest-exposure`, `verify-module-security`) se ejecutaron localmente y pasan.

## 6. Compatibilidad de actualización

- La actualización del ERP no activa OCR: el perfil por defecto es `OFF` y el worker es un perfil de composición opcional.
- API nueva con worker antiguo: el protocolo 2 no cambia; el worker antiguo no reclama derivados (el endpoint `/derivative/claim` no se le ofrece) y sigue procesando trabajos de OCR. La capacidad `heif` es opcional en el latido.
- Worker nuevo con API antigua: `/derivative/claim` devuelve 404; el worker lo trata como «sin trabajo» (el bucle captura el error y reintenta tras 10 s). No probado con una API real de una versión anterior; requiere dos versiones publicadas.
- Preferencias existentes: no se sobrescriben; la calidad por defecto de **nuevas activaciones** es `balanced` (`policySchema` ya la fija), `fast`, `balanced` y `accurate` siguen disponibles e independientes del perfil de rendimiento.

## 7. Qué se ejecutó y qué no

Ejecutado en laboratorio: pruebas de worker (unidad), pruebas de API y PostgreSQL, flujos `vertical-formats` (14), `vertical-searchable` (18), `vertical-geometry` (21), `vertical-isolation` (32), `vertical-heic` (Chromium y Firefox), `vertical-historical`, `vertical-viewer`/`vertical-pdf`, y el driver `run.mjs` con escenarios pequeños (ver §9).
No ejecutado (requiere host dedicado, dos versiones publicadas o datos reales): perfiles 2x4/4x8/8x16 completos, corpus Extended, fotografías reales, backfill de gran volumen, soak de 60 minutos, instalación nueva/actualización/reversión con imágenes publicadas, regresión completa del ERP, RLS directo vía PostgREST con tokens de usuario.

## 8. Workflows que dispararía un push a `main` (no se hizo push)

| Workflow | Disparador | ¿Despliega? |
|---|---|---|
| Quality Gates | push a `main`, PR, manual | No (lint, políticas, guardias; el nivel `release` solo por etiqueta o manual) |
| Security Gates | todo push y PR | No |
| Supabase Schema Ownership Policy | todo push y PR | No |
| UUID Policy | todo push y PR | No |
| Shared packages controlled release | solo `workflow_dispatch`; publica únicamente si se marca `publish` y existe el entorno protegido | No automático |

Ningún workflow construye ni publica imágenes Docker ni despliega código en un push.

## 8b. Driver de certificación: resultados y lecciones

Escenarios pequeños ejecutados en el laboratorio (perfil 2x4, `audits/content-intelligence-stage4d/driver*/`):

| Escenario | Resultado final | Notas |
|---|---|---|
| `corpus-smoke` | Pasa | |
| `backfill-pause-resume` | Pasa | |
| `worker-restart` | Pasa (todos los archivos terminales en 117 s; sin duplicados, páginas huérfanas ni leases vencidos) | Falló encadenado tras otros escenarios |
| `postgres-restart` | Pasa | Falló una vez encadenado; pasa aislado dos veces |
| `storage-interrupt` | Pasa (escrituras de nuevo aceptadas a los 5 s; todo terminal en 50 s) | Falló dos veces por el propio driver, ver abajo |

Defectos del **driver** (no del producto) encontrados y corregidos: no reintentaba las escrituras tras la caída de una dependencia (la API responde 500 mientras Storage reinicia: ahora reintenta hasta 120 s y mide la recuperación);
medía detrás de un atraso de cola de escenarios previos (ahora drena la cola antes y lo informa); la ventana de 240 s era menor que el peor caso de recuperación (expiración de lease de 90 s + espera creciente de reintento; ahora 600 s y se informa el tiempo real);
y la admisión por trigger está acotada por `maxPending` (a propósito: un recorrido admite el resto después), de modo que con el laboratorio saturado las subidas nuevas quedaban sin trabajo; el escenario sube ese límite para medir la ruta de escritura y no el atraso.
Comportamiento de producto observado y aceptado: con un atraso grande el recorrido de archivos nuevos admite 10 archivos por pasada de 15 s, así que recuperar un hueco de admisión en una instalación con miles de archivos puede tardar decenas de minutos.

## 9. Herramientas: preparadas, verificadas y certificadas

| Herramienta | Estado |
|---|---|
| `lab.mjs`, `run.mjs --list` | Verificadas (arrancan, validan entorno aislado, listan escenarios) |
| `run.mjs` escenarios `corpus-smoke`, `worker-restart`, `storage-interrupt`, `postgres-restart`, `backfill-pause-resume` | Verificadas tras corregir el propio driver (§8b); pasan individualmente. Encadenados en una sola ejecución fallaron por arrastre de estado: ejecútalos por separado o con laboratorio limpio |
| `run.mjs` `corpus-standard`, `historical`, `e2e-browser` | Verificadas en etapas previas; no repetidas en 4D |
| `run.mjs` `corpus-extended`, `erp-ab`, `soak`, `install-upgrade-rollback` | **Preparadas**, no verificadas: requieren host dedicado o dos versiones |
| `vertical-*.mjs` (formats, searchable, geometry, isolation, heic, historical, viewer, pdf) | Verificadas y repetibles en laboratorio |
| Escenarios certificados | **Ninguno**: la certificación es la etapa 5 |

## 9b. Matriz visual (inspección)

Capturas en `audits/content-intelligence-stage4c/screenshots/` (4C, 34) y `stage4d/screenshots/` (HEIC en Chromium y Firefox). Anchos 1440/1280/768/390/320, claro y oscuro (oscuro en 1440/390/320), rejilla, lista, visor con modo de texto, PDF (768/390/320), perspectiva, resultado sin coordenadas, sin texto y error, administración (4A: 1440/390/320, claro/oscuro, worker ausente/conectado).
Medido por script en todos los visores: sin desbordamiento horizontal. **Inspeccionadas a ojo** en esta etapa: visor 320 claro y oscuro, lista 390, selección táctil 390, administración 320 oscuro, perspectiva 1440, HEIC.

| Hallazgo | Estado |
|---|---|
| La barra inferior de herramientas del visor (imagen y PDF) se recortaba a ambos lados en 320 px (centrado con desbordamiento): el botón «−» y el último icono quedaban cortados | Corregido (márgenes automáticos en los extremos en lugar de `justify-center`); reverificado: comienza en el borde y se desplaza |
| El botón flotante del chat de la plataforma se superpone a controles de la pantalla de administración en 320 px | Elemento de plataforma, fuera del alcance; registrado |
| En 320 px el encabezado de plataforma apiña iconos (búsqueda sobre aplicaciones) | Plataforma; registrado |
| Contraste y estados: textos de apoyo en gris sobre blanco/oscuro legibles en las capturas inspeccionadas; sin medición con herramienta de contraste | Parcial |
| Accesibilidad: botones con nombre accesible (`Texto reconocido`, `Copiar selección (n)`), `role="note"`/`status`/`alert` en mensajes, selección con teclado (Ctrl+C/A, Escape) y alternativas en el panel; sin auditoría con lector de pantalla ni axe | Parcial |
No se capturó por separado: administración de instancia vs empresa en cada ancho de 4D (se reutilizan las de 4A, sin cambios de interfaz de administración en esta etapa), usuario sin permisos y estado de procesamiento desactivado en móvil.

## 10. Matriz de certificación de la etapa 5

Criterios medibles; cada fila debe dejar JSON/MD en `audits/content-intelligence-stage5/`.

| # | Escenario | Comando | Criterio de aprobación |
|---|---|---|---|
| 1 | A/B de rendimiento del ERP (ausente/inactivo/nuevo/histórico/alta precisión/presión) en 2x4, 4x8, 8x16 | `node scripts/content-certification/run.mjs --only erp-ab --profile <perfil>` | p95 y p99 de rutas del ERP sin degradación estadísticamente significativa frente a «ausente» (IC bootstrap 95 %); límites de CPU/memoria del worker respetados |
| 2 | Corpus Extended (≈500) | `... --only corpus-extended --profile 4x8` | Sin errores; CER/identificadores no peores que Standard en más de 2 puntos |
| 3 | Fotografías reales autorizadas | `python apps/content-worker/corpus.py DIR --size standard --real RUTA` + `evaluate.py` | Informe separado de sintético; identificadores ≥ 0.85 en etiquetas legibles |
| 4 | Backfill de gran volumen | `... --only historical` con ≥ 50 000 archivos sintéticos | Cola ≤ límite; cursor reanuda; sin duplicados; consulta de descubrimiento p95 < 50 ms |
| 5 | Soak | `SOAK_MINUTES=720 ... --only soak` | Memoria y cola acotadas; `/tmp` sin crecimiento |
| 6 | Reinicios | `... --only worker-restart,postgres-restart,storage-interrupt,backfill-pause-resume` | Invariantes: sin duplicados, sin páginas huérfanas, sin leases vencidos |
| 7 | Instalación nueva sin OCR / con worker | procedimiento del runbook | ERP funcional; worker conectado; OCR apagado hasta activarlo |
| 8 | Actualización desde versión sin CI / desde worker anterior | requiere dos imágenes publicadas | Sin activación automática; compatibilidad de protocolo |
| 9 | Reversión | `rollback-4c-4d.sql` + imagen anterior | ERP intacto; originales intactos |
| 10 | Regresión del ERP | `node scripts/ci/run-gates.mjs release` y suite | Sin fallos nuevos |
| 11 | HEIC | tras cerrar CVE-2026-62291 y decidir x265 | `RUNLY_CONTENT_HEIC=on` solo con evaluación de CVE completa |
| 12 | RLS directo en PostgREST | `verify-postgrest-exposure` con tokens de usuario real | Esquema `runly_content` no expuesto |

## 11. Comandos exactos de laboratorio (esta etapa)

```bash
source .artifacts/content-intelligence/stage4c-env.sh   # variables CI_CONTENT_* del laboratorio aislado
node scripts/content-certification/vertical-isolation.mjs
node scripts/content-certification/vertical-searchable.mjs
node scripts/content-certification/vertical-geometry.mjs
node scripts/content-certification/vertical-heic.mjs
node scripts/content-certification/vertical-formats.mjs
CI_CONTENT_DATABASE_URL=postgresql://postgres@127.0.0.1:55439/content_intelligence_test node --test apps/api/src/services/content-intelligence/
docker run --rm --network none --entrypoint python3 -v "$PWD/apps/content-worker:/app:ro" -w /app runly-content-stage4c:candidate -m unittest test_worker test_governor
```

## 12. Pendiente (gates abiertos)

1. HEIC: CVE-2026-62291 (libheif) y x265 sin evaluar; alternativa preferida: compilar libheif/libde265 sin x265 con fijación por hash.
2. Certificación de rendimiento y soak en host dedicado (etapa 5).
3. Dos versiones publicadas para probar actualización y reversión.
4. Fotografías reales autorizadas y corpus Extended.
5. Cierre de sesión: el token de acceso vive hasta su expiración (plataforma).
6. Vulnerabilidades de Studio (`fabric`, `image-size`): hallazgos de plataforma fuera de este alcance.

## 12b. Etapa 5

Resultados, bloqueos y clasificaciones independientes de la certificación: `CONTENT_INTELLIGENCE_V1_CERTIFICATION_REPORT.md`. El candidato sigue **sin certificar**; el driver encadenado pasa 5/5, RLS/PostgREST 18/18 y aislamiento 32/32. Nota para §9: los escenarios del driver ya no fallan encadenados.

## 13. Commits y estado de Git

Sin push ni despliegues. Los cambios de otras sesiones se conservaron (los commits ajenos intercalados no se tocaron). El árbol de trabajo queda limpio al cierre salvo lo indicado en el informe final.

## Etapa 5.1 (cierre de bloqueantes)

Resultados, tabla estricta de bloqueantes y clasificación en `CONTENT_INTELLIGENCE_V1_CERTIFICATION_REPORT.md` (sección "Etapa 5.1"). Migración añadida:
`20270120000000_content_least_privilege`. Corrección de producto: el vaciado de objetos derivados reintenta cada 30 s tras una caída de Storage (antes esperaba al
siguiente mantenimiento de 5 minutos). Procedimiento para el host externo: `CONTENT_INTELLIGENCE_EXTERNAL_LAB.md`. Hallazgos de plataforma ajenos:
`PLATFORM_FINDINGS_FROM_CONTENT_INTELLIGENCE.md`.

