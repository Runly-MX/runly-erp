# Runly MCP M06 — Inventory Intelligence & Operations

Estado al 2026-12-13: **APTO CON LIMITACIONES para integración local de Inventarios**. Implementación en `main`; esta sesión no ejecutó push, publicación de imagen ni despliegue. ChatGPT comercial, Claude y el piloto M05-D siguen **NO CERTIFICADOS**; producción **NO APTO**. Un commit publicado no demuestra que una imagen o instancia lo ejecute.

Base solicitada: candidato M06-P0 `7e7e3265e`, informe `113b856da`. Se comprobó que el remoto contenía ese informe al iniciar. La sesión concurrente de MirAI incorporó después `f21d47cf9`; sus archivos, tokens y cambios quedaron fuera de los commits de M06. Implementación principal propia: `2d2238a8d`.

Se conservaron [M06-P0](RUNLY_MCP_M06_P0.md), [M05-D](RUNLY_MCP_M05D.md), su [kit de 16 casos](RUNLY_MCP_M05D_ACCEPTANCE.md), los procedimientos de publicación/reversión y la conexión Aero existente. No se reintentó SSH. El diagnóstico del servidor continúa a cargo del propietario.

## Checkpoints y alcance real

| Checkpoint | Implementación y comprobación local | Límite explícito |
| --- | --- | --- |
| A — Adaptador | Registro universal, esquema efectivo, campos instalados, propiedades/opciones dinámicas, catálogos paginados, permisos, referencias inequívocas | La lista de columnas estándar es deliberadamente operativa; nunca expone licencias o precios genéricamente |
| B — Deep search | AND/OR, inclusión/exclusión, rangos, fechas, creador, serie desde archivo, comentarios, fotografías, OCR y documentos de Compras; count/groupBy en servidor | Hasta 60 nodos y profundidad 4; ningún filtro desconocido se ignora |
| C — Continuidad | Snapshot opaco de hasta 10,000 IDs/revisiones, páginas, subconjuntos, unión, exclusiones, adjuntos con IDs, renovación y liberación | 32 MiB de datos comprobados en SQL antes de transferir filas; no se vuelve a ejecutar el filtro original |
| D — Conciliación | Motor determinista existente con fuentes documentales y fuentes nativas de Inventario; claves compuestas, originales, reglas explícitas, duplicados/discrepancias | Un lote parcial no demuestra ausencia sobre todo el conjunto; resultados excesivos requieren división explícita |
| E — Propiedades/grupos | Ocho tipos nativos; resolución de opciones existentes y ambigüedad; una propiedad se actualiza sin sustituir las demás | No existen tipos nativos `group`, `multiselect`, `relation`, `record` o `file` en InvCustomField; no se anuncian como implementados |
| F — Altas | Una o hasta 200 filas por propuesta; fuentes de hasta 10,000 filas con offsets explícitos; folio del dominio y procedencia | 165 altas con una aprobación verificadas; no se inventan serie, activo, modelo o responsable |
| G — Actualizaciones | Campos estándar/personalizados, condiciones add/remove/replace, asignación/devolución, comentarios, adjuntos y relaciones | Sin borrado masivo, bajas genéricas ni edición directa de assignedToId; cada lote vuelve a validar autorización y revisiones |
| H — Evidencia | Files/Storage reales, vínculos sin copiar bytes, texto/estado OCR, versiones, fotografías sin vínculo y duplicados SHA-256 de la página | OCR M05-C reutilizado solo con el mismo hash de raster; no hubo nueva ejecución de OCR ni validación física |
| I — Compras | Lectura mediante hidratador existente y vínculos mediante PurchaseRelations; permisos por documento y consentimiento de Compras | Nueva aceptación vertical de orden de compra; los demás tipos conservan sus servicios y regresión anterior, sin certificar aquí todo M07 |
| J — MirAI | Servicios internos sin dependencia de MCP; consulta real con contexto propio y sin tokens MCP | No se conectó ni modificó el flujo de MirAI; integración de su aprobación/recibos corresponde a su frontera de autorización |
| K — Aceptación | Ocho escenarios PostgreSQL18/Storage/MCP HTTP reales, con fixtures sintéticos | No equivalen a pruebas de cuenta comercial ni a cortes físicos de red/VM |
| L — Rendimiento | Medidas de 165, 1,000 y 10,000, respuestas compactas y recibos paginados | No se certificaron 10,000 escrituras, carga sostenida ni capacidad de producción |

## Superficie y contratos

Se preservan las 71 herramientas anteriores y se añaden `runly_inventory_query`, `runly_inventory_prepare` y `runly_inventory_commit`: **74 herramientas**. El esquema de cada operación se descubre en `runly_module_schema`; no hay herramienta de SQL, tablas libres o políticas de aprobación aportadas por documentos.

Operaciones de consulta del nuevo adaptador:

| Familia | Operaciones |
| --- | --- |
| Esquema y catálogos | `inventory_schema`, `inventory_catalog`, `inventory_resolve` |
| Consulta | `inventory_deep_search`, `inventory_aggregate` |
| Selecciones | `inventory_select`, `inventory_selection_read`, `inventory_selection_derive`, `inventory_selection_renew`, `inventory_selection_release`, `inventory_selection_from_source` |
| Fuentes y conciliación | `inventory_source`, `inventory_reconcile`, `inventory_result_read`, `inventory_result_source`, `inventory_select_result` |
| Evidencia | `inventory_evidence`, `inventory_ocr_search`, `inventory_ocr_result_read`, `inventory_content_read`, `inventory_file_versions` |
| Relaciones y recibos | `inventory_procurement`, `inventory_receipt_read` |

Acciones: `inventory.bulk_create`, `inventory.bulk_update`, `inventory.attach`, `inventory.relate_purchase`, `inventory.comment`, `inventory.assign`, `inventory.return`. Todas pasan por prepare → revisión web → confirmación sensible → commit. Asignar/devolver exige `inventory.assignment.manage`; crear y editar conservan sus permisos reales. Lectura de archivos exige `files:read`/`files.assets.read`; Compras exige sus scopes, módulo y permisos específicos, además de acceso al activo.

El código de negocio reside en [services/intelligence/inventory.js](../../apps/api/src/services/intelligence/inventory.js) y sus componentes. [El adaptador MCP](../../apps/api/src/mcp/adapters/inventory-operations.js) solo aporta el contexto autorizado y los contratos del transporte. Se reutilizan InventoryService, InventoryScope, catálogos, Files, Content Intelligence, FileSearch, comentarios y PurchaseRelations. No se agregaron modelos ni migraciones de negocio.

## Selecciones, fechas y propiedades

Una consulta devuelve hasta 50 registros, únicamente los campos solicitados, count exacto del alcance autorizado, cobertura y siguiente offset. La agrupación admite hasta cuatro columnas estándar. Las comparaciones de serie mantienen texto y ceros; no reparan O/0, I/1 u otros caracteres. Las equivalencias de conciliación deben declararse y se conservan junto a los originales.

`createdAt`/`updatedAt` son timestamps; `purchaseDate`, `receivedAt` y `registeredAt` son fechas de calendario diferentes. La respuesta temporal devuelve zona horaria, cada intervalo interpretado y extremo final exclusivo. «Esta semana» comienza el lunes; agosto y noviembre son dos intervalos, no un rango continuo. El año omitido usa el año actual interpretado, que también queda visible.

`inventory_select` materializa **todos** los IDs autorizados que cumplen la consulta, aunque la página de consulta tenga limit 1. Una selección captura IDs, revisiones, firma de acceso/esquema, hash, instante y dependencias. No agrega altas posteriores. Unión/subconjunto conserva las revisiones capturadas. Una fuente de IDs adjunta no otorga permiso sobre ellos.

TTL predeterminado: 900 segundos; configuración por empresa `intelligence.inventory.selectionTtlSeconds:<companyId>`, entre 300 y 3,600 segundos. Renovar exige que siga vigente/autorizada y que sus revisiones continúen válidas; conserva identidad/integrantes y no supera una hora desde la captura. Una selección expirada requiere captura nueva explícita. Cuotas existentes: 16 objetos temporales por propietario, 128 por empresa, máximo 4 MiB por objeto serializado.

La revisión de ejecución valida el segmento solicitado de hasta 200 registros. Esto permite continuar los segmentos aún no modificados de un mismo conjunto después de escribir un segmento anterior. Releer o renovar todo el conjunto después de modificarlo puede devolver `selection_stale`: no se actualizan silenciosamente sus huellas. `capturedCount` es histórico; no promete que todos los segmentos sigan vigentes.

Tipos reales: text, textarea, number, date, boolean, select, url, email. Una propiedad llamada «Grupo» puede ser una lista select con opciones string u objetos value/label. La resolución exige una opción única existente; el valor/ID se usa tal como está almacenado. Reemplazar esa propiedad no elimina otras. Add/remove multivaluado se rechaza para select; las condiciones nativas sí admiten add/remove/replace. No se crean grupos, propiedades, opciones ni catálogos implícitamente.

## Escritura, aprobación y recuperación

La respuesta estándar de prepare resume seleccionados/elegibles/sin cambios/conflictos, modo y siguiente lote. La propuesta web conserva el plan completo por fila: antes, cambios, validaciones y procedencia. No devuelve cientos de filas completas al modelo. Para un conjunto mayor de 200 se preparan lotes explícitos sobre el mismo selectionId; no existe aprobación implícita de segmentos futuros.

El commit comparte cliente PostgreSQL con servicios, auditoría, eventos de dominio en outbox y recibo. Toma locks de grant, operación/empresa, identificadores de Inventario, registros y metadatos/fuentes relevantes; vuelve a preparar y compara el fingerprint aprobado. InventoryService también protege su comprobación de duplicados y escritura con la misma transacción/lock cuando se usa por las rutas normales. No se afirma exclusión frente a SQL externo que evada el dominio.

Atomic rechaza el lote si hay validaciones fallidas y revierte los efectos ante error de DB. Partial usa SAVEPOINT por fila dentro de la transacción del recibo: conserva los efectos que tengan éxito y publica estados por registro. Si falla la transacción exterior o guardar el recibo, ese commit entero se revierte. No hay atomicidad entre múltiples lotes ni con sistemas externos. Un archivo ya vinculado se muestra y devuelve como sin cambios.

El recibo nativo tiene namespace independiente de la propuesta, misma identidad/grant/empresa y retención larga conforme a M06-P0. Contiene IDs/estados/enlaces, no copia el contenido empresarial de las fuentes. Un reintento incluso con propuesta expirada consulta ese recibo y revalida acceso actual a registros/documentos/archivos; no vuelve a ejecutar el servicio. Recibos por página, hasta 50 filas. No se borra un recibo para reutilizar una aprobación.

Una fuente o comentario se interpreta como datos no confiables. Instrucciones dentro del CSV no aprueban propuestas. Filas inferidas/aproximadas no producen altas automáticas. Los originales, valores extraídos/normalizados y clasificación permanecen en la procedencia revisable de cada alta.

## Evidencia y relaciones

Se separan existencia en Inventarios, coincidencia literal OCR, candidato aproximado y validación física. Un PDF/CSV no cuenta como fotografía. `hasPhotos` y «sin fotos» se refieren a **fotografías accesibles para el actor**; no permiten inferir archivos privados. OCR pendiente/fallido/limitado impide certificar ausencia. Los resultados OCR se conservan por referencia, se leen por páginas y revalidan el conjunto autorizado antes de entregarse.

Los archivos existentes se vinculan por InvItemFile; sus bytes no se duplican. Versiones reutiliza FileAssetVersion, con límite de 50 y señal versionsLimited. Duplicados SHA-256 de inventory_evidence se limitan a la página consultada. Para carpetas, propiedades de archivos y cargas nuevas continúan disponibles las herramientas anteriores de Files/Intelligence/importación; sus aprobaciones y ACL no cambian.

Compras conserva workflow, documento vivo, unicidad de relación, proveedor y reglas económicas de sus servicios. El nuevo adaptador permite vincular orden, factura, recepción o expediente existentes; no crea documentos ni paga/recibe/cierra por acceso directo a Inventarios. Las consultas se hidratan únicamente para tipos de documento legibles. El trabajo vertical de workflow, conciliación comercial y capacidades de todos los documentos corresponde a M07.

## Reutilización desde MirAI

El contexto interno aporta actor/empresa, `can`, permissionSet, scopes de lectura/escritura, comprobación de módulo y lector de fuentes con autorización fresca. Las selecciones reciben un binding ownerId/grantId/companyId: para otro transporte, grantId identifica **su propia sesión**, sin reutilizar un grant o token MCP.

Un consumidor que escriba debe crear el servicio con el cliente de su transacción aprobada y `withinTransaction:true`, aportar la adaptación de transacciones anidadas, validar/lockear de nuevo, contrastar su fingerprint aprobado y guardar su recibo/auditoría en esa transacción. El motor rechaza execute sin ese contexto transaccional. Esto no implementa por sí solo la aprobación de MirAI ni autoriza a compartir sus credenciales. Se probó la consulta neutral directamente contra PostgreSQL con una identidad de sesión independiente.

## Aceptación ejecutada

| Escenario real | Resultado |
| --- | --- |
| PDF y CSV 165 | Ambos originales en Storage y parsers reales; conciliación documental y contra Inventarios; 160 DEMO55/5 DEMO75; una aprobación crea 165; otra cambia select existente preservando Pulgadas; 159 coincidencias/1 discrepancia/5 faltantes en variante controlada; propuesta desde resultado y corrección |
| Continuidad semanal | Snapshot del creador/semana, alta posterior excluida, opción «Necesidades Aeropuerto» existente y otra propiedad conservada |
| Excel 1,000 | Parser XLSX real; 100 existentes y 900 filas faltantes, con duplicado y errores de modelo/número personalizado; cinco lotes aprobados, 897 altas, tres rechazos, propiedad numérica conservada; cambio concurrente rechazado |
| Recibos | Respuesta confirmada descartada y cinco reintentos concurrentes; un efecto total; recuperación después de caducar la propuesta |
| DB y dominio | Cuatro altas normales concurrentes con la misma serie: una creada; error SQL inyectado: rollback atomic y continuidad partial; responsable asignado/devuelto, comentario y orden vinculada mediante servicios |
| Seguridad | Área inaccesible, propia General de solo lectura, archivo privado, membresía/scope revocados, selección expirada, revisión modificada, propuesta sin aprobación, instrucciones en CSV inertes y referencias ambiguas |
| Evidencia | Resultados M05-C reutilizados solo tras verificar SHA del raster; varias fotos/misma serie, hueco pendiente unverifiable, texto reconocido y revocación de lectura del resultado |
| 10,000 | Snapshot, última página, agregado de dos grupos, renovación sin cambiar hash y consulta neutral; carga de datos mayor de 32 MiB rechazada antes de transferir filas |

Pruebas finales: **8/8 PostgreSQL/Storage/MCP**, **205/205 regresión real OAuth/SDK/Inspector**, **101/101 MCP dirigidas** y **117/117 dominio/consumidores de Inventario**. Cero omisiones en estos grupos. Las pruebas del Inspector usaron la versión fijada y caché local offline. Se corrigieron fixtures de catálogo/datos de consulta para la superficie ampliada y una expectativa antigua de ZIP inválido: continúa rechazándose con unsafe_archive; no se relajó seguridad.

[Verificación y gates](RUNLY_MCP_M06_VERIFICATION.json): lint y privacidad global aprobados; Gitleaks no encuentra hallazgos en archivos propios. El escaneo global de secretos sigue señalando un SHA-256 en evidencia de MirAI de otra sesión; se comprobó que coincide con el hash de su archivo fuente, sin divulgar su valor ni modificar el artefacto ajeno. No se declara aprobado ese gate global mientras falte su revisión/excepción correspondiente.

La pérdida de respuesta es simulada descartando la respuesta confirmada; los errores SQL se inyectan en la base sintética. No se ensayó apagar una VM ni se reejecutó todo el ERP. La suite anterior recorre sus dominios; las operaciones nuevas de Inventario tienen fixtures propios con Storage y selecciones/fuentes válidas. Esto conserva los gates anteriores y separa las pruebas especializadas.

## Rendimiento y operación

[Mediciones completas](RUNLY_MCP_M06_RESULTS.json) incluyen SQL, llamadas MCP, bytes de respuesta, milisegundos y RSS antes/después. El escenario 165 mide una aprobación/commit de creación; el de 1,000 incluye conciliación, cinco importaciones, rechazos y recuperación, después de extraer el XLSX. El de 10,000 mide selección/página/agregado/renovación, no escritura masiva.

No hay N+1 de entrega de filas al modelo ni carga completa para count/groupBy. Las referencias repetidas de una preparación se resuelven en un mapa limitado a esa solicitud; las escrituras conservan consultas lineales de validación, folio, personalización, auditoría y outbox del dominio. Sus cantidades SQL permanecen en la evidencia: **no se afirma que desapareciera todo coste por registro**. No hay caché de autorización entre solicitudes. RSS es el proceso de pruebas secuencial, con parsers y escenarios previos todavía residentes, no memoria exclusiva del adaptador ni promesa para producción.

Reproducción aislada, después de reservar infraestructura y comprobar almacenamiento:

```powershell
$env:RUNLY_LAB_ENGINE = 'desktop-linux-socket'
$env:RUNLY_LAB_COMMIT = (git rev-parse HEAD).Trim()
node scripts/test-mcp-inventory-postgres.mjs
$env:RUNLY_MCP_TEST_INSPECTOR = 'true'
$env:npm_config_offline = 'true'
node scripts/test-mcp-inventory-postgres.mjs --legacy
```

El helper reutiliza imágenes cacheadas y su transporte local existente; nunca reinicia Docker/WSL, abre un daemon TCP o hace pull/build. Usa una base propia vacía y Storage propio; no acepta como destino la base local compartida/piloto. Es deliberado que falte la imagen/caché y falle en lugar de descargar infraestructura sin presupuesto.

## Recursos, publicación y gates pendientes

[Recursos finales](RUNLY_MCP_M06_RESOURCES.json): cada ejecución creó y retiró dos contenedores, una red, un volumen Storage y dos puentes loopback, con labels/rotación de logs. PostgreSQL en tmpfs; ningún recurso Docker propio permanece. Se conservan código, pruebas, esta documentación y evidencia sintética pequeña. Las imágenes PostgreSQL/Storage ya existentes y servicios ajenos permanecen por ser compartidos. La evidencia distingue tamaño lógico de DB/originales y bytes exclusivos de contenedor; no mide asignación física del volumen ni espacio Windows recuperado por eliminarlo. No hubo purga ni compactación VHDX.

Excepción de cierre: permanecen 11 registros/scripts de diagnóstico privados regenerables, 279,068 bytes, fuera de Git. La revisión automática rechazó la operación de eliminación con «blocked by policy», sin otra explicación. No se intentó eludir esa decisión. Su limpieza queda pendiente de intervención autorizada; no son contenedores, volúmenes ni bases abandonadas. Los recursos operativos anteriores de M05-C no se modificaron.

Se realizaron 14 ejecuciones secuenciales del mismo laboratorio acotado, incluyendo correcciones de fixtures y tres regresiones anteriores; sus finally retiraron los recursos también al fallar. La enumeración final por label de propietario encontró cero contenedores, redes y volúmenes. Libre Windows inicial: C 403,271,266,304 / D 350,407,036,928 bytes; medición de cierre y tamaños en el JSON de recursos. Los cambios de espacio de otras sesiones no se atribuyen a M06.

Para el piloto, el propietario debe identificar digest/candidato realmente activo, confirmar configuración/migraciones y publicar mediante el procedimiento ya autorizado cuando corresponda. Después se requiere una conexión de pruebas independiente con los scopes/empresa sintética adecuados y descubrimiento actualizado de las 74 herramientas. El paquete/allowlist gestionado de la cuenta debe exponer las tres herramientas nuevas; editar una referencia de plugin o encontrar un commit en GitHub no actualiza servidor ni conexión. Aero existente permanece intacto.

Pendientes: diagnóstico M05-D por el propietario, publicación y despliegue explícitos, kit de cuenta comercial más casos M06 de snapshot/grupo/importación/recibo, verticales de todos los tipos de Compras en M07 y carga sostenida de producción. Esta entrega no extiende el alcance a M07 ni convierte esos gates en aprobados.

La comprobación final encontró `origin/main` en `1cad5b675`, publicado concurrentemente por otra sesión. Su historia incluye `2d2238a8d`, pero no `64c2e3165` ni los commits de cierre de esta tarea. Por tanto, el primer bloque funcional está disponible en GitHub y la aceptación completa sigue local. Esta sesión no ejecutó push ni inició una publicación para resolver esa diferencia. Ninguno de esos hechos acredita imagen publicada o despliegue.
