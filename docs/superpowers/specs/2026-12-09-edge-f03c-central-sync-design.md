# F03-C: sincronización Edge–ERP y autoridad comercial delegada (diseño)

Fecha: 2026-12-09. Origen: prompt F03-C del propietario (autorizado en sesión).
Informe de ejecución: `docs/RUNLY_EDGE_F03C_CENTRAL_SYNCHRONIZATION.md`.

## Problema

F03-B dejó un Edge permanente operativo y un Edge híbrido bloqueado salvo con una
delegación sintética. Falta que una instancia central real vincule un Edge, le
delegue inventario, folios y autoridad comercial, reciba sus operaciones y le
distribuya catálogo y configuración, sin un tercer motor comercial ni replicación
de bases.

## Decisiones

1. **Mismo backend, mismo importador.** La central usa `createPosCommerceImportService`
   con un modo de origen Edge por operación (`edgeOrigin`). El dispositivo de cada
   operación se sintetiza desde el evento firmado; su estado es el de la instalación
   Edge central (ACTIVE/REVOKED con tipo y fecha), así la política de revocación y el
   canal RECOVERY de F02-E se reutilizan sin cambios.
2. **Registro central (`edge_installation`).** El administrador registra el Edge para
   una empresa y sucursal y recibe un código de un solo uso. El Edge se inscribe con su
   identidad firmada por su raíz, su clave operativa y una prueba de posesión. El
   administrador aprueba comparando la huella. Una sola instalación no revocada por
   sucursal (bloqueo consultivo).
3. **Delegación (`edge_delegation`).** Token `runly.edge-delegation/v1` firmado con la
   clave de la instancia, ligado a la clave del Edge, empresa, sucursal, generación y
   vigencia corta. La renovación emite un token nuevo de la misma generación; la
   transferencia/recuperación sube la generación. El Edge rechaza generaciones menores
   y tokens emitidos antes del último aceptado (sin rollback).
4. **Inventario (`edge_stock_delegation`).** Cupo por establecimiento: retenido =
   asignado - liberado - consumido + devuelto. `committedQuota` suma estas retenciones,
   así venta central, ajustes, cupos de terminal y otros Edge no pueden tomar esas
   unidades. En el Edge, las asignaciones entran a su ledger como movimientos
   idempotentes (`EDGE_DELEGATION`). La reducción es de dos fases: el Edge descuenta su
   ledger y emite una liberación firmada; la central solo libera al recibirla. La
   expiración no libera nada.
5. **Folios.** La central crea la serie DEVICE de cada caja del establecimiento y
   delega rangos mediante `grantLease` sin dispositivo (`edge_folio_delegation`). El
   Edge solo arrienda a sus cajas dentro de esos rangos; no crea ni revoca series en
   modo híbrido. La importación verifica que el folio cae en un rango delegado a ese
   Edge; nunca renumera.
6. **Devoluciones.** Ventas importadas del Edge quedan con `refund_authority = 'EDGE'`
   y referencia `edge:<edgeId>`. La devolución en línea central y la de otro Edge se
   rechazan. Migración aditiva corrige el CHECK que no admitía `EDGE`.
7. **Ascendente.** Fuente: `pos_commerce_event` (sin bandeja nueva). Lotes firmados por
   el Edge; la central verifica firma de solicitud, hash y firma de cada evento,
   delegación histórica (`delegationRef` = SHA-256 del token emitido), generación,
   ámbito y vigencia en la fecha comercial. Registro central `edge_sync_receipt`
   (recepción duradera, envelope para reanudar dependencias, acuse firmado). Acuse
   `runly.edge-sync-ack/v1` liga eventId, edgeId, hash, generación, estado y referencia
   central. El Edge verifica el acuse antes de registrar `edge_upstream_ack`.
8. **Descendente.** Paquete firmado y versionado (hash canónico) con empresa, sucursal,
   cajas, ajustes, métodos de pago, roles, operadores, catálogo, disponibilidad,
   series y delegaciones. El Edge lo aplica en una sola transacción; lo ausente se
   desactiva, no se borra; la existencia local nunca se sobrescribe.
9. **Ciclos.** La central no produce eventos de exportación al importar; nada vuelve al
   Edge como operación. Las proyecciones descendentes no son eventos comerciales.

## Fuera de alcance

F03-D (contingencia autónoma, respaldos, sustitución de servidor) y F03-E (instalador,
servicio, PostgreSQL nativo, red física). Commerce Pro. Devoluciones entre
establecimientos.
