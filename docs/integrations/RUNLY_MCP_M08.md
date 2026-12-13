# M08 — Fleet Intelligence & Operations

Estado: implementación local en `main`. Checkpoint independiente de Flota, sobre la infraestructura compartida de M07–M08. Se conservan las 74 herramientas. No hay despliegue ni modificación de conexiones comerciales.

## Entidades y operaciones

Las capacidades se integran en `runly_fleet_query`, `runly_fleet_prepare` y `runly_fleet_commit` existentes. Se consultan vehículos, conductores, reportes y pólizas mediante campos reales: placa, marca/modelo, responsable, números económicos, estado, licencia/vencimiento, tipo/folio/fecha de reporte, kilometraje del reporte, mantenimiento, reparación, vigencias, documentos e historial.

El modelo actual no tiene VIN, ubicación, odómetro persistente del vehículo ni catálogo de propiedades personalizadas. `fleet_schema` declara esas ausencias. El kilometraje pertenece al reporte; no se agrega silenciosamente una columna al vehículo.

Consultas `fleet_schema/deep_search/aggregate`, selecciones, fuentes, conciliación, evidencia, adjuntos, historia y recibos usan el mismo contrato de M07, con prefijo `fleet_`. Una póliza se puede filtrar por placa relacionada o fechas de vigencia; reportes por vehículo, fecha, estado o tipo. Las consultas y agrupaciones se ejecutan en servidor y devuelven páginas acotadas.

Acciones:

| Operación | Uso |
| --- | --- |
| `fleet.records.create` | Alta individual o lote tipado de vehículos, conductores, pólizas o reportes |
| `fleet.records.update` | Edición de campos admitidos por el servicio, sobre selecciones revisadas |
| `fleet.records.command` | Adjuntos, comentarios y finalizar/reabrir reportes mediante acciones del dominio |

Se invocan los servicios existentes de Flota; no se escriben sus registros desde un motor CRUD. Se mantienen sus validadores completos, incluidos refinamientos de fechas, licencia, financiamiento, reparación y mantenimiento. Un reporte se crea como borrador. Finalizar y reabrir son acciones explícitas con el estado correspondiente y aprobación sensible.

Los tipos nativos de reporte son `maintenance`, `service`, `repair`, `other`; inspección es `maintenance_subtype: inspection`, con próxima fecha o kilometraje requerido. No se inventa un tipo paralelo. Los seguimientos que el servicio ya refleja en Calendario se mantienen y se anuncian entre los efectos; son cambios de base de datos en la transacción existente, no una llamada externa ejecutada sin garantía.

Las fotografías se asocian mediante los servicios nativos de documentos de vehículo/conductor/reporte. Las pólizas usan `document_asset_id`, validando acceso y revisión del archivo. Editar una póliza conserva la moneda no solicitada y comprueba la vigencia contra las fechas actuales, incluso cuando se cambia solo una de ellas. Referenciar un colaborador RH exige su lectura, consentimiento y módulo.

## Evidencia y confirmación

Se reutilizan Files, extracción y publicaciones OCR certificadas. La búsqueda devuelve evidencia literal, candidatos, cobertura y referencia al original. Los resultados no afirman inspección física ni diagnóstico mecánico. Una placa debe resolver un vehículo autorizado inequívoco antes de preparar el reporte; los IDs y revisiones de sus referencias forman parte de la propuesta.

Las observaciones del usuario, el texto OCR, las inferencias visuales y los hechos confirmados deben identificarse explícitamente en el contenido revisado del reporte. La prueba mantiene esas categorías separadas en notas, porque el modelo nativo no tiene cuatro columnas de observación. No existe en esta entrega un clasificador de daños ni una confirmación automática de verdad visual.

Cambios en el vehículo referenciado invalidan la propuesta preparada. Crear el reporte no modifica la placa, conductor, notas o números económicos del vehículo. Se comprueban permisos, consentimiento, módulos, fuentes, referencias y archivos otra vez al confirmar y al recuperar el recibo.

## Checkpoint de aceptación de Flota

La aceptación real usa PostgreSQL, Storage privado y MCP SDK HTTP:

1. Crea conductor con los datos de licencia exigidos y un vehículo registrado.
2. Sube una fotografía sintética cuyo SHA-256 coincide con el raster certificado en M05-C. Reutiliza únicamente esa publicación OCR; no ejecuta otro worker ni declara una nueva medición de exactitud.
3. Busca el identificador literal en la evidencia y resuelve una placa registrada exacta.
4. Prepara y aprueba un reporte de reparación borrador, con notas clasificadas y fotografía. Descarta la primera respuesta y recupera el recibo: existe un solo reporte.
5. Compara el vehículo completo antes/después: permanece idéntico, incluido su conductor.
6. Verifica adjunto y búsqueda del reporte por OCR, filtros combinados por placa/estado/fecha y agrupación por tipo/estado.
7. Crea una póliza y concilia un XLSX real con las pólizas nativas: coincidencia y documento faltante. Comprueba actualización y vigencia parcial inválida.
8. Crea y actualiza 200 vehículos con una aprobación por lote; una inserción posterior queda fuera de la selección capturada.

La cobertura conjunta incluye SQL SAVEPOINT, rollback completo, duplicados, cambios concurrentes de referencias, aprobación no otorgada/caducada, revocación de permisos/scopes/membresía, archivo privado, empresa ajena y motor neutral con consentimiento propio de lectura sin escritura.

## Verificación, recursos y siguientes gates

Las fuentes de prueba son [aceptación real](../../apps/api/src/mcp/__tests__/procurement-fleet.postgres.test.js) y [contratos unitarios](../../apps/api/src/mcp/__tests__/native-domain.test.js). Evidencia compacta: [resultados](RUNLY_MCP_M07_M08_RESULTS.json), [recursos](RUNLY_MCP_M07_M08_RESOURCES.json), [verificación](RUNLY_MCP_M07_M08_VERIFICATION.json).

Para repetir con imágenes ya cacheadas y una reserva exclusiva del laboratorio:

```powershell
$env:RUNLY_LAB_ENGINE = 'desktop-linux-socket'
$env:RUNLY_LAB_COMMIT = (git rev-parse HEAD).Trim()
$env:RUNLY_MCP_TEST_INSPECTOR = 'true'
$env:npm_config_offline = 'true'
node scripts/test-mcp-inventory-postgres.mjs --procurement-fleet --legacy --m06-regression
```

El helper usa una base vacía propia, un Storage privado y recursos etiquetados con límites y rotación de logs. Ejecuta la regresión de migraciones antigua primero y las suites siguientes en secuencia. La evidencia de regresión M06 se escribe en el registro privado de esta sesión para no sobrescribir su aceptación histórica. Todos los cierres usan `finally` y verifican la retirada de contenedores, red, volumen y puentes; no se construyen ni descargan imágenes.

El falso positivo global de secretos se revisó junto a la sesión responsable: dos líneas de evidencia MI01-C/MI01-D contienen el SHA-256 de un archivo público, no credenciales. La excepción usa archivo/línea revisados y `sourceHashFor`, que solo admite una línea cambiada cuando coincide con ese archivo fuente exacto en el snapshot. No se deshabilita ninguna regla ni se excluye un directorio.

La verificación distingue estado local, Git remoto, imagen activa y despliegue. M05-D, certificación comercial, publicación y producción siguen pendientes; no se tocó Aero ni se usó acceso SSH. Los temporales antiguos cuya limpieza había sido bloqueada no se tocaron ni se intentó eliminarlos de nuevo. Para M09–M10 quedan la ampliación RME3 y las operaciones transversales restantes sobre contratos existentes, además de los límites nativos declarados y la certificación/publicación final.
