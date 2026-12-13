# Runly MCP M06-P0 — garantías de operaciones

Estado al 2026-12-13: **APTO CON LIMITACIONES para integración local de adaptadores declarados**. No certifica producción, sistemas externos ni todos los módulos RME3 instalados. No se empezó la implementación masiva M06–M09. [Piloto y cuenta](RUNLY_MCP_M05D.md).

## P01 — resolución de A05

Se siguió el camino real domain-runtime → module-actions → route-loader.invokeModule → factory/router ya creado → action-runner/servicios. El router conserva sus dependencias Prisma y capabilities: envolver su llamada en otra transacción no incorpora esos efectos al recibo MCP. No se modificó route-loader para simular propagación ni se reconstruyeron servicios por fuera de sus guards.

Para este camino independiente se implementó **durable-dispatch**:

1. En una transacción corta, bloquear identificador de operación, grant y propuesta; revalidar empresa, identidad, scopes, permisos, decisión/TTL, parámetros, selección, registros y revisión del módulo/descriptor. Insertar el claim durable en mcp_state en la misma transacción. Una clave propia con namespace evita colisionar con la propuesta, cuya columna key es globalmente única.
2. Confirmar esa reserva antes de invocar el servicio independiente. Las carreras devuelven el mismo identificador, sin obtener otro permiso de despacho. Revalidar acceso inmediatamente antes de invocar la ruta normal con la identidad aprobadora. No reintentar automáticamente una invocación por P2034, error ambiguo o timeout.
3. La clave de idempotencia del dominio deriva del identificador durable de la propuesta. Sus datos de negocio siguen siendo los aprobados. Las huellas de registros se pasan mediante contexto interno de route-loader, nunca mediante una cabecera controlada por el cliente. action-runner compara la huella canónica del registro **bajo su row lock** antes de los pasos del servicio. Si cambió después de la reserva MCP, no aplica ese efecto.
4. El servicio conserva sus validaciones, permisos/condiciones y modos atomic/partial, crea efectos y outbox según sus mecanismos. El resultado MCP se persiste con bloqueo de fila e inmutabilidad del primer recibo confirmado. Un reintento revalida acceso antes de entregar ese recibo.
5. Si falta recibo MCP, leer el recibo ActionExecution del dominio por módulo/empresa/actor/acción/clave. Si está completo, recuperarlo sin ejecutar. Si no existe prueba concluyente, devolver `operationId`, `state: reconciliation_required` y `automaticRetryAllowed: false`. Puede consultarse repitiendo el mismo commit, incluso después de caducar la propuesta, mientras el grant/acceso sigan vigentes.

También se cerró la reclamación insegura de action-runner: una fila running de más de cinco minutos **no autoriza otro intento**. Devuelve ACTION_RECONCILIATION_REQUIRED con referencia a la ejecución. Un done sin cuerpo no se trata como permiso de ejecutar. No se eliminan estos registros para forzar reintentos.

Garantía real: **como máximo un despacho automático por operación aprobada** y recuperación por recibo cuando exista. No es exactly-once distribuido ni transacción compartida. Un fallo antes de aplicar el efecto puede quedarse igualmente incierto: la seguridad prima sobre la repetición ciega. Una caída entre registros de un lote parcial conserva los efectos ya confirmados y exige reconciliación; no vuelve a ejecutar el lote completo. No se añadió compensación automática ni un worker que repita efectos inciertos.

La aprobación original queda vinculada a su fingerprint canónico, identidad, grant, empresa, módulo, acción, parámetros y registros. Preparar de nuevo el mismo contenido inmutable puede referirse al mismo comando; no es una forma de repetir deliberadamente una creación. Una intención nueva debe tener contenido/revisión de dominio distinto y una aprobación nueva. La revocación se verifica antes de ejecutar/entregar; no revierte retroactivamente un efecto ya confirmado.

Los claims/recibos usan el mcp_state existente, protegido del acceso directo Supabase. Se les asigna retención larga (1,000 años técnicos, no un lease de despacho). Las fuentes/selecciones temporales mantienen TTL corto. Antes de establecer una política de retención operativa, conservar al menos el tombstone que impide reutilizar la autorización. Revertir a código anterior requiere deshabilitar nuevas escrituras de este camino y mantener las operaciones inciertas para revisión.

## P02 — pruebas adversariales y límites

`node --test apps/api/src/mcp/__tests__/operations-safety.test.js` ejecuta inyecciones deterministas con estado transaccional y un dominio que confirma independientemente. No es una simulación de toda la DB ni una certificación comercial. `RUNLY_LAB_ENGINE=desktop-linux-socket node scripts/test-mcp-operations-postgres.mjs` usa un PostgreSQL 18 desechable, rutas RME3 compiladas y servicios reales generados; ninguna conexión a la base del piloto.

| Fallo/condición | Comprobación ejecutada |
| --- | --- |
| Antes del efecto | Claim persiste, cero efectos, reintento no despacha; estado incierto explícito |
| Después del efecto/antes del recibo MCP | Inyección y lectura de recibo SQL real; una creación total |
| Commit confirmado/respuesta perdida | Inyección de pérdida de respuesta del dominio y replay del mismo comando; sin otro execute |
| Fallo al guardar el recibo | Inyección de conexión fallida al persistirlo; recuperación por recibo de dominio |
| Reintento del cliente y dos commits | Doble commit en runtime y ocho reservas concurrentes en PostgreSQL: un único ganador |
| Aprobación reutilizada/caducada | Mismo comando devuelve recibo; sin decisión o TTL vencido no hay efectos |
| Cambios de permisos/scopes/membresía, grant revocado | Rechazo antes del efecto y antes de entregar resultados retenidos |
| Cambio de revisión | Runtime invalida aprobación; ruta compilada rechaza bajo lock un registro cambiado después de aprobar; nueva huella válida sí pasa |
| Error parcial/atomic | Resultado parcial retenido sin repetir éxitos; suite PostgreSQL previa de acciones ejecutada, con rollback atómico y validaciones de cantidades/series/fórmulas/rollups |
| Ejecución antigua sin recibo concluyente | Claim running envejecido diez minutos rechazado; no segunda creación |
| Otra empresa/grant/propietario | Referencias y selecciones ligadas al contexto; denegación antes de entregar |

Resultado dirigido: 5/5 pruebas PostgreSQL sin skip y 49/49 pruebas unitarias/contratos/HTTP SDK/transporte empresarial/kit en la selección documentada. La revocación durante un efecto independiente conserva el recibo pero impide entregar sus datos. Los recibos conservan el resultado por registro, sin copiar propiedades del registro. Las pérdidas de conexión/respuesta son **inyecciones controladas**, no cortes físicos de red ni kill de una VM. Las pruebas de compilador previas usan dobles para notificaciones; no certifican entrega externa. El nuevo caso de recibo usa una tabla PostgreSQL real de auditoría mediante backend de fixture explícito.

Limitaciones deliberadas: sin recibo de dominio fiable, sin acceso posterior al registro (por ejemplo, fue archivado), con grant expirado/revocado o con sistemas externos que no ofrecen consulta/idempotencia, la recuperación puede requerir operador autorizado. Consultar evidencia por operationId, revisar efectos/recibos por registro y decidir una compensación de dominio mediante **otra propuesta aprobada**. Nunca borrar el claim, volver a marcar pending o crear otra propuesta para ocultar la incertidumbre.

## P03 — contrato universal reutilizable

`operation-contract.js` implementa un registro de **handlers de servicios de dominio confiables**. Reconoce query/search/count/aggregate/get, create/update/bulk_create/bulk_update/upsert, relate/unrelate/attach/comment/domain_action/archive/delete. Registrar un nombre no lo expone ni lo autoriza: requiere permiso y scope existentes, schema estricto, efectos declarados y, para escritura, prepare/execute y garantía explícita (`transactional-database` o `durable-dispatch`). El transporte existente conserva preparación/aprobación/commit; nunca acepta tabla, SQL o política de aprobación suministrada por el adjunto/modelo.

Validación de campos: text, number finito, date ISO, boolean, enum, group, multiselect, relation, record y file. Referencias/grupos/archivos usan IDs, los conjuntos enum respetan valores declarados y los campos desconocidos se rechazan. El adaptador puede proporcionar su schema real de dominio, incluyendo tipos RME3, en lugar de inventar un validador paralelo. Resolver referencias y permisos por propiedad/registro continúa en el servicio real; un UUID válido no implica acceso.

La integración actual registra `module_action_run` con su schema real y garantía durable. `runly_core_query` → `operations_contract` describe vocabulario, tipos y operaciones registradas que los permisos/scopes permiten ver. No se anunciaron los 17 kinds como endpoints ejecutables ni se agregó un CRUD irrestricto; los demás serán aportados por sus adaptadores tras sus gates. Se conservan las 71 herramientas existentes, ampliando operaciones dentro de contratos declarados.

## P04 — conjuntos de registros

`record-sets.js` reutiliza createIntelligenceStore: misma tabla, owner/grant/company, cuotas 16 por propietario/128 por empresa, límite 4MiB y referencias opacas. Selección máxima 100 registros, TTL 15 minutos. Captura IDs exactos y huella canónica de cada registro obtenido mediante la ruta normal; incluye módulo, entidad, origen y selectionHash auditable. Ningún filtro posterior vuelve a consultar e incorporar registros nuevos.

Integración MCP actual, dentro de runly_core_query: `module_record_set_create`, `module_record_set_read`, `module_record_set_release`. La creación materializa IDs obtenidos de consultas/listados autorizados; enumera los IDs capturados. `module_action_run` acepta **selectionId o ids**, nunca ambos. Preparación, aprobación y reserva revalidan propiedad/acceso/revisiones y rechazan cambios o elegibilidad parcial de esa selección; no sustituyen silenciosamente unos registros por otros. El servicio vuelve a comprobar huellas bajo lock al ejecutar.

El contrato distingue snapshot, dynamic, explicit, reconciliation, interface y attachment. La puerta MCP inicial permite los cuatro primeros orígenes de consulta/UI seguros (`snapshot`, `dynamic`, `explicit`, `interface`); los orígenes reconciliation/attachment quedan para productores confiables que validen fuentes. `dynamic` no puede usarse para escribir: requiere materialización explícita nueva. No se ejecutan expresiones de consulta recibidas como código. Tests: incorporación posterior de un tercer registro no cambia la selección, propiedad/grant/TTL/revisión y dynamic → write rechazados.

El ejemplo conversacional de Inventarios queda preparado por este contrato, pero la puerta de snapshots de **Inventarios nativo** aún no se implementa en M06-P0. La puerta actual funciona para entidades custom con acciones declaradas. No se afirma que hoy una cuenta pueda actualizar grupos de Inventarios nativos mediante esta selección.

## P05 — documentos a propuestas

`prepareFromDocuments` es un productor interno sin efectos: recibe la operación registrada y un resolver de fuentes autorizado, valida tipos y conserva sourceId, SHA, revisión, fila/columna/unidad y origen por campo. Una celda solo se clasifica extraída si coincide con rawValues/values de la fila de fuente retenida; una etiqueta «confirmed» del documento no confirma nada. Inferencias, aproximaciones, referencias no corroboradas o fuente incompleta requieren revisión; la confirmación solo puede proceder de confirmedCells del contexto confiable del aprobador.

Devuelve propuesta, fingerprint, efectos, procedencia y razones de revisión. `executable: false` impide promover un caso sin revisar; incluso un caso extraído válido mantiene aprobación web obligatoria. El resultado no ejecuta servicios ni crea registros automáticamente. Cada adaptador deberá enlazar este productor con su preparación normal, conservar dependencias de fuentes y revalidarlas en aprobación/commit. Ese enlace no se anuncia todavía como una operación nueva en ChatGPT. Un documento nunca puede elegir SQL, permisos ni acciones.

## P06 — adaptación siguiente

| Fase | Integración concreta | Gate previo a exponer escritura |
| --- | --- | --- |
| M06 Inventarios | Descriptores/servicio Inventory existentes, filtros por área/registro/propiedad, snapshots tipados, altas/actualizaciones/importación y vínculos Files mediante propuesta | Extender selección a entidades nativas; comprobar grupo/propiedades y revisiones bajo la transacción del servicio; adjuntos mediante lifecycle existente |
| M07 Compras | Consultas y workflow documental, órdenes/facturas/relaciones del servicio Purchases, extracción con fuente y conciliación previa | Idempotencia por comando y recibo/outbox de workflow; no duplicar órdenes ante respuesta perdida |
| M08 Vehículos | Servicio Fleet, propiedades/pólizas/reportes y fotografías autorizadas | Restricciones de documentos/registro y evidencia óptica; fechas/unidades originales; acciones aprobadas |
| M09 RME3 | Manifest/registry, servicios y acciones compiladas; tipos/relaciones/propiedades, contexto de selección actual | module-engine del candidato realmente activo; prueba de la ruta instalada; dominios externos declarados, revisión incierta sin replay |

Para cada operación determinar garantía antes de registrarla. Una transacción de servicio que realmente use el cliente compartido puede incluir efecto/recibo/outbox juntos. Una conexión independiente usa claim durable y recuperación. Sistemas externos requieren clave de idempotencia y consulta de estado del proveedor o reconciliación/compensación; no prometer atomicidad distribuida. No publicar adaptadores masivos hasta certificar esos contratos por dominio.
