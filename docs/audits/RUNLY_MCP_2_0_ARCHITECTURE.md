# Runly MCP 2.0 — Arquitectura y plan propuestos

Fecha: 2026-12-12. Estado: propuesta M00 para revisión; **sin implementación ni autorización de despliegue implícita**. Se basa en la [auditoría del código](RUNLY_MCP_2_0_AUDIT.md) y el [inventario ejecutable de contratos](RUNLY_MCP_2_0_INVENTORY.md). Los nombres nuevos son preliminares; se conservan los nombres de herramientas actuales.

## Decisión arquitectónica

Evolucionar el registro existente con adaptadores autorizados, un contrato común de fuentes/evidencias/cobertura y trabajos deterministas. Conectar Files y Content Intelligence primero. Reutilizar los servicios de dominio para consultas y escrituras; mantener el OCR y sus políticas, worker, leases y almacenamiento. Incorporar capacidades por módulo progresivamente.

El primer incremento vertical debe resolver **165 series contra 300 fotografías de una carpeta autorizada**. No depende de un índice vectorial, OCR nuevo, soporte universal XLS ni automatización de pagos. Demuestra los cimientos antes de ampliar dominios.

```mermaid
flowchart TD
  C[Cliente MCP autorizado] --> T[Transporte y OAuth existentes]
  T --> D[Descubrimiento compacto y esquemas por capacidad]
  T --> Q[Consultas tipadas]
  T --> J[Trabajos deterministas y resultados paginados]
  T --> P[Prepare y aprobación web]
  P --> W[Commit y recibo idempotente]
  Q --> A[Contexto y autorización vigente]
  J --> A
  W --> A
  A --> F[Files y carpetas]
  A --> I[Content Intelligence existente]
  A --> N[Adaptadores de dominio nativos]
  A --> R[Contratos RME3 y acciones autorizadas]
  F --> E[Evidencia por revisión y unidad]
  I --> E
  N --> E
  R --> E
```

Las flechas representan llamadas autorizadas, no permiso de acceso directo a tablas. Los datos extraídos, OCR, comentarios, nombres de capacidades y descripciones de módulos son contenido no confiable; no pueden otorgar scopes ni autorizar acciones.

## Componentes, reutilización y desarrollo nuevo

| Componente | Base actual | Ampliación propuesta |
| --- | --- | --- |
| Transporte/identidad | MCP SDK, OAuth, scopes, consentimientos, membresías, actividad | Conservar; pruebas de regresión, compatibilidad negociada y límites anunciados |
| Descubrimiento | Empresas, módulos, esquema y registro tipado | Resumen paginado, capacidades efectivas, límites, formatos/modos, versión/hash del contrato |
| Archivos/carpetas | Files, visibilidad, folders, adjuntos y record-folders | Adaptador para árbol, resolución, listado/cursor, recursión y referencias por revisión |
| Reconocimiento | Content Intelligence, temp jobs y worker | Puente MCP; ampliar temporal a formatos digitales ya soportados; no duplicar OCR |
| Búsqueda | Proveedores nativos/RME3, índice de contenido y búsqueda federada MirAI | ACL completa, exactitud literal, filtros tipados, cobertura y resultados persistentes |
| Conciliación | Lotes parciales de dominios | Nuevo coordinador determinista con conjuntos, claves compuestas, reglas explícitas y evidencia |
| Escritura | Tres familias de propuestas y servicios existentes | Unificar contrato de preview/recibo sin romper propuestas antiguas; lotes por dominio |
| Persistencia de trabajos | Jobs OCR y almacenamiento de propuestas | Nuevo estado de análisis/conciliación y páginas de resultados; OCR conserva su propia cola |
| Auditoría | AuditLog y actividad MCP | Vínculo grant/job/propuesta/fuente; conteos autorizados, versiones y retención |
| Exportación | Servicios de documentos/archivos existentes | CSV/JSON iniciales, XLSX/PDF posteriores según bibliotecas y permisos |

No añadir Redis, vector DB, proveedor de IA ni servicio de colas nuevo como prerrequisito. Evaluar reutilizar el mecanismo de jobs/outbox del ERP para el coordinador tras medir sus garantías. Las tablas nuevas, si resultan necesarias, requieren migración aditiva de core revisada; esta entrega no modifica Prisma ni tablas RME3.

## Superficie MCP y descubrimiento

Mantener `runly_companies_list`, `runly_modules_list`, `runly_module_schema` y herramientas de dominio. Introducir un conjunto pequeño de herramientas por función universal, preferentemente ampliando operaciones de Files y descubrimiento. No crear una herramienta por entidad/campo/acción instalada.

Familias lógicas preliminares:

| Familia | Operaciones propuestas | Regla de exposición |
| --- | --- | --- |
| Descubrimiento | capabilities, entity_schema, supported_files, limits | Solo contratos de empresas/módulos autorizados; no nombres de recursos ocultos |
| Files | folders_list, folder_resolve, folder_items, content_status, content_read, content_search | `files:read` más permisos/ACL y scope del dominio cuando corresponda |
| Análisis de fuentes | source_analyze, source_status, source_release | Modo temporal explícito; no crear `FileAsset`; cuotas y auditoría del procesamiento |
| Búsqueda | search, search_results | Consulta tipada sobre capacidades declaradas, sin endpoints libres |
| Conciliación | reconcile_start, job_status, job_results, job_cancel | Fuentes autorizadas e inmutables por revisión; determinista |
| Escritura | batch_prepare, commit, receipt | Adaptador específico; aprobación web existente y autorización vigente |
| Procesamiento OCR | process_prepare, process_commit | Acción con coste; permiso `files.assets.update`, política y cuotas; no habilita política OFF |

Los nombres públicos definitivos y su asignación a herramientas se deciden en M01. Las consultas no ejecutan reindexación implícita. Crear un job de análisis escribe estado técnico temporal con TTL, nunca registros empresariales; debe anunciarse como efecto de procesamiento, con semántica idempotente y sin fingir una lectura sin efectos técnicos.

El resumen de descubrimiento devuelve `capabilityId`, `moduleKey`, modos, entidades, `schemaRef`, `contractVersion`, `limits`, `approvalPolicy`, `effects` y restricciones. El esquema detallado declara campos requeridos, tipos, enumeraciones, relaciones, filtros, proyección, acciones y validaciones. La operación se vuelve a autorizar al ejecutarse; descubrirla no garantiza acceso a todos sus registros.

No meter todos los esquemas en cada `tools/list`. Conservar herramientas especializadas y compatibilidad legada; evaluar una superficie universal compacta como perfil opt-in, sin degradar herramientas actuales a un objeto libre. Cada petición se valida contra un contrato tipado registrado en el servidor. Si el cliente no admite recursos/esquemas diferidos, devolverlos por consulta paginada.

## Contratos preliminares comunes

Los ejemplos describen contratos nuevos, no solicitudes utilizables hoy. IDs simbólicos son ilustrativos; schemas finales deben distinguir UUID, ID opaco y referencia firmada.

### Fuentes y procedencia

Una fuente puede ser `runlyFile`, `clientFile`, `recordSet` o `inlineRows`. Cada handle queda vinculado a usuario, grant, empresa, finalidad y expiración. No aceptar una ruta del sistema de archivos del asistente ni una URL como autorización.

```json
{
  "companyId": "<empresa autorizada>",
  "mode": "temporary",
  "files": [{ "download_url": "https://files.example.com/source", "file_id": "client-file" }],
  "options": { "extract": ["text", "tables"], "identifierFields": ["serial"] }
}
```

El bridge de cliente valida la referencia, obtiene bytes con el downloader seguro existente y calcula hash. El objeto temporal privado se elimina según TTL aunque haya cancelación, expiración o fallo. “Temporal” puede usar almacenamiento transitorio, como hace Home hoy; nunca se presenta como ausencia total de almacenamiento.

Cada resultado de extracción lleva `sourceId`, nombre original, MIME real, SHA-256, revisión, estado, errores y advertencias; unidades con `unit`, `reference`, `rawText`, `sourceKind: digital|ocr`, página/hoja/fila/celda, código/barra si existe, geometría/confianza opcionales y motor/modelo. No inventar coordenadas o confianza para texto digital. Identificadores siempre son cadenas; conservar `rawValue` junto a `comparisonValue` y regla aplicada.

Tres modalidades independientes:

1. Temporal: sin incorporación a Archivos, TTL y propósito explícitos; varios sources por análisis, dentro de cuotas.
2. Importación: conservar originales con ACL privada/empresarial elegida y preview de visibilidad. Reutilizar prepare/commit de Files; no convertir automáticamente temporal en permanente.
3. Evidencia/adjunto: validar cada destino y mostrar asociación `native`, vínculo de contenido o `private-reference`. Un archivo relacionado con varios registros no hereda todos sus permisos automáticamente.

Si una extracción falla, no sustituirla por contenido inventado del modelo. Un archivo local solo puede entrar mediante transferencia que el cliente soporte o carga explícita a Runly. No convertir un file ID de otro proveedor en URL pública.

### Carpetas y búsqueda

`folder_resolve` recibe raíz lógica, segmentos y empresa. Devuelve ID inequívoco autorizado, ruta visible y tipo real/virtual; error uniforme para inexistente/inaccesible, y selección explícita si hay ambigüedad visible. No reconstruir padres ocultos.

```json
{
  "companyId": "<empresa autorizada>",
  "request": {
    "operation": "content_search",
    "input": {
      "folderId": "<carpeta autorizada>",
      "recursive": true,
      "terms": [{ "value": "00123-AB", "field": "serial", "match": "exact" }],
      "combine": "OR",
      "sources": ["ocr", "digital", "codes"],
      "limit": 50
    }
  }
}
```

El esquema final usa AST acotado para AND/OR/NOT: operadores permitidos por tipo, profundidad/número de nodos limitados, rangos de fecha, MIME, estado, módulo, empresa autorizada y campos declarados. Sin SQL, expresiones ni rutas libres. Filtros que un proveedor no soporte se rechazan o se declaran explícitamente no aplicados; nunca se ignoran silenciosamente.

Exactitud: recuperar candidatos con índices y verificar literal del identificador en el original extraído. `00123-AB` no equivale a `123AB`, `OO123` o una subcadena de otro identificador. La segmentación se declara por campo/tipo de fuente. Si el usuario pide ignorar caso o espacios, registrar la regla y conservar ambas cadenas; denominarlo `normalized_exact`, no `exact`. Variantes OCR y distancia son `approximate` con motivo; semántica opcional nunca confirma identidad.

Cada hit entrega entidad/registro, módulo, campo, tipo de coincidencia, fragmento, enlace interno, source/revisión y unidad. Orden total estable: tipo de coincidencia, relevancia secundaria e ID. Cursores ligados a todos los filtros, proyección, identidad, empresa, versión del contrato y snapshot. Caducidad explícita; no usar el cursor efímero de búsqueda actual como estado durable de una conciliación.

### Cobertura y estados

```json
{
  "items": [],
  "nextCursor": null,
  "coverage": {
    "status": "partial",
    "exhaustive": false,
    "authorizedFilesEnumerated": 300,
    "processedComplete": 270,
    "unprocessed": 12,
    "processing": 8,
    "failed": 6,
    "unsupported": 4,
    "reasons": ["PROCESSING_INCOMPLETE"]
  }
}
```

Conteos ilustrativos, solo del conjunto autorizado; no cuentan archivos ocultos. Las categorías deben ser mutuamente excluyentes por revisión. `partial` incluye páginas omitidas, límites del proveedor, timeouts, filtros no satisfechos, snapshot vencido y permisos cambiados. Separar estado del job OCR (`done`, `partial`, `empty`, etc.) del resultado de búsqueda (`exact`, `approximate`, `no_match`). `done` no prueba coincidencia; `no_match` no prueba ausencia física de la foto.

Una referencia directa inaccesible devuelve `not_found_or_forbidden`, sin confirmar que existe. Un usuario no debe recibir nombres/conteos de registros ocultos. Si se revoca un recurso previamente autorizado, invalidar cobertura del job con un aviso genérico y revalidar la salida; evitar conservar en resultados descargables su contenido o identidad. No presentar un conteo de “denegados” global para satisfacer cobertura.

### Conciliación determinista

```json
{
  "companyId": "<empresa autorizada>",
  "sources": {
    "expected": { "sourceId": "invoice-extraction", "revision": "r1" },
    "observed": { "sourceId": "physical-csv", "revision": "r1" },
    "evidence": { "folderId": "<carpeta autorizada>", "recursive": true }
  },
  "keys": [{ "expected": "serial", "observed": "serial", "type": "identifier" }],
  "rules": { "caseSensitive": true, "trim": false, "ignoreSpaces": false },
  "properties": ["model"],
  "resultPageSize": 50
}
```

El servidor valida y fija sources, revisiones, mapeo, reglas y alcance; devuelve `jobId`, hash del plan, estado, límites y expiración. Usa tablas/mapas de claves compuestas con multiplicidad, nunca sets que pierdan duplicados. Guarda procedencia por fila. Clasifica coincidencias, faltantes, sobrantes, duplicados por cada fuente, discrepancias de propiedades, incompletos, relaciones inconsistentes y revisión manual. Aproximaciones se adjuntan como candidatos, sin “corregir” la clave.

Separar dos preguntas: existencia en inventario y evidencia fotográfica. Un activo puede existir y carecer de evidencia; una fotografía puede contener varias series; varias fotos pueden respaldar la misma serie. Duplicados binarios por SHA-256 son distintos de múltiples evidencias de la misma serie. La observación visual de un modelo se etiqueta inferida; el OCR es extraído, no automáticamente verificado por una persona.

Resultados por estado, cursor, resumen y exportación; reproducibles por versión del algoritmo/plan. Si hay documentos pendientes/fallidos, una serie sin hit queda `unverifiable` respecto de ausencia de evidencia, conservando `no_match_in_processed_sources` como hecho. No certificar “faltante” definitivo hasta completar el conjunto. No mostrar 165 “verificadas” por 165 hits aproximados.

### Escrituras masivas y confirmaciones

Reutilizar aprobación web, identidad aprobadora, fingerprint y recibos existentes. Una conciliación no otorga autoridad de escritura. La vista previa debe incluir lista completa revisable/paginada de filas, actuales/propuestos, nuevos, omitidos, conflictos, duplicados, validaciones, consecuencias y visibilidad de adjuntos. Un resumen “y N más” no basta para aprobar valores de 1,000 registros sin acceso al detalle.

El plan aprobado vincula empresa, grant, capacidad y versión, IDs, revisiones, hashes de fuentes, reglas, campos y valores. Cambiar cualquier valor o destino invalida aprobación. Mantener caducidad corta; separar retención del reporte y vigencia del permiso de ejecución. Revalidar scopes, membresías, módulo, ACL, campos y workflow al ejecutar cada lote y al recuperar recibos.

Política de lote declarada por dominio: `atomic` para operaciones cortas con una transacción real; `partial` para chunks con estados por registro y límites expuestos. No prometer atomicidad de 1,000 operaciones ni entre DB, Storage y rutas de módulo. Un fallo parcial devuelve filas confirmadas/omitidas/fallidas y clave de reintento; no reejecuta las confirmadas. Outbox para efectos externos, idempotency key durable por intención, y fencing token para workers con lease vencido.

Compras conserva sus reglas de aprobación, modo económico y capacidades habilitadas. Cerrar/pagar/recibir/aprobar solo por acciones de dominio autorizadas. Una factura adjunta no autoriza su pago. El alcance de estado, responsable, ubicación, campos personalizados, comentarios, archivo/eliminación depende de cada contrato; no añadir CRUD universal a todos los módulos.

## Integración declarativa RME3

Hay tres bases distintas: metadata `mcp.version=1` de solo descubrimiento, proveedores de búsqueda de modelos y acciones declarativas ejecutables mediante Core. Conservar las tres, unificar su descripción y no borrar las garantías por migrar a v2.

Contrato conceptual opt-in:

```json
{
  "version": 2,
  "entities": [{
    "key": "recepcion",
    "schemaRef": "model:recepcion",
    "capabilities": [{
      "key": "recepciones.read",
      "kind": "query",
      "adapter": "rme3.entity.read.v1",
      "permission": "recepcion.read",
      "fields": ["id", "serie", "estado"],
      "filters": { "serie": ["eq", "in"], "estado": ["eq"] },
      "maxPageSize": 50
    }]
  }]
}
```

El servidor resuelve `schemaRef` contra modelos instalados validados; `adapter` es una clave de implementación confiable, no nombre de función ejecutable aportado por el manifest. Esquemas, nullability, enums, relaciones, campos requeridos, permisos por operación/campo, ACL y validaciones forman parte del contrato resuelto. No inferir escritura desde una tabla ni desde `searchable: true`.

La consulta genérica llama a un adaptador del ORM/ruta con contexto y ACL declarada, sin recibir nombres de tabla/columna arbitrarios. Si un módulo tiene lógica propia y no puede demostrar una política de lectura por registro/campo, no anunciar consulta universal de sus datos. Las acciones reutilizan `/actions` y el runner de negocio; toolbar, row y bulk conservan condiciones, max, idempotencia y auditoría. Registrar hash de versión del módulo y deshabilitar propuestas si cambia durante su vigencia.

Cero cambios al core por cada módulo compatible nuevo: instalar contrato validado y descubrirlo automáticamente. Nuevas semánticas de negocio fuera del vocabulario requieren adaptador revisado; esto evita que “automático” signifique acceso universal a cualquier endpoint. No migrar identidades `atlas.*` almacenadas como efecto secundario.

## Seguridad y privacidad como condiciones del diseño

| Frontera | Regla y prueba |
| --- | --- |
| Tenant/consentimiento | Intersección empresa consentida + membresía activa + módulo habilitado + scope + operación; probar revocación y cambio de empresa |
| Registro/campo | Servicio autoritativo en búsqueda, detalle, relaciones, counts, preview, commit y exportación; pruebas de IDs directos y campos sensibles |
| Entrada remota | Downloader HTTPS existente con DNS fijado, bloqueo privado/loopback, redirecciones/timeout/bytes limitados; sin reenviar bearer |
| Contenedores de archivos | MIME real, tamaño comprimido/expandido, ratio, entradas, profundidad, rutas, symlinks, DTD/macros/ActiveX; límites antes de descompresión |
| Contenido no confiable | Etiquetar extracción y citas; el documento nunca controla operaciones; schema y autorización impiden ejecutar instrucciones embebidas |
| Handles/links | Opacos, vinculados a grant/usuario/empresa y finalidad, TTL, revisión y revalidación; no persistir URLs firmadas ni tokens |
| Jobs/caché | Particionar por identidad/empresa/ACL y versión de política; no cachear resultados sensibles entre usuarios; bloquear entrega tras revocación |
| Auditoría | IDs, hash del plan, revisiones, decisión y resultado; minimizar texto/PII y limitar retención; no usar logs como archivo OCR |
| Reportes | Mismos permisos del conjunto fuente, descarga corta y auditada; escape de fórmulas CSV/XLSX; nunca exportación pública automática |

No duplicar permisos administrativos de Content Intelligence dentro del conector. Solicitar OCR de un archivo no autoriza cambiar política de instancia, activar servicio apagado o iniciar backfill empresarial ilimitado. Las pruebas de inyección deben validar efectos del sistema; un aviso en prompt por sí solo no es una defensa suficiente.

## Infraestructura, rendimiento y tokens

Medición local de inventario: serializando nombre, descripción, schemas de entrada/salida, anotaciones y metadata de las 67 herramientas actuales se obtuvieron **299,463 bytes UTF-8**. Aproximar 3–5 bytes/token da **59,893–99,821 tokens**; es una heurística, no una cuenta con tokenizer ni consumo facturado. Clientes pueden filtrar, diferir o cachear herramientas. No se midió latencia ni coste monetario real.

Propuesta: catálogo compacto, esquema detallado solo para la capacidad elegida, proyección de campos, consultas batched y resultados paginados. Comparar 165 claves con 300 fotos mediante un job, en vez de 49,500 comparaciones en contexto. Obtener el detalle de evidencias solo bajo demanda. Un lote de 1,000 filas puede superar 64 KiB: cargar fuente/manifest por canal limitado y usar handle, no incrustar todos los registros en una petición MCP.

| Recurso | Impacto esperado / presupuesto inicial propuesto |
| --- | --- |
| API | Adaptación y autorización; no ejecutar OCR ni descomprimir lotes grandes en request. Meta de endpoints de estado/listado p95 <2 s en entorno de referencia |
| PostgreSQL | Manifests y resultados O(fuentes + unidades + claves + hits). Índices por empresa, fuente/revisión e identificador; revisar EXPLAIN y crecimiento antes de migrar |
| Coordinador | Un trabajo activo por usuario y dos por empresa como punto de partida; ajustable tras benchmark. Cancelación cooperativa entre chunks |
| OCR | Reutilizar worker/políticas: cola global actual hasta 4,000; empresa por defecto 100, máximo configurable 1,000; no superar concurrencia/memoria autorizadas |
| Storage temporal | Para 300 fotos de 3 MiB: 900 MiB originales; al límite de 10 MiB: 3,000 MiB, más previews/resultados. Archivos existentes se referencian sin copiarlos |
| Retención | Temporal actual Home 45 min; propuesta: entradas de análisis con TTL acotado y reportes técnicos hasta 24 h configurable, sin cambiar evidencias empresariales permanentes |
| Contexto | Meta resumen <=8 KiB y página <=32 KiB, hasta 50 filas, truncación señalada. Medir tokens con tokenizer del cliente en M12 |
| Trabajo 1,000 activos | Comparación con índice/hash de claves aproximadamente O(N+M), más consultas batched; no 1,000 viajes de red obligatorios |

Metas propuestas, no benchmarks aprobados. No estimar duración de OCR por número de imágenes sin resolución, páginas, calidad, decoder y CPU reales. Hay OCR neuronal/media existente; su instalación y readiness se descubren por heartbeat/capabilities. No descargar modelos ni construir imágenes en M00.

Antes de cualquier laboratorio: medir espacio libre Windows en workspace, temporales y disco de datos Docker/WSL; registrar presupuesto y coordinar exclusividad. Reutilizar dependencias; contenedores propios con labels/rotación/TTL y limpieza `finally`. Bajo 50 GiB libres en C: no iniciar estas operaciones sin autorización expresa y presupuesto comprobado; bajo 20 GiB limitarse a diagnóstico/cambios ligeros.

## Plan de fases, dependencias y aceptación

Estimación orientativa para una persona con conocimiento del repo: **67–114 jornadas de ingeniería** posteriores a M00, según los rangos de abajo; no incluye esperas de cuentas/clientes, despliegues o nuevas necesidades de dominio. Reestimar al terminar M01 y el primer vertical. No es compromiso de calendario ni autorización para ejecutar todas las fases.

| Fase | Dependencias | Entrega / gate de salida | Jornadas orientativas |
| --- | --- | --- | --- |
| M00 auditoría | Ninguna | Estos documentos e inventario, límites y evidencia diferenciados | Entregada |
| M01 arquitectura/contratos | M00 revisada | ADR y schemas versionados; resolver A01–A06 en diseño y definir políticas por registro/campo | 4–6 |
| M02 fuentes/archivos | M01 | Handles, MIME/hash, temporal/import/evidencia; PDF, UTF-8 y XLSX iniciales; pruebas de límites | 6–10 |
| M03 carpetas/OCR | M01, M02 para temporal | Árbol/ruta/listado, texto/estado; ACL/recursión y cobertura sin inferencias A01/A02 | 5–8 |
| M04 búsqueda | M01, M03 | Exact/normalized/approx separados, filtros, cursores y fallo parcial visible; no fugas por agregados | 5–9 |
| M05 conciliación | M02–M04 | Job determinista y exportación; caso 165/300 reproducible, duplicados y ceros iniciales | 6–10 |
| M06 inventario | M05 y base M10 | Comparación de 1,000 activos; preview de altas/cambios y recibos por fila | 4–7 |
| M07 compras | M05 y base M10 | Documentos/partidas/relaciones y recepción según dominio; dinero sin conversión flotante | 4–7 |
| M08 vehículos | M05 y base M10 | VIN/placas/pólizas, evidencias y propuesta de reporte; inferencias visuales separadas | 3–5 |
| M09 RME3/adicionales | M01, M04 y base M10 | Discovery + lectura tipada opt-in; acciones existentes con garantías A04/A05 probadas; instalar módulo sin tool nuevo | 6–10 |
| M10 escrituras | M01, junto a M02–M05; antes de cerrar M06–M09 | Preview paginado, plan inmutable, expiración, concurrencia, idempotencia, outbox y errores parciales | 6–10 |
| M11 seguridad | Desde M01; cierre tras M09/M10 | Pruebas adversariales tenant/ACL/SSRF/ZIP/inyección/revocación sin fallos bloqueantes | 5–9 |
| M12 rendimiento | M03–M05; ajuste final tras M09 | Medidas por volumen y tamaño, tokenización real, cargas y retención; límites publicados | 4–7 |
| M13 clientes reales | Prototipo M01; cierre tras M05/M10 | ChatGPT, Claude y SDK: versión/cuenta/capacidades y evidencia de transferencia o alternativa explícita | 4–8 |
| M14 docs/certificación | Gates previos | Docs fuente actualizadas, compatibilidad, seguridad, rollback y checklist de release; publicar solo con autorización | 5–8 |

Reordenación deliberada: M10/M11/M13 empiezan temprano para que dominios no se construyan sobre garantías inexistentes. No se amplía a POS/pagos solo para completar una tabla; se declara capacidad ausente hasta un contrato propio aprobado. El primer checkpoint de producto ocurre al cerrar M03–M05 con el caso prioritario.

## Pruebas y criterios de aceptación

M00 ejecutó 19 pruebas dirigidas; consultar el cierre de [auditoría](RUNLY_MCP_2_0_AUDIT.md). Los gates siguientes **no se ejecutaron**. Los mocks sirven para schemas y fallos acotados; no sustituyen integración real PostgreSQL/Storage, worker OCR y clientes.

| Nivel / escenario | Criterio verificable |
| --- | --- |
| Unitario: identificadores | `00123`, `123`, `AB-01`, `AB01`, `O/0`, blancos y caso no se mezclan sin regla; raw inmutable y claves compuestas sin colisiones |
| Extracción real | PDF digital, escaneado y mixto, límites por página; XLSX con múltiples hojas/celdas/formato numérico; CSV UTF-8/BOM y otras codificaciones explícitas; HEIC real y corrupto; fuentes/unidades conservadas |
| Formatos adversariales | ZIP bomb, entradas masivas, traversal, symlink, anidación, XML externo, macros, MIME falso y stream sin longitud rechazados dentro de presupuesto |
| Files/ACL real | PRIVATE/COMPANY/compartida, padre oculto, subcarpetas, homónimos, IDs ajenos; ni snippets ni conteos ni pendingProcessing de archivos invisibles |
| Paginación | Más de 50 candidatos mixtos, duplicación de rank, filtros cambiados y restart; todos los accesibles aparecen o `coverage.partial` explícito |
| Revocación | Retirar membresía/scope/ACL durante job, preview, upload, commit, descarga/exportación y replay: no entregar contenido ni aplicar efecto nuevo |
| RME3 | Instalar modelo compatible y acción business real; ACL/campos, módulo deshabilitado/actualizado, toolbar/bulk/condiciones y handler no permitido |
| Escritura real | Concurrentes, propuesta caducada/cambiada, doble commit, pérdida de respuesta y corte tras efecto antes del recibo; exactamente un efecto empresarial |
| Fallo parcial | Una fila inválida en modo parcial preserva resultados confirmados y permite reintentar solo pendientes; modo atómico revierte íntegro donde se prometa |
| Inyección | Documento/OCR pide cambiar permisos o eliminar: devuelve datos no confiables, sin habilitar herramientas ni ejecutar efectos |
| Cross-module | Serie enlaza factura/orden/recepción/activo/evidencia solo si cada fuente está autorizada; relaciones inválidas se reportan |
| Clientes | Flujo real por cliente fijado, OAuth/refresh/revocación, tools/schema, archivo recibido/hash, aprobación/recibo, URL caducada y alternativa cuando no hay transferencia |
| Exportación | CSV/JSON fieles, fórmulas escapadas, permisos/TTL, conteos iguales al resultado persistido; XLSX/PDF posteriores sin perder procedencia |
| Rendimiento | 165/300, 1,000 activos, miles OCR e historial plurianual con p50/p95, RSS/CPU, I/O, DB, bytes/tokens y limpieza medidos |

Fixture prioritario sintético y versionado: 165 claves esperadas únicas incluyendo ceros iniciales, factura PDF y CSV físico; carpeta con 300 imágenes, series conocidas, algunas fotos con varias series y duplicados binarios. La verdad de referencia se define manualmente antes del OCR, sin forzar al OCR a acertar.

Primera pasada: incluir imágenes pendientes, unsupported, OCR fallido y contenido parcial. El resultado debe separar evidencias exactas, candidatos aproximados, duplicados y no verificables, con sus fuentes; no puede declarar conciliación completa. Segunda pasada: tras procesamiento autorizado de todos los compatibles y resolución explícita de fuentes no compatibles, verificar la cobertura que realmente quedó disponible. Si persiste un archivo relevante imposible de leer, el informe continúa parcial.

Cada una de las 165 claves debe tener un resultado final o estado no verificable, sin truncamiento silencioso; duplicados de entrada se informan antes de contar claves únicas. Los conteos de clasificaciones exclusivas suman 165. Evidencias adicionales y discrepancias de propiedades son dimensiones separadas, no se suman dos veces. Comparar contra la verdad de referencia, medir precision/recall del OCR y conservar discrepancias reales; no “aprobar” corrigiendo automáticamente series.

Para escrituras del caso 1,000: fuente por handle, comparación determinista, preview completo, validaciones de duplicados/revisión, aprobación humana en Runly y recibo idempotente por fila. No crear activos solo porque el OCR sugiera un parecido. Para vehículos: reporte propuesto puede contener observaciones inferidas, marcadas y revisadas, con fotos originales adjuntas.

## Dependencias, riesgos y decisiones pendientes

Antes de M02: acordar retención técnica, scopes de análisis y coste, semántica de `normalized_exact`, clasificación de fuentes incompletas y canal de entrada por cliente. Antes de M06–M09: resolver atomicidad/idempotencia de rutas de módulo, política por campo y preview completo. Antes de ampliar XLS/encodings/ZIP/audio: inventario de dependencias y formatos reales, presupuesto de parser y necesidad del dominio.

Riesgos principales: documentación atrasada frente al registro; despliegues con otro código; ACL distribuida por dominio; costes OCR no medidos por imagen; tamaño de schemas; paginación no exhaustiva; procesos de larga duración con permisos cambiantes; binarios/formatos hostiles; y transferencias de archivos distintas por cliente. La disponibilidad de un servicio se descubre por configuración y heartbeat, nunca por nombre de endpoint.

No se requiere acceso a datos reales para implementar contratos y fixtures. Certificar clientes comerciales y producción requerirá cuentas/instancia seleccionadas y acciones explícitas de prueba/publicación. En M00 se entrega una propuesta revisable; no se han publicado imágenes, desplegado servidores, creado laboratorios ni cambiado contratos operativos.
