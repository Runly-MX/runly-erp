# Checklist de aceptación del Release Candidate (Bloque D)

Estado: **preparado, no ejecutado.** Cada punto indica el entorno que lo cubre para no repetir instalaciones, builds ni arranques. Marcar `[x]` solo con evidencia y fecha (`Verified: AAAA-MM-DD (...)`).

## Cierre coordinado de Content Intelligence V1 — 2026-12-02

**Desarrollo funcional cerrado e integración real aprobada.** Los commits de
integración `4b9e57fbf` y `a82b35686` están publicados en `origin/main`. El checklist
de liberación es [Content Intelligence V1: Release Candidate](../CONTENT_INTELLIGENCE_V1_RELEASE_CANDIDATE.md),
commit `73a3a4afd`; allí se mantienen los comandos y procedimientos, sin duplicarlos aquí.
La liberación forma parte del cierre de plataforma y no está autorizada por el cierre funcional.

| Pendiente incorporado a la auditoría general | Responsable | Condición de cierre |
| --- | --- | --- |
| [ ] P-1: seguridad de imgproxy | Plataforma / seguridad | Resolver o neutralizar con conformidad de plataforma; verificar también Storage y acceso directo al renderizado. HEIC apagado por sí solo no cierra P-1. |
| [ ] Regresión completa ERP/RME3 | Plataforma / Application Builder / CI | Quality Gates `tier=release`, `full_suite=true` sobre el SHA coordinado, sin nuevas regresiones; identificar y cubrir los escenarios DB/navegador omitidos que sean necesarios. |
| [ ] Corrección del overlay de instalación | Mantenimiento del Installer | Conectar `content-private` a `runly-api-local/external`, en lugar de `runly-worker-local/external`; verificar configuración efectiva y comunicación autenticada API–worker. |
| [ ] Overlay de Content Intelligence en el catálogo | Mantenimiento del Installer / distribución | Incluir el overlay en el catálogo/manifiesto versionado, verificar hashes y entrega en los modos correspondientes. |
| [ ] Publicación de artefactos certificados | Distribución / plataforma | Publicar, con autorización, imágenes compatibles por digest y revisión del Installer verificadas; incluir la imagen opcional del worker de contenido. |
| [ ] Ensayo de actualización y reversión | Plataforma / operador de la instancia | Validar versión instalada anterior → candidato y reversión conforme al contrato de migraciones, backup completo recuperable y conservación de originales; no usar el SQL destructivo del antiguo laboratorio como rollback ordinario. |
| [ ] Certificación operativa y rendimiento sostenido | Plataforma / operaciones | Evidencia con artefactos y configuración destinatarios, límites/monitoreo/desactivación y capacidad sostenida en host dedicado; no extrapolar tiempos offline ni declarar certificados escenarios no ejecutados. |

No reabrir el desarrollo funcional del OCR ni repetir pruebas aprobadas sin una causa
técnica concreta. **HEIC continúa desactivado**; P-8/F-13 permanecen bajo la auditoría
de plataforma. Mantener originales y evidencias privadas fuera de Git.

Ejecutar los pendientes en checkpoints compartidos compatibles, respetando AGENTS.md:
registro de sesiones, trabajo sobre `main`, coordinación de archivos y una sola
operación pesada a la vez, medición/presupuesto de almacenamiento y limpieza propia.
No crear clones, ramas, worktrees, laboratorios ni duplicar infraestructura por esta
incorporación. Los entornos históricos descritos abajo no autorizan esas acciones.
Priorizar Actions para CI; push y despliegue requieren autorización expresa.

## Entornos compartidos

| Entorno | Se crea una vez | Cubre |
|---|---|---|
| **E1. Árbol limpio en el SHA del RC** | `git clone` + `pnpm install --frozen-lockfile` | puntos 1-3, suite, seguridad, gates, SBOM |
| **E2. Stack Docker desde las imágenes del RC** (API, worker, web, PostgreSQL, Collabora opcional) | `pnpm docker:release` y arranque con la base de pruebas | puntos 4-10, 14 |
| **E3. Navegador + datos de prueba sobre E2** (Chromium; luego móvil con throttling) | Playwright contra E2 | puntos 11-13 |
| **E4. Dispositivos físicos y Tauri** | Teléfono Android/iOS, Windows | puntos 15-16 |

## Lista

Bloqueadores de publicación (B) y mejoras que pueden esperar (M).

| # | Comprobación | Entorno | Tipo |
|---|---|---|---|
| 1 | SHA definitivo fijado; árbol limpio; sin cambios de otras sesiones. Lockfile sin deriva: `pnpm install --frozen-lockfile` y `git diff --exit-code pnpm-lock.yaml` | E1 | B |
| 2 | Build reproducible: dos builds web seguidos con el mismo SHA dan los mismos hashes de chunks; gate `run-gates.mjs release` en verde | E1 | B |
| 3 | Suite general (`full-suite-baseline.mjs`) sin regresiones frente a `suite-failures-baseline.txt`; fallos restantes conocidos: 5 de Postgres de Website | E1 (+E2 para Postgres) | B |
| 4 | Imágenes API, worker y web construidas desde el **mismo SHA**; etiqueta y revisión coinciden en las tres | E2 | B |
| 5 | Arranque limpio, `/health`, comunicación API-worker-web-PostgreSQL, actualización sobre una instalación previa y reinicio | E2 | B |
| 6 | 5 pruebas de PostgreSQL de Website contra el contenedor (`website-*-postgres.test.js`) | E2 | B |
| 7 | Migraciones: aplicar sobre copia de la base previa; sin editar migraciones aplicadas; `prisma migrate status` limpio (incluye `20270116000000_content_intelligence_consolidation`, de otra sesión: confirmar que entra en el RC) | E2 | B |
| 8 | Backup y restauración de la base y de los archivos; rollback seguro (volver a la imagen anterior y a la base restaurada) | E2 | B |
| 9 | Seguridad: `pnpm test:security`, revocación de permisos en caliente (segundo usuario), cuarentena (módulo sin registro de confianza da 423 y no se carga), Secure Runtime apagado por defecto | E1+E2 | B |
| 10 | Módulos: instalar, actualizar, desinstalar y restablecer un módulo RME3; fachada declarativa; respuestas filtradas de `/blueprints` y `/runtime/modules` (`docs/audits/perf-f3/scripts/http-contract.mjs`, 17 comprobaciones) | E2 | B |
| 11 | Sincronización offline en navegador: primera sincronización de una empresa con más de 500 filas por entidad, interrupción y reanudación, cambio de empresa, revocación, mutación pendiente que coincide con un registro recibido | E3 | B |
| 12 | Rendimiento de navegación: recorrido login, Home, módulos, cambio de empresa (solicitudes duplicadas, `notifications/summary`, `sync/pull`); presupuestos de `perf-guards.mjs` | E3 | B |
| 13 | Memoria: navegación repetida de 10-15 min (heap, DOM, listeners, WebSockets, workers, object URLs); fugas confirmadas, no crecimiento temporal | E3 | M (B si hay fuga reproducible) |
| 14 | Compatibilidad Atlas y Developer Hub: ERP y Hub con el mismo Atlas (0.11.1), catálogos registrados, validación de audio/video por el sandbox del Hub (`MARKETPLACE_VALIDATOR_ROOT` preparado), orden de publicación ERP antes que el Hub | E2 + repo Hub | B |
| 15 | PWA: instalación, offline, actualización del service worker, notificaciones; en teléfono físico | E4 | B para la PWA publicada |
| 16 | Tauri: instalador de Windows, arranque, caché SQLite de ledger, actualización | E4 | M si el RC no incluye escritorio |
| 17 | GitHub Actions: los workflows del repositorio corren en verde sobre el SHA (rama de RC, sin push a producción) | remoto | B |
| 18 | Inventario de artefactos distribuidos: contenedores (imagen base y paquetes del sistema), binarios (`ffmpeg-core.wasm`, Piper, LibreDWG), fuentes, sonidos, `THIRD_PARTY_NOTICES` y SBOM regenerados desde el SHA; textos de licencia | E1+E2 | B (inventario); la revisión jurídica puede cerrarse en paralelo |

## Qué puede esperar a una versión posterior

- Sustitución de `country-state-city` (`RUNLY_GEO_SERVICE_PLAN.md`): requiere decisión sobre direcciones guardadas; no bloquea si se acepta el aviso en `THIRD_PARTY_NOTICES`.
- Núcleo FFmpeg LGPL (`RUNLY_LICENSE_INVENTORY_PRELIMINARY.md`): no bloquea si legal acepta el núcleo GPL como componente separado con oferta de fuente.
- Tombstones de borrados duros en el sync offline (solo calendario tiene tombstones lógicos): diseño en `RUNLY_PERFORMANCE_F3_4_RESULTS.md`.
- Perfiles de React más allá de lo medido, SBOM de licencias de Rust y Atlas/Hub completos.

## Bloqueadores externos conocidos

Revisión jurídica de GPL/ODbL y avisos; teléfonos reales; imágenes Docker del RC; decisión sobre las migraciones de otras sesiones presentes en el árbol.


## Estado tras Bloque D (2026-11-25)

Resumen del informe `RUNLY_PLATFORM_STABILIZATION_RC1.md`. `[x]` solo con evidencia; el resto sigue abierto.

| # | Estado | Evidencia o bloqueador |
|---|---|---|
| 1 | [x] | SHA del código `adbfdbb10`; solo cambian pruebas, scripts y documentación después. `pnpm install --frozen-lockfile` no se repitió (lockfile sin tocar). Verified: 2026-11-25 |
| 2 | [ ] | Dos builds web idénticos no se compararon; gate release en verde |
| 3 | [x] | Suite general 6916 pruebas, 0 fallidas, línea base vacía. Verified: 2026-11-25 |
| 4 | [x] | Imágenes API, worker y web desde `adbfdbb10` (`32d4d8794f7b`, `94a6a0890f4e`, `0873a407f7d2`). Verified: 2026-11-25 |
| 5 | [~] | API: arranque real con migraciones, seed y `/health` (5/5 no root). Web: arranca con API simulada. Worker: solo usuario y capacidades; falta arranque con el stack |
| 6 | [x] | 5 suites de PostgreSQL de Website, 86/86 en contenedor desechable. Verified: 2026-11-25 |
| 7 | [~] | Esquema completo aplicado sobre base vacía (imagen y sync) e historial histórico. Falta el ensayo de actualización con copia de datos de staging |
| 8 | [~] | Backup y restauración de PostgreSQL verificados con datos de prueba (filas, FK, índices, checksum). Falta ruta S3 con restic (la integración falla en el arnés), archivos y arranque tras restaurar |
| 9 | [~] | Seguridad 166/166, revocación y aislamiento de sync con base real. Falta revocación en caliente con segundo usuario contra una API real |
| 10 | [ ] | Instalación, actualización y desinstalación de módulos contra una API real no ejecutadas aquí |
| 11 | [~] | Sync offline contra PostgreSQL real 9/9; falta Chromium con IndexedDB real |
| 12 | [ ] | Sin medición nueva en navegador |
| 13 | [ ] | Memoria sin medir |
| 14 | [~] | Atlas 0.11.1 en ERP y Hub; 22 casos del validador compartido; falta el sandbox real del Hub |
| 15 | [ ] | Teléfonos físicos pendientes (lista en el informe) |
| 16 | [ ] | Tauri sin ejecutar |
| 17 | [ ] | GitHub Actions sin ejecutar (sin push) |
| 18 | [~] | SBOM npm y Rust, avisos y textos de licencia; faltan contenedores, binarios y revisión jurídica |

## Estado tras la preparación de staging (2026-11-25, segunda intervención)

SHA de staging `e57d7f817`; detalle en `RUNLY_PLATFORM_STABILIZATION_RC1.md` sección 18 y `docs/deployment/RUNLY_RC1_STAGING_RUNBOOK.md`. Solo cambian los puntos con evidencia nueva.

| # | Estado | Evidencia o bloqueador |
|---|---|---|
| 1 | [x] | Árbol limpio (worktree aislado) en `e57d7f817`; `git diff --name-only adbfdbb10 e57d7f817` sin código de producto. Verified: 2026-11-25 |
| 2 | [ ] | Sin cambio |
| 3 | [x] | Sin cambio. Las 22 omitidas clasificadas (sección 18): ninguna bloquea staging; las de seguridad y aislamiento deben ejecutarse en staging antes de producción |
| 5 | [~] | Sin cambio (worker sin arranque funcional) |
| 8 | [~] | Integración S3 + MinIO + restic **pasa** (`pnpm test:recovery-s3`, 1/1, 50 s, con guardia contra skip). Faltan archivos de Storage y arranque de la API sobre la base restaurada. Verified: 2026-11-25 |
| 9 | [~] | Sin cambio (revocación en caliente con segundo usuario pendiente) |
| 11 | [~] | Comprobaciones de Chromium listadas en el runbook sección 4; borrados duros acotados como limitación del RC |
| 14 | [~] | Sandbox del Hub con validador de árbol limpio: 34/35 (la que falla es el pin de revisión del corpus) y 17/17 casos del corpus sin el pin. Audio, video, `asset:`, URLs prohibidas, importación y validación en verde. Sin publicar. Verified: 2026-11-25 |
| 17 | [ ] | **Quality Gates está en rojo en GitHub** (checkout superficial vs. pruebas que usan `git show`). Corrección local `fetch-depth: 0` verificada con un clon `--depth 1` (3 fallos antes, 11/11 después); pendiente publicarla y ver Actions en verde. Security, UUID y esquema Supabase en verde |
| 18 | [~] | Se añade el listado de paquetes de las tres imágenes (`docs/audits/evidence/container-packages-adbfdbb108cf.txt`); faltan SBOM CycloneDX de contenedores y la revisión jurídica |
