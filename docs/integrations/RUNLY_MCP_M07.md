# M07 — Procurement Intelligence & Operations

Estado: implementación local en `main`. Checkpoint de Compras independiente dentro de la entrega conjunta M07–M08. No acredita despliegue, publicación ni certificación comercial M05-D.

## Capacidades y contratos

Se conservan las 74 herramientas existentes. Las operaciones nuevas se descubren dentro de `runly_purchases_query`, `runly_purchases_prepare` y `runly_purchases_commit`. El número visible en una conexión depende de sus scopes y permisos.

El motor interno `createNativeDomainIntelligence` recibe identidad, consentimiento, permisos y comprobación del módulo desde su transporte. No importa autenticación MCP ni MirAI. El adaptador MCP aporta su identidad vigente; un futuro consumidor interno debe aportar su propia autenticación y nunca reutilizar tokens de otro transporte. Se comparte el ciclo de selecciones, fuentes, conciliación y evidencia de M01–M06.

Entidades reales: proveedores (identidad Contact), expedientes, solicitudes, cotizaciones, órdenes, facturas, recepciones y partidas de solicitud/orden/factura/recepción. La proyección se obtiene del modelo instalado y una lista explícita de campos operativos. No hay acceso a tablas ni columnas elegidas por el cliente.

Operaciones de consulta, con prefijo `purchases_`:

- `schema`: campos, tipos, modalidad económica y contratos de alta/edición autorizados.
- `deep_search`, `aggregate`: filtros tipados combinados, conteos, agrupación, identificadores, proveedor, estado, importes y fechas. Fechas relativas conservan la zona horaria y distinguen fecha calendario de timestamp.
- `select`, `selection_from_source`, `selection_read/derive/renew/release`: conjuntos inmutables de IDs/revisiones; también IDs UUID extraídos de archivos autorizados. Los nombres requieren resolución explícita.
- `source`, `reconcile`, `result_read/result_source/select_result`: fuentes estructuradas con procedencia, comparación documental y continuidad hacia una operación revisada.
- `files`, `relations`, `history`: adjuntos, extremos autorizados de relaciones y eventos de auditoría paginados.
- `content_search`, `evidence_read`, `content_read`, `file_versions`: evidencia digital/OCR existente, cobertura y versiones. Un resultado documental no prueba existencia física.
- `receipt_read`: recibo persistente y resultados paginados; vuelve a comprobar permisos, empresa, grant, archivos y relaciones.

Acciones:

| Operación | Contrato y servicio efectivo |
| --- | --- |
| `purchases.records.create` | Alta tipada por entidad; servicios existentes de Compras y, para una identidad nueva, servicio de Contactos con consentimiento adicional |
| `purchases.records.update` | Edición de borradores de solicitud/orden/factura o perfil de proveedor; campos no solicitados se conservan |
| `purchases.records.append_lines` | Conserva las partidas actuales y agrega las nuevas; revisa ambas y rechaza revisiones obsoletas |
| `purchases.documents.create_from_source` | Una cabecera y hasta 200 partidas desde una fuente completa; mapeo explícito, valores originales y procedencia |
| `purchases.records.command` | Acciones de workflow, comentarios, relaciones y adjuntos mediante servicios nativos |

`records.update` con `lines` representa el reemplazo completo solicitado de partidas; para incorporar partidas se usa `append_lines`. Cotizaciones y expedientes no anuncian edición genérica que su servicio no ofrece. Las recepciones usan `orderLineId` y cantidades positivas; el plan de recepción valida pertenencia y saldo pendiente.

Los IDs de Inventarios se resuelven con M06. Una selección revisada se puede enlazar al documento si conserva permiso de relaciones, consentimiento de Inventarios y edición en el área actual. Serie y modelo se comparan por separado; una coincidencia de serie con modelo diferente es discrepancia. Coincidencias aproximadas o inferidas no se importan automáticamente.

## Seguridad y consistencia

Cada ejecución vuelve a validar membresía, scopes, permisos específicos de la entidad, módulos, capacidades del workflow, esquema, fuentes y revisiones. Las revisiones de documentos incluyen partidas aunque una edición de una partida no cambie el timestamp de la cabecera. Las referencias y los archivos se bloquean en la transacción y se comprueban nuevamente antes de ejecutar.

Crear o editar borradores no permite asignar estados financieros arbitrarios. Las transiciones pasan por las reglas existentes; las etapas requeridas pueden bloquear una emisión. No se ofrece `pay` como comando genérico, ni se cambian pagos o cuentas financieras por escritura directa.

En modo DOCUMENTARY se ocultan importes de la consulta, filtro, ordenamiento y agregación. Su creación conserva las restricciones documentales del servicio. La corrección de documentos ya registrados sigue su contrato específico y no se anuncia como edición de borrador.

El efecto nativo, auditoría, aprobación consumida y recibo persistente se confirman en la misma transacción PostgreSQL. Los reintentos recuperan el recibo sin repetir el efecto, incluso si se perdió la respuesta o caducó la propuesta ya ejecutada. El modo parcial usa SAVEPOINT por fila; el atómico revierte el lote completo ante error. Los contratos declaran `transactional-database` y aprobación web explícita sensible.

El modelo existente PurchaseFile se integra con el servicio de archivos, la consulta MCP y el panel de adjuntos. Enlazar un archivo conserva su propietario, carpeta, bytes y ACL; no concede acceso por la asociación. El acceso sigue condicionado al módulo, documento y archivo. Los comentarios nuevos comprueban lectura y escritura de su entidad nativa.

## Checkpoint de aceptación de Compras

La prueba real usa PostgreSQL, Storage privado y MCP SDK sobre HTTP:

1. Genera y sube un PDF sintético real; extrae tres partidas y preserva la fuente.
2. Crea la identidad de proveedor mediante Contactos y resuelve una coincidencia fiscal exacta.
3. Concilia serie/modelo con Inventarios: una coincidencia, una discrepancia y un faltante. Solo el inventario exacto se relaciona.
4. Una aprobación crea una orden con tres partidas y su PDF. Tres commits concurrentes producen una sola orden.
5. Verifica el mismo adjunto en el panel real de Files, sin duplicar el original.
6. Emite la orden mediante workflow, registra recepción parcial y crea una factura relacionada con cantidad discrepante.
7. Concilia partidas de orden/factura, comenta y consulta historia/recibo.
8. Prueba expedientes, solicitudes, cotizaciones, selección de cotización, incorporación de partidas y bloqueo por etapa requerida.

La aceptación conjunta también cubre caducidad, revocación, archivos privados, empresa ajena, cambios concurrentes en partidas, rollback y lotes de 50 órdenes. Las mediciones están en [resultados](RUNLY_MCP_M07_M08_RESULTS.json), y los gates y recursos finales en [verificación conjunta](RUNLY_MCP_M07_M08_VERIFICATION.json).

## Límites y continuidad

No hay un catálogo nativo de propiedades personalizadas de Compras: el esquema lo declara vacío. No se inventan campos o rutas para subsanarlo. Los campos fiscales disponibles son los reales; XML/CFDI y formatos tabulares usan los extractores existentes de M01–M05, con mapeo explícito. Esta entrega verifica nuevamente PDF en Compras y XLSX en Flota, sin repetir todas las certificaciones anteriores de formatos/OCR.

No se publica un CRUD universal de pagos, anulaciones/reversiones o correcciones registradas, ni adjuntos de expedientes sin contrato nativo. Los identificadores ambiguos requieren selección del usuario. La prevención de duplicados de esta superficie no sustituye una deduplicación general de identidades en Contactos.

M09–M10 puede reutilizar estos contratos y el motor neutral para los módulos restantes y RME3, registrando servicios y garantías concretas por operación. Permanecen pendientes las operaciones transversales restantes y la certificación/publicación final. No se inicia otra fase general de arquitectura.
