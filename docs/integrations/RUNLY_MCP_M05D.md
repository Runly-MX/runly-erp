# Runly MCP M05-D — piloto y conexión real

Estado al 2026-12-13: preparación local en curso; **piloto y ChatGPT NO CERTIFICADOS**. E2E y datos sintéticos autorizados. No hubo actualización remota ni modificación de Runly Aero. No se declara MCP 2.0 terminado.

Candidato local revisable: `7e7e3265e1c9d4e93d3e862f8abe37b3700ba9b6`. No publicado; CI exacta de este candidato **NO EJECUTADA**. [Evidencia de cierre, checkpoints y recursos](RUNLY_MCP_M05D_VERIFICATION.json).

## D01 — candidato y CI

Al comenzar, main local y remoto coincidían en `8614e92d52a4a27939e79ddd243e439678ef7fd6`; el código M05-C `5a4a736f47bdd88566e98588a5031bb9b9c843f3` era ancestro. Se consultaron completos los documentos y JSON de M05-C. Sus 201 pruebas, aceptación 165/300 y formatos/Storage/OCR son evidencia histórica reutilizada; no se volvieron a ejecutar ni se atribuyen a esta fase.

CI exacta del main publicado: [Security Suites](https://github.com/Runly-MX/runly-erp/actions/runs/49113180448) PASS (disposable-stack omitido), políticas UUID/schema PASS y [Quality Gates](https://github.com/Runly-MX/runly-erp/actions/runs/49113180456) FAIL. El fallo fue el fetch directo de InventoryDeregistrationsScreen, aunque ya enviaba header de empresa. Se sustituyó por el transporte existente companyFetch, que también revalida empresa después de leer el cuerpo; el gate local pasa. Este arreglo nuevo no tiene CI remota mientras no se publique expresamente el candidato.

Se preservan el delta ajeno de Immer del lockfile y el artefacto Bump eliminado. MirAI MI01-B trabaja simultáneamente sin tocar MCP/Files/dependencias; sus cambios y commits no se incluyen por staging accidental ni se certifican aquí. Construir únicamente un archivo del SHA revisado, nunca el working tree mezclado. Los commits y el candidato de cierre se registran en la evidencia final de esta fase.

El propietario identificó su acceso directo de terminal. Se resolvió su perfil y se intentó SSH de solo lectura, pero la autenticación no interactiva fue rechazada. **Digest anterior, configuración efectiva, migraciones, salud autenticada de Storage/worker y reversión del despliegue siguen sin comprobarse**. No se infieren a partir del checkout local ni del health HTTP anterior. Los destinos operativos están fuera de Git.

Sondeo HTTPS repetido en esta fase: metadata OAuth JSON 200 con resource e issuer del piloto y `/mcp` JSON 401 sin bearer. `/health` y `/api/health` devolvieron HTML de la SPA con 200: **no constituyen health de API**. No se usó ese 200 para certificar dependencias, revisión desplegada ni worker.

Diagnóstico del propietario: desde su terminal autenticada, identificar los contenedores API/Storage/content-worker con `docker ps`. En una terminal local, configurar privadamente `RUNLY_PILOT_SSH_HOST`, `RUNLY_PILOT_API_CONTAINER`, `RUNLY_PILOT_STORAGE_CONTAINER` y `RUNLY_PILOT_CONTENT_CONTAINER`; ejecutar `node scripts/collect-mcp-pilot-state.mjs`. El script usa SSH interactivo sin recibir contraseñas como argumentos y guarda un informe **privado** bajo `.git/agent-sessions`; consulta inspect, digests/etiqueta de fuente y migraciones/E2E en transacción READ ONLY. Revisar también heartbeat reciente y políticas efectivas de la empresa mediante la administración de Content Intelligence; una tabla existente no prueba un worker operativo. No pegar env completos ni credenciales al chat.

## D02 — seguridad específica

Se reutiliza el inventario M05-C (0 críticas, 22 altas, 5 moderadas, 1 baja); no es un nuevo audit ni un escaneo de la imagen remota. [Análisis reproducible de dependencias](RUNLY_MCP_M05D_DEPENDENCIES.json): `node scripts/check-mcp-pilot-reachability.mjs 8614e92d52a4a27939e79ddd243e439678ef7fd6`. Recorre los snapshots del lockfile **commiteado**, aliases incluidos, y las raíces reales de runtime-deps del Dockerfile API (root/API/worker), incluidas opcionales: 1,007 snapshots.

| Residual | Ruta y condición revisadas | Dictamen acotado |
| --- | --- | --- |
| Fabric, image-size/pptxgenjs, KaTeX | No forman parte de esa clausura runtime API; sí siguen en el conjunto Desktop/build. No son el decoder OCR. | No bloquean por sí solos el MCP API acotado; no certifica Studio/web ni su build |
| tar | Las 19 entradas residuales del informe no aparecen en esa clausura runtime; ruta Canvas/node-pre-gyp en instalación Desktop | El instalador sigue pendiente; no aceptar sus riesgos para producción por ser build |
| uuid 8/9 | Incluido vía ExcelJS/Firebase. El [advisory](https://github.com/advisories/GHSA-w5hq-g745-h8pq) afecta v3/v5/v6 con buffer proporcionado. ExcelJS usa v4 sin buffer externo; los identificadores importados no se pasan como opciones RNG. | No se identificó esa ruta vulnerable desde el intake acotado; sigue incluido, no se marca corregido |
| deepmerge-ts | Incluido por Prisma config; el [advisory](https://github.com/advisories/GHSA-ggr8-5vv4-36mx) exige grafos recursivos. Los archivos JSON/XML entran al parser aislado, no a la configuración Prisma ni a imports de código. | No se identificó ruta desde adjuntos; no admitir configuraciones ejecutables del cliente |
| glob | Incluido vía ExcelJS/archiver. El [advisory](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) requiere ignore absoluto y root/cwd con llaves. XLSX intake usa bytes en memoria; no glob de rutas aportadas por el adjunto. | No se identificó esa ruta en la prueba; una exportación de directorios/configuración distinta requiere revisión |

Los nombres de módulos no deciden la clasificación: se revisó la receta de imagen y las condiciones de uso. Autenticación/OAuth, scopes, ACL, SSRF/downloader, parser aislado sin secretos, presupuesto 128MiB/15s y límites de Files se conservan. La suite HTTP dirigida volvió a verificar revocación y fuentes retenidas. El nuevo cambio de ejecución necesita actualizar también module-engine del artefacto, no solo cambiar un descriptor MCP.

**Seguridad del código para piloto sintético acotado: APTO CON LIMITACIONES. Seguridad del piloto desplegado: NO CERTIFICADO**, por falta de digest/inspección/escaneo de ese artefacto y servicios compartidos. No exponer una imagen no comprobada ni usar la clasificación estática para aprobar todos los módulos. Producción permanece NO APTO.

## D03 — actualización y reversión

Antes del cambio remoto, presentar SHA congelado y CI exacta, digests anteriores de API/worker/web que realmente se reemplazarían, configuración privada anterior, migraciones aplicadas, gate de seguridad del artefacto y presupuesto/ventana de servicios. Obtener autorización para ese cambio concreto. No hay autorización implícita para push, producción ni reemplazar Runly Aero.

La actualización, si es necesaria, usará artefacto reproducible desde ese SHA y registrará su digest. Consultar primero digest y catálogo autenticado: si el servidor ya expone el candidato requerido, puede bastar refrescar la conexión, sin despliegue. No hay migración empresarial nueva en M05-D/P0: se reutiliza mcp_state; comprobar primero las migraciones existentes del piloto. Nunca ejecutar los bootstrap/drop de pruebas sobre la base compartida. Restringir consentimiento, usuarios y datos a E2E; mantener Files/Storage privados y worker reciente. Aplicar el [procedimiento anterior](RUNLY_MCP_M05C_PILOT.md) solo tras sustituir los datos desconocidos por evidencia real.

Reversión: restaurar los digests y configuración **previamente capturados** de los servicios propios actualizados; conservar DB/Storage/migraciones aditivas y tombstones de operaciones. Detener nuevas operaciones antes de revertir: una versión anterior que desconoce los claims durables no debe recibir ni reintentar escrituras ambiguas. Revocar solo la conexión de prueba, conservar sus recibos para reconciliación y restaurar políticas E2E modificadas. Verificar health, OAuth/401, lectura autorizada y conexión anterior. Hoy no puede afirmarse reversión funcional del piloto porque su artefacto anterior sigue desconocido.

## Conexión independiente en ChatGPT

Fuentes consultadas el 2026-12-13: [configurar servidor MCP](https://developers.openai.com/api/docs/guides/custom-mcp-server), [permisos y experiencia actual/legacy](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt), [fileParams](https://developers.openai.com/plugins/reference). La UI depende de la cuenta y sus políticas.

1. En ChatGPT web abrir **Plugins → + → Add custom MCP server**. Nombre **Runly MCP Piloto E2E**. En cuentas legacy: **Settings/Workspace settings → Apps → Create → Scan Tools**. Permiso de creación MCP; en espacios administrados puede requerirse owner/admin o RBAC autorizado. No publicar para todo el espacio durante la prueba.
2. Server URL: usar la URL HTTPS `/mcp` indicada por el propietario y guardada en la ficha privada del piloto. El ejemplo público es `https://pilot.example/mcp`; no introducirlo como destino real. Transporte streaming HTTP, **OAuth**; no elegir acceso anónimo. DCR si la consola lo ofrece; no inventar un client ID/secret. Resource = endpoint `/mcp`, issuer = su origen HTTPS, metadata en `/.well-known/oauth-protected-resource/mcp` y `/.well-known/oauth-authorization-server`.
3. Completar el login/consentimiento personalmente en Runly y seleccionar solo E2E. Scopes mínimos para análisis: `runly:read files:read`; añadir `files:write inventory:read inventory:write` solo para las pruebas de importación/vinculación nativa. Sin core:write ni otros dominios. La aprobación de propuestas sigue siendo web y explícita.
4. Revisar schemas/allowlist. Deben aparecer **runly_intelligence_query**, **runly_intelligence_run**, **runly_files_prepare**, **runly_files_commit**. Las anteriores **runly_files_import_prepare** y **runly_files_import_commit** deben permanecer. El catálogo del candidato conserva 71 herramientas; los permisos pueden filtrar su uso efectivo. Corrección del ejemplo anterior de M05-C: las dos herramientas de importación no son las dos nuevas de Files.
5. En las herramientas con transferencia, verificar argumento superior `files` y `_meta["openai/fileParams"] = ["files"]`, con objetos `download_url`, `file_id` y opcionales `file_name`, `mime_type`. fileParams no garantiza soporte de cada formato en una cuenta. No proporcionar rutas locales ni URLs arbitrarias para sortear SSRF.
6. En detalles de **la conexión de prueba**, refrescar herramientas. En administración workspace, revisar **Use dynamic tools**: activado descubre por conexión; desactivado usa catálogo compartido que el administrador debe refrescar. Si persiste caché, reconectar solo esta prueba y abrir conversación nueva, seleccionarla mediante `@`. Editar plugin.json no actualiza una App administrada.
7. Ejecutar el [kit y los 16 prompts](RUNLY_MCP_M05D_ACCEPTANCE.md). Verificar actividad MCP; no contar análisis local de ChatGPT. Al terminar, desconectar esa prueba y revocar su grant desde Runly; comprobar rechazo posterior. No desinstalar ni reconectar Runly Aero.

Diagnóstico actual: el catálogo disponible de Runly Aero sigue en 67 herramientas; las cuatro nuevas no están expuestas aquí. Plugin Management confirmó files:read/write ya consentidos y permiso particular Allow all actions. Cambiar permisos generales no corrige el catálogo y no se hizo. Las herramientas de administración disponibles permiten consultar permisos, pero no modificar el servidor o schemas de esa App. La creación/refresco del piloto requiere intervención del propietario; no se solicitaron contraseñas, cookies ni tokens.

## D05–D07 y cierre

Kit descargable y criterios: [aceptación](RUNLY_MCP_M05D_ACCEPTANCE.md). Sus originales pasaron los parsers aislados reales, con hashes y ceros iniciales. Ninguno de los 16 pasos comerciales se presenta como ejecutado. Claude continúa independiente y NO CERTIFICADO.

D06 añade evidenceQuality y una política explícita en summary/differences/evidence: literal OCR, candidato aproximado, corroboración por hashes distintos conocidos, ausencia solo en fuentes procesadas y cobertura incompleta. La verificación visual siempre se declara no realizada y la física falsa; no existe una herramienta nueva que certifique una inspección. El motor existente ya consulta el canal codes; no se agregó otro lector QR/barcode. Duplicados SHA no corroboran independientemente.

Línea B y límites técnicos: [M06-P0](RUNLY_MCP_M06_P0.md). La preparación local puede continuar aunque la cuenta o SSH requieran intervención; ninguna de esas limitaciones autoriza un despliegue sin digest/CI/reversión comprobados.

Verificación de cierre: 49/49 pruebas dirigidas (runtime, contratos, transporte HTTP/SDK, evidencia, kit y empresa), 5/5 PostgreSQL sin skips, ESLint propio y gate de empresa PASS. Privacidad/secretos PASS tras revisar un hash público adicional de evidencia MirAI con excepción de línea exacta y comprobación contra el fuente; el test adversarial Gitleaks sigue pasando. No hubo nuevo audit global, reconstrucción de plataforma ni repetición de OCR 165/300. La clasificación de dependencias se reutiliza porque los manifests, lockfile commiteado y Dockerfiles de runtime no cambiaron entre el baseline y el candidato.
