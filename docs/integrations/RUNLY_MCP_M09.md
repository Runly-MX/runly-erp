# M09 — Inteligencia universal de módulos

Entrega local de desarrollo del 13 de diciembre de 2026. Conserva las **74 herramientas**; amplía operaciones de `runly_core_query/prepare/commit` y el descubrimiento existente. No despliega el piloto ni certifica una cuenta comercial de ChatGPT. Véanse [M10](RUNLY_MCP_M10.md), [matriz](RUNLY_MCP_M09_M10_COVERAGE.md) y [verificación](RUNLY_MCP_M09_M10_VERIFICATION.json).

## Descubrimiento y revisión efectiva

El compilador declara la capacidad `entityIntelligence: 1`, genera metadatos de entidad y rutas autorizadas, y publica su huella en la vista instalada. El motor verifica también la existencia física de sus columnas. El publicador real aplica el esquema; cambiar únicamente el manifest no habilita una columna inexistente. Una incompatibilidad entre vista, código y esquema se rechaza.

`runly_modules_list`, `runly_module_schema` y `core.module_schema` consultan módulos instalados, habilitación global y por empresa, revisión, permisos y consentimiento actuales. Devuelven entidades, campos, tipos, requeridos, enums, referencias, validadores y operaciones efectivas. `capabilityId: rme3:custom.example:asset` permite solicitar una entidad concreta. Las identidades y permisos persistidos `atlas.*` se conservan.

Las entidades compiladas antes de esta capacidad requieren una nueva publicación con un motor compatible. Sus acciones declaradas existentes mantienen su contrato previo. El descubrimiento no convierte módulos antiguos o scripts arbitrarios en CRUD universal.

## Consultas y continuidad

`core.module_deep_search` acepta `moduleKey`, `entity` y `query`: campos, identificadores, condiciones `and/or`, operadores exactos/parciales, rangos, multivalores, texto completo, orden, página y agrupaciones con medidas numéricas. El esquema efectivo valida cada campo antes de construir SQL interno con parámetros. No acepta tablas, SQL, código o rutas del cliente. Los campos protegidos, incluidas fórmulas y rollups sobre entidades sin lectura, tampoco pueden participar en filtros, orden, grupos o texto completo.

Las páginas tienen hasta 50 registros; los grupos, hasta cuatro dimensiones y cuatro medidas. Las condiciones tienen profundidad cuatro y 60 nodos. Los filtros documentales consultan únicamente evidencias autorizadas y propagan cobertura parcial. Texto OCR literal y fotos vinculadas no equivalen a verificación física ni a una relación empresarial inferida.

`module_select`, `module_selection_read/derive/renew/release`, `module_selection_from_source`, `module_source`, `module_reconcile`, `module_result_read/source` y `module_select_result` reutilizan los servicios de selecciones y conciliación de M06–M08. No almacenan conversaciones completas ni sustituyen silenciosamente los integrantes de una selección. Conservan originales, procedencia y revisiones; expiración, cambios, deshabilitación y revocación exigen revisión o nueva captura.

Se mantienen los presupuestos compartidos: hasta 10,000 integrantes, 32 MiB comprobados en servidor antes de transferir la captura, páginas de 50 y operaciones de hasta 200 registros. Renovar no vuelve a ejecutar la consulta original. La conciliación utiliza las fuentes M01–M05 para PDF, hojas, CSV, JSON, XML, texto y OCR; no añade otro parser ni convierte candidatos aproximados en coincidencias confirmadas.

## Operaciones y garantías

`core.module_records` prepara `create`, `update`, `attach` o `archive`. Crear admite filas tipadas o una fuente documental completa con mapeo explícito y valores por defecto; actualizar requiere una selección inmutable. El esquema generado original valida tipos, campos requeridos, permisos, relaciones y restricciones. Las acciones declaradas y sus cambios de estado conservan `module_action_run`.

El transporte usa **durable-dispatch**; el nuevo gateway generado ejecuta las rutas originales con el mismo cliente de una transacción PostgreSQL Serializable. Dentro de ella registra cambios, auditoría y recibo de entidad bajo bloqueo de operación. La repetición devuelve el recibo después de revalidar autorización. Una ejecución incierta se recupera leyendo el recibo; no se redistribuye automáticamente. El timeout de la transacción de entidad es 30 segundos, con lotes acotados.

El gateway anuncia CRUD solo para entidades por empresa sin automatizaciones ni campos de archivo que impliquen efectos externos. Los adjuntos declarados pueden asociar un FileAsset original autorizado, del mismo módulo/tipo y sin pertenencia a otro registro, con consentimiento de Archivos y del módulo. No copia bytes ni amplía ACL. Las rutas de asociación, lectura, enlaces firmados y eliminación respetan la ACL original de Files. La lectura MCP pagina sus evidencias autorizadas.

Archivado requiere el contrato generado explícito de baja lógica. No hay eliminación física universal. Comentarios, estados especiales y otras acciones solo se ofrecen cuando existe su contrato declarado. Si faltan garantías, la entidad conserva lectura y las acciones seguras disponibles. Una aprobación sigue siendo necesaria, incluso para importar una conclusión documental de faltantes.

Los resultados masivos del commit son compactos; `module_receipt_read` pagina hasta 50 resultados y revalida propietario, grant, empresa y acceso actual. No se introducen modelos Prisma de las tablas RME3 ni nuevas migraciones core.

## Módulos nativos restantes

`core.native_coverage` informa contratos efectivos de módulos instalados y consentidos. El [inventario de contratos](RUNLY_MCP_M09_M10_CONTRACTS.json) es estático y no prueba instalación, permiso ni despliegue. La [matriz](RUNLY_MCP_M09_M10_COVERAGE.md) distingue búsquedas, conciliación, operaciones y limitaciones.

`core.native_source` permite usar respuestas de consultas nativas autorizadas como fuentes del mismo motor determinista: `domain`, `operation`, `input`, `recordsPath` y hasta 20 campos escalares de 1–200 registros. No realiza SQL genérico ni elude ACL por fila. Inventarios, Compras, Flota y RME3 conservan sus contratos de fuente específicos.

Solo un total explícito igual a las filas capturadas permite declarar cobertura completa. Una página truncada o una consulta sin total queda parcial y no demuestra faltantes. Cada lectura retenida vuelve a autorizar la consulta y comprueba su contrato, filas y cobertura, rechazando cambios sin sustituir el snapshot. La aceptación con Contactos demuestra conciliación, cambio posterior, cobertura 30/31 y revocación.

## Aceptación reproducible

`universal-module.postgres.test.js` publica un ZIP del compilador mediante el publicador real, instala el módulo para la empresa y carga sus rutas. Recorre descubrimiento dinámico, CRUD tipado, relación entre entidades, CSV, evidencia, acción declarada, revisión con campo adicional, invalidación de selección/propuesta, creación y actualización de 200 filas, recibos paginados, aislamiento de identidad neutral, campos restringidos y deshabilitación. Los archivos, staging y backups del módulo sintético se crean dentro del directorio privado del laboratorio y se eliminan al finalizar.

Comando de aceptación: `node scripts/test-mcp-inventory-postgres.mjs --universal --m06-regression --m07-m08-regression --files-regression`. Requiere imágenes locales verificadas y configuración privada del transporte de laboratorio; no descarga ni construye imágenes. `--legacy` añade la regresión anterior, ejecutada antes de las fixtures nuevas porque recrea estado de migraciones y deshabilita módulos sintéticos. Las fixtures restauran explícitamente sus definiciones de prueba, sin cambiar autorizaciones del producto.
