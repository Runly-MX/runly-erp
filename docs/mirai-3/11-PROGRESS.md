# Progreso y traspaso

## MI02-A1 — 2026-12-19

El descubrimiento común tiene 336 capacidades y una matriz por superficie. Contratos Home y compatibilidad con ResultSets corregidos. PostgreSQL 18.6 verificó roles diferenciados, aislamiento, revocación y resolución concurrente. La regresión dirigida de API y SDK pasó. [Cierre, resultados, recursos y condiciones](46-MI02A1-REPORT.md).

## MI01-E — integración y preparación local, 2026-12-13

Las decisiones vigentes están en [certificación](26-MI01E-CERTIFICATION.md) e [informe ejecutivo](33-MI01E-EXECUTIVE-REPORT.md), con matriz, rendimiento, seguridad, hallazgos, candidato y checklist de piloto en 27–32. Se corrigieron el identificador de conversación al retener consultas Home, la frescura de credenciales entre procesos, la limpieza de la conversación al cambiar de empresa y la navegación/jerarquía local de administración IA. Las evidencias JSON `mi01e-*` distinguen regresión, SQL, producto, navegadores, build, políticas y retirada de recursos.

El producto se prueba con GoTrue real, ocho identidades y ERP completo. Los proveedores son simuladores HTTP; no se certifica producción ni entrega Realtime. No hubo publicación, push, PR, nuevas imágenes ni instaladores. MI02 no empezó. Los recursos finales, conservación de evidencias y almacenamiento quedan en [cierre](34-MI01E-RESOURCES.md). No reintentar las limpiezas C/D/M06 previamente bloqueadas.


## Entrega de MI01-D — 2026-12-13

**Implementada localmente. APTO PARA MI01-E CON CONDICIONES.** No se inicia otra fase. Leer [22](22-MI01D-SPEC.md), [23](23-MI01D-CONFIGURATION.md), [24](24-MI01D-REPORT.md) y [25](25-MI01D-TEST-MATRIX.md). Los cierres posteriores son históricos.

- Funcional: administración existente instancia/empresa en seis secciones, configuración efectiva, inventario/permisos/precedencia, simulador puro con router real, presupuesto sin ceros inventados, actividad paginada y detalle sanitizado, borrador/preview/aplicar/descartar y revisión transaccional. Sin clasificación empresarial universal, CRUD ni cambios de límites.
- Commits funcionales propios: `d23640455`, `782d47dc0`, `b9cf5cdef`, `dc57d462e`, `d4e6e5443`, `7e04778f5`, `ca903d99c`. Scripts/evidencias: `022b2d0e3`. El commit que incorpora este informe se identifica con git log por su ruta.
- Pruebas: **514/514**,59 archivos,29 nuevas D,54 fuentes estables, cero omitidas. **27 checkpoints** Chromium/API/SDK/Prisma/PostgreSQL18/JWT reales sobre10k runs; identidad/login/resolver SQL sintéticos, no GoTrue/RBAC completo. **Tres comprobaciones Chromium adicionales** del borrador con DB/auth en memoria; no se suman a la certificación SQL. Proveedores simulados, cero créditos externos. ESLint dirigido,54 hashes sin deriva, diff y enlaces aprobados. Privacidad con evidencia staged:9,805 archivos, cero hallazgos; gate documental final repetido:9,805 archivos, cero hallazgos.
- Procedencia: bloque SQL/UI `dc57d462e`; ajustes posteriores puros de validación/proyección, aislamiento de circuitos/credenciales custom, presupuesto desconocido y borrador tienen regresión dirigida. No se afirma haber repetido SQL con cada ajuste.
- Evidencia: seis JSON88,797 bytes;11 PNG reales1,050,368 bytes e índice, galería total1,053,367 bytes fuera de Git. Minificado UI parcial19,768/gzip individual7,503 bytes excluye imports/CSS/SDK y no equivale a build completo.450 planes locales p50~0.03ms/p95~0.08ms no prueban latencia remota.
- Recursos: PostgreSQL18 cacheado reutilizado secuencialmente con tmpfs/RAM512MiB/1CPU, labels/expiry/logs rotados; contenedores/puentes/Vite/Chromium propios cerrados en finally. Cero imágenes construidas/descargadas, volúmenes o redes nuevos; cero contenedores propios remanentes. Reserva pesada liberada, sin más infraestructura. No Docker/WSL reiniciados/compactados ni DB/servicios compartidos alterados.
- Limpieza administrativa pendiente: aprobación automática rechazó antes de ejecutarlo el borrado de caché Vite D propia, motivo «blocked by policy». Sin reintentos ni alternativa. Permanecen54,283,350 bytes lógicos regenerables, no necesarios como evidencia; requieren limpieza manual/autorizada. Recursos bloqueados C/M06 intactos. Fuentes y evidencia única se conservan. La entrega funcional no cierra este pendiente administrativo.
- Espacio Windows inicial C403,174,318,080 D350,405,386,240 bytes; observación final C402,522,128,384 D349,871,677,440. Son cifras globales con sesiones concurrentes, no atribución de bytes exclusivos ni recuperación de VHDX.
- Git: main/base927832c29 inicialmente limpio. Sin ramas/worktrees/clones, push, PR, despliegue, configuración real, migración nueva, Prisma schema o dependencias. Trabajo ajeno MCP/intelligence/RME3 preservado y no incluido. Todos los archivos propios se commitean por ruta.
- Condiciones E: login GoTrue/roles/tenant reales, ERP completo/Home/Chat/streaming, concurrencia económica/frescura multiproceso, lifecycle/quota ResultSets, build/chunks/latencia productivos y revisión de accesibilidad completa; limpieza bloqueada. No declarar MI01/MI02/MI08 ni producción certificadas.


## Entrega de MI01-C — 2026-12-13

**Implementada localmente. APTO PARA MI01-D CON CONDICIONES.** No MI01/MI02/MI08 completas. Leer [19](19-MI01C-SPEC.md), [20](20-MI01C-REPORT.md), [21](21-MI01C-TEST-MATRIX.md). Los cierres siguientes son históricos.

- Funcional: ResultSet core por header/chunks; Inventario/Compras; páginas autorizadas; derivación por intersección; referencias de conversación; selección stable por IDs/revisiones; recuperación tipada y UI mínima. Sin CRUD ni adaptadores documentales nuevos.
- Commits propios: `f21d47cf9` persistencia/adaptadores/selección + SQL; `b5487d5b3` API/conversaciones/recovery/guardas; `515abdfd0` SDK/UI; `ff48572b9` conteos/orden/muestras; `a572a4c1a` procedencia financiera; `58395da4a` runners/evidencia. El commit del informe20 cierra documentación.
- Pruebas: **485/485**, 58 archivos, sin omitidas, 37 fuentes estables, 48 nuevas C. PostgreSQL real fundacional **5/5**, bloque `f21d47cf9`; Chromium **6 recorridos** con componente/Hono reales y sesión/datos sintéticos. No certificación completa de instancia. ESLint/diff/enlaces aprobados; privacidad final: **9,746 archivos, cero hallazgos**.
- Contexto: 10/100/1k/10k filas canónicas estiman 831/8,331/84,231/852,231 tokens frente a91/92/92/93 del resumen,39–40 agregado y342–344 con muestra. Los contadores/tamaños/tiempos del fixture no se presentan como SQL/disco/proveedor reales ni ahorro económico.
- Interpretación B: seguridad50, privacidad50, presupuesto75, cancelación50, incompatible25, negativa deliberada100 y contexto50 explican sus400 negativas;775/775 expectativas. Finalización375/775 no es precisión.
- Infra: un PostgreSQL18 cacheado propio, tmpfs/RAM512MiB y1CPU, y un puente loopback, creados/retirados y verificados. Cero imágenes construidas, volúmenes/redes nuevos o Storage/OCR/ERP duplicados. Reserva liberada; M06 tomó después la ventana pesada y no se usó su laboratorio. Vite/Chromium cerrados; contenedores propios remanentes verificados0.
- Limpieza bloqueada: revisión automática rechazó borrar caché Vite y nueve logs/PNG/output propios, motivo «blocked by policy». No se borraron ni se probó otra vía. Permanecen53,101,987 bytes lógicos de cache y105,490 de intermedios en el registro privado Git; no son evidencia necesaria. Cinco JSON finales18577 bytes conservados por reproducibilidad. Implementación entregada; cierre administrativo pendiente de limpieza manual/autorizada.
- Espacio: inicio general C398,285,242,368 D350,462,898,176 bytes; antes del laboratorio C403,280,269,312 D350,462,746,624; después C403,319,472,128 D350,462,705,664. Variaciones incluyen otras sesiones, no espacio recuperado atribuible a C. Ningún VHDX compactado.
- Espacio observado final: C403,263,373,312 D350,405,791,744 bytes; no equivale a bytes exclusivos consumidos/liberados por esta sesión.
- Git: main/base113b856da, sin ramas/worktrees/clones/push/PR/publicación/despliegue. Cambios MCP/intelligence/M06, lock y Bump preservados. No configuración efectiva, DB compartida, Prisma schema ni migración modificados.
- Pendientes: login/UI/SQL juntos y concurrencia/quotas finales en ventana coordinada; frescura/cache de autorización y updatedAt del dominio. Archivos/evidencia avanzada, >20k, campos personalizados y escritura siguen fuera del alcance.

MI01-D: distinguir fallo de modelo de estado del conjunto (complete/partial/stale/expired/revoked), conservando contratos A/B/C. MI02 consumirá validateSelection bajo autorización/confirmación/transacción; nunca reejecutar una consulta dinámica para ampliar el lote aprobado. No iniciar otra fase automáticamente.

## Cierre de MI01-B — 2026-12-13

**Implementada localmente. APTO PARA MI01-C CON CONDICIONES.** MI01 completa sigue pendiente. Leer [15](15-MI01B-SPEC.md), [16](16-ENTERPRISE-JOURNEYS.md), [17](17-MI01B-REPORT.md) y [18](18-MI01B-TEST-MATRIX.md). Los cierres A/MI00 siguientes son históricos.

- Commits propios: `c3ef0e22c` roadmap/journeys, `49b117b00` capacidades/selección/política, `8546ef6b0` recuperación/contexto/guardas, `1ab8b503d` matriz/pruebas/evidencia. El commit documental que incorpora este cierre se identifica con `git log --oneline -- docs/mirai-3/17-MI01B-REPORT.md`.
- Verificación: **426/426**, 52 archivos, sin omitidas, 24 fuentes estables; **64 pruebas nuevas**. ESLint dirigido, diff-check y enlaces locales aprobados. Privacidad final: **9,704 archivos revisados, cero hallazgos** con documentación/evidencia propia staged. Hashes finales sin deriva.
- Comparación: 31 escenarios pareados ×25 =775 operaciones por versión, todas sintéticas. Completadas A325/B375, recuperadas A150/B200, anticipadas B25, envíos A750/B800. 100 llamadas de cuatro cohortes evitadas, pero 50 envíos netos adicionales por recuperación. Sin ahorro financiero acreditado. Tiempos locales puros y máximos teóricos en evidencia; no producción.
- Compatibilidad: profiles/pins preservados; adaptive opt-in no levanta límites explícitos ni acumulado. Recovery de contexto una vez por operación; 413/invalid/cancelación/texto parcial no escalan. Custom desconocido y expansión externa con historial sin procedencia se tratan conservadoramente. PFM mantiene prueba inicial y validación heredadas.
- Git: main, sin push/PR/publicación/despliegue. Base `8614e92d5`; cambios ajenos sobre MCP/intelligence/POS/lock preservados, no incluidos. Cierre exige cero cambios propios pendientes, no árbol global limpio.
- Recursos: ningún servicio, DB compartida, laboratorio, Docker, imagen, contenedor, red, volumen, dependencia ni migración iniciados/creados. Solo Node de pruebas/perfilado, finalizados. Baseline Git en memoria; sin árboles/dependencias duplicados. Logs privados intermedios propios eliminados al cierre; fuentes/evidencia final acotadas conservadas por reproducibilidad. Los dos JSON finales suman 47,770 bytes; ninguna capa Docker compartida ni VHDX alterado.
- Pendientes: configuración efectiva y despliegue autorizado, catálogos/capacidades/precios reales, metadatos locales, procedencia de historial antiguo, frescura/cache de autorización, UI/SSE/DB/Storage coordinados y certificación MI01-E. No iniciar C/D/E/MI02 sin solicitud.

Para MI01-C: revisar Git y sesiones, comprobar hashes de B, diseñar ResultSet mínimo con selección estable/revisiones/TTL/ACL/paginación y conservación completa de resultados. «Todos estos» nunca amplía la selección al reejecutar una consulta. No usar mocks de escritura de B como evidencia de CRUD implementado.

## Cierre de MI01-A — 2026-12-12

**Implementada localmente. APTO PARA MI01-B CON CONDICIONES.** No MI01 completa. Leer [especificación](13-MI01A-SPEC.md) e [informe](14-MI01A-REPORT.md) antes del siguiente trabajo; la sección posterior conserva el cierre histórico MI00.

- Commits funcionales: `443bff834`, 22 archivos propios, y `30d82124e`, precisión de la reserva efectiva de salida en errores/visión. Otro commit separado incorpora scripts de perfilado/verificación, documentación y evidencia de MI01-A; identificar con `git log --oneline -- docs/mirai-3/14-MI01A-REPORT.md`.
- Verificación: 362/362 pruebas en 50 archivos, sin omitidas, 17 hashes de fuente estables. ESLint dirigido y diff-check aprobados. Privacidad final: 9,665 archivos revisados, cero hallazgos con documentación y evidencias staged.
- Mediciones: 20 escenarios × 25 repeticiones, con proveedores simulados; 275 operaciones completadas y 225 detenidas deliberadamente. Cinco rondas con instrucciones duplicadas completan tras compactación exacta, sin subir 12k. No se probaron preguntas empresariales reales ni se atribuye ahorro económico.
- Recursos: ningún servicio, DB, Docker, imagen, contenedor, red, volumen, instalación, PDF ni laboratorio creados. Procesos Node de pruebas/perfilado finalizados; solo fuentes y evidencia final pequeña se conservan. Ningún temporal privado que eliminar.
- Git: main, sin push/PR/despliegue; manifests/lock, MCP/archivos y artefactos de otras sesiones conservados. No incluirlos al continuar. El registro privado de sesión se marca cerrado al terminar.
- Pendientes: capacidad de modelos desconocidos, configuración efectiva, entorno real coordinado, clasificación de texto antiguo sin procedencia y resultados/handles avanzados. El siguiente alcance es MI01-B; no iniciar C/D/MI02 automáticamente.

Para retomar: revisar Git/registros de sesiones, ejecutar verify sin --write para conservar evidencia, revisar cambios respecto a los hashes MI01-A y diseñar alternativas mediante evaluateAdmission. El inventario de hashes MI00 es histórico y ahora debe detectar diferencias: no regenerarlo como si no se hubiera modificado el runtime.

## Cierre histórico de MI00

Fecha: 2026-12-12. Estado de entrega: **APTO PARA MI01 CON CONDICIONES**. MI00 deja auditoría estática y laboratorio Node completos para el alcance ejecutable; no certifica el entorno productivo. No se implementó ninguna fase funcional posterior.

## Completado

- Se leyó solicitud completa/AGENTS y se inspeccionó Git antes de editar. Main conservado; sin ramas/worktrees/clones/PR/push.
- Se registró sesión privada `codex-mirai3-mi00` y se respetó la reserva activa sobre MCP/intelligence; solo documentación y scripts nuevos propios.
- Se trazaron ocho recorridos UI → rutas/servicios → DB/proveedor → respuesta, con Mermaid y distinción cliente/servidor.
- Se caracterizaron límites, overrides, error/context fallback, capacidades custom, circuitos, cancelación y costo con proveedores simulados.
- Se evaluaron 120 expresiones; se persistieron oráculos, planes, catálogo sintético y métricas con denominadores y limitaciones.
- Se instanciaron registros reales: 71 tools, 21 módulos adaptadores, 17 módulos MirAI, 309 filas de matriz por modo/operación.
- Se reprodujeron seis páginas/229 candidatos de factura real mediante lector Home; no se conservó contenido privado. Se generó y consumió fixture PDF equivalente en memoria.
- Se documentaron capacidades OCR/batch/reconcile existentes, arquitectura objetivo, backlog, roadmap y gates futuros.
- Se ejecutaron 24 diagnósticos y 82 pruebas dirigidas existentes, todos aprobados. Privacy final: 9,638 archivos, cero hallazgos con los archivos propios de documentación staged. Los 13 documentos tienen enlaces locales válidos; los hashes de las 63 fuentes seguían iguales al cierre.
- Se capturaron hashes/anclas de 63 fuentes en `evidence/sources.json`; comprobar deriva antes de continuar.

## Commits y Git

| Bloque propio | Commit |
|---|---|
| Diagnósticos, corpus y generadores | `aecb12b69` — test(mirai): add MI00 reproducible audit diagnostics |
| Documentación y evidencia MI00 | Commit de documentación que incorpora este archivo; consultar `git log --oneline -- docs/mirai-3` |

Cambios ajenos iniciales: lockfile y artefactos Bump. Durante sesión aparecieron modificaciones en MCP/intelligence, files-service y harness de readiness, más un test sin seguimiento. No se alteraron ni incluyeron. El repositorio no se declara limpio globalmente; el cierre exige que no queden cambios propios sin commit.

## Pendientes que no se acreditan

**PENDIENTE DE VERIFICACIÓN**: estado efectivo SQL de proveedores/empresa, saldo, políticas vigentes del proceso, catálogos reales, extensiones/índices de DB, worker/Storage/OCR activos, cobertura histórica, verdad terreno empresarial y ruta UI autenticada. La factura queda pendiente de anotación visual/serie-producto y prueba conversacional completa. Ver [gates](09-ACCEPTANCE-TESTS.md).

No se usaron recursos compartidos para demostrar funcionamiento operativo. Hay una sesión MCP activa que debe coordinarse antes de modificar sus componentes o iniciar infraestructura. El archivo runtime de MCP fue fotografiado mediante hash como fuente local; si su sesión cambia el código, el check debe fallar hasta revisar la deriva, no regenerar evidencia para ocultarla.

## Recursos y retención

| Recurso | Creado / reutilizado / retirado / conservado |
|---|---|
| Servicios/API/workers/servidores | Ninguno iniciado o reutilizado como servicio por MI00 |
| Docker: imágenes, contenedores, redes, volúmenes | Ninguno construido, creado, usado ni eliminado por MI00 |
| Dependencias | Reutilizadas las instaladas; ninguna instalación ni duplicación |
| PDF sintético | Generado en memoria, liberado al salir Node; fuente del fixture conservada en test |
| PDF privado | Original leído sin cambio; sigue en ubicación del propietario, no se copia ni se incorpora a Git |
| Evidencia final | JSON, TAP, matriz Markdown y fuentes con hashes; menos de 1MiB junto a docs/scripts al cierre; conservar por reproducibilidad |
| Temporales desechables | Ningún archivo de laboratorio creado; hilos PDF del proceso terminaron; no quedaron procesos auxiliares propios |
| Registro de sesión | Pequeño archivo en .git, marcado cerrado al terminar, no versionado |

No hubo operaciones pesadas. Medición preventiva inicial: C libre 410,571,874,304 bytes; D 350,502,350,848 bytes. Variaciones posteriores pertenecen también a otras sesiones: no se atribuyen a esta tarea como espacio liberado. No se compactó VHDX ni se limpió Docker/WSL.

## Siguiente sesión: MI01

Leer en orden 00, 03, 07, 09 y 12; ejecutar `sources.mjs --check`; revisar Git y registros de sesiones; reproducir diagnóstico. Coordinar la propiedad de archivos reservados antes de editar. Implementar únicamente el lote MI01 de [informe ejecutivo](12-EXECUTIVE-REPORT.md), con guardas de privacidad/costo y pruebas simuladas antes de pedir una ventana de integración. No regenerar matriz/benchmarks automáticamente como si las cifras anteriores siguieran vigentes.

- 2026-12-13 MI02-A1 PARTIAL: contract, adapter, discovery API, 7 tests, scale measurement done; PG lab, wiring, parity matrix pending (see 35-MI02A1-CAPABILITY-DISCOVERY.md).

- 2026-12-13 MI02-A1 closure: PG lab BLOCKED (no Docker); context builder, Home declarations, ResultSet actions, matrix/scale/scenario generators done; see 36-MI02A1-CLOSURE-REPORT.md.

- 2026-12-13 MI02-A1 final closure: entity coverage, indexed discovery, accuracy/perf labs; verdict PARTIAL (SQL gate pending), A2 ready with conditions (38).

- 2026-12-13 MI02-A2 PARTIAL: code + tests with doubles; PG and real-service runs pending (39-MI02A2-READ-INTEGRATION-REPORT.md).

- 2026-12-13 MI02-A3: laboratorio PostgreSQL real ejecutado (a3-real.mjs); 7 lecturas reales, aislamiento y revocacion verificados; PARCIAL. Ver 40-MI02A3-REAL-VALIDATION-REPORT.md.

- 2026-12-14 MI02-B/C: propuestas de MirAI abiertas en Home tras MIRAI_UNIVERSAL_WRITES con 6 acciones verificadas; 4 turnos + controles en PostgreSQL real; PARCIAL. Ver 41-MI02BC-ACTIONS-REPORT.md.

- 2026-12-14 MI02-D: bulk_update de Inventarios + campo personalizado + conciliacion de executing; PG real y navegador desktop/movil; PARCIAL. Ver 42-MI02D-BULK-REPORT.md.

- 2026-12-14 MI02-E: candidato de piloto 935624a82, PG real + navegador desktop/movil; APTO CON CONDICIONES. Ver 43-MI02E-PILOT-CANDIDATE.md.

- 2026-12-14 Pilot release: NO APTO PARA PILOTO (certificacion real incompleta). Ver 44-PILOT-RELEASE-REPORT.md.
