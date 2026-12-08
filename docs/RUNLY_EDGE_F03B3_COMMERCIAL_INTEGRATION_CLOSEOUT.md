# F03-B3: integración comercial Edge — ejecución en curso

Fecha: 2026-12-08. SHA de inspección inicial: `0acf6649d`.
SHA al retomar con autorización de coordinación: `bac46c827` (árbol limpio).
Limpieza posterior a F03-B2 identificada: `b33b4b700` (OID de certificados y privacidad).

## Checkpoint 1: devolución entre cajas Windows

Verificado con dos procesos independientes de Runly POS LAB, versión
`0.9.0-rc.1-f03b3`, HTTPS con pinning, Edge real y PostgreSQL 18 desechable.
Binario SHA-256: `6ce9a989591cf864e9337109f08b761a465466ca81557c9938a6a95a1f9c4b01`.
Compilado sobre el SHA de reanudación y los cambios propios de este checkpoint.
Script reproducible: `apps/local-runtime/scripts/edge-pos-lab.mjs`.

Evidencia local sintética: `.artifacts/f03b3-edge-pos-42192-ef57f2c4/`:
`checks.json`, `result.json`, dos capturas claro/oscuro y un comprobante PDF.
El recorrido UI B3-1 a B3-7 y B3-4b pasó: venta de dos unidades en Caja 01,
búsqueda por folio y devolución parcial en Caja 02, supervisor con PIN,
salida de 22.00 exclusivamente de Caja 02, reposición de una unidad,
consulta de la devolución en Caja 01, rechazo de cantidad incompatible desde
la interfaz, impresión virtual Windows, vistas 58/80 mm y recuperación tras
reinicio sin otro reembolso, folio ni trabajo de impresión. Ambas cajas cierran
y sus cortes son aceptados por Edge. La instancia central no responde.
Esto prueba independencia de la instancia central, no aislamiento absoluto de
internet ni una LAN física: ambos procesos corren en una máquina por loopback.

### Modelo nativo

Migración SQLite 10 aditiva: intención sellada, resultado y entrega física Edge,
sin FK a la venta local. No se crean ventas autónomas ficticias ni se modifican
las restricciones existentes. El diario/outbox conserva una sola operación
`runly.refund/v1`, su intento permanente y el comprobante propuesto sellado.
La intención reserva un número de la serie, pero no constituye una devolución
definitiva ni mueve efectivo, inventario o impresión.

Rust consulta la venta y sus cantidades históricas mediante HTTPS firmado y
pinning al Edge vinculado. Revalida el hash de la consulta, sesión, política,
cantidades, dinero y supervisor. PostgreSQL vuelve a validar y decide.
Solo un acuse verificado vinculado al contenido y el comprobante definitivo
recuperado de Edge permiten proyectar `REFUND_OUT` e intención de impresión
en una transacción SQLite. Un resultado desconocido bloquea el corte; no hay
cancelación local que lo oculte. Una conciliación sigue pendiente de resolución
de Edge. La entrega recuperada requiere supervisor y no ordena pagar de nuevo.

### Verificación dirigida y defectos encontrados

- Nuevas pruebas Rust Edge: 3/3; sincronización comercial: 5/5; devoluciones
  autónomas: 8/8, incluidas caídas reales antes/después del commit y actualización.
- La actualización histórica consultaba `sale_void` antes de existir: la consulta
  ahora respeta la versión. La expectativa de actualización usa la última migración.
- El laboratorio Windows carecía del trigger SQL real del stock ledger que
  `verify-edge-commerce` ya instalaba. Se reutilizó esa misma definición de
  migración; no se relajó conciliación ni se repararon saldos manualmente.
  Se conservaron los resultados fallidos como diagnóstico.
- Una comparación JSON dependía del orden de claves de JavaScript/Rust; ahora
  compara estructuralmente el mismo comprobante histórico.
- LNK1104 reapareció en el nombre habitual de la integración `refund`; compilar
  el mismo target con `cargo rustc --test refund -- -C extra-filename=-f03b3-refund`
  y ejecutar ese binario permitió verificar las ocho pruebas sin parar procesos
  ajenos ni duplicar dependencias. El propietario del bloqueo no está identificado.
- Privacidad: 9338 archivos, cero hallazgos en el checkpoint. Sintaxis JS y diff:
  sin errores. No se ejecutaron aún las regresiones completas solicitadas.
- Ventas integradas, n=15: p50 83 ms, p95 112 ms; UI del recorrido de venta 331 ms.
  Medidas de loopback; devolución y demás latencias pendientes.

## Estado restante

Checkpoint 2 verificado con `verify-edge-events.mjs` (7 escenarios) y repetición
completa de `edge-pos-lab.mjs`, evidencia local
`.artifacts/f03b3-edge-pos-38888-41041bed/`. La venta y devolución hechas por UI
cuentan con diez eventos para diez operaciones aceptadas, origen real, generación
real, firma y ninguna delegación inventada. La consulta inicial de generación
usaba un campo que el comando de sondeo no expone; la aserción consulta ahora la
identidad administrativa real del Edge, sin sustituir la generación por una constante.

La migración PostgreSQL `20270208000000_edge_commercial_events` crea solamente
una proyección inmutable de metadatos con referencia a la bandeja. No duplica
snapshots. La decisión está en `docs/ADR_F03B3_DURABLE_COMMERCIAL_EVENTS.md`.
Se verificaron conservación de históricos sin origen inventado, rollback de una
migración parcial y reejecución, ausencia de deriva Prisma, firma y paginación,
idempotencia, rechazo de origen manipulado por cliente y fallo transaccional del
evento tanto en venta como en devolución sin efectos financieros parciales.
La delegación del escenario es sintética, firmada y verificada localmente,
incluida su vinculación a la clave del Edge; no implementa transporte ni provisión
desde una instancia central. Los eventos históricos sin evidencia no son exportables.
Referencia de rendimiento de esta repetición: ventas n=15, p50 86 ms, p95 151 ms.

La fase continúa: falta completar el espacio de trabajo Edge, endurecer y ampliar
recuperación e incidencias y ejecutar las regresiones y el laboratorio final.
Este documento todavía no certifica el cierre completo de F03-B3.

| Dictamen | Estado actual |
|---|---|
| Checkpoint UI de devolución entre cajas | APTO CON CONDICIONES: loopback, laboratorio sintético |
| Cierre completo de F03-B | NO APTO: capacidades y regresiones pendientes |
| Inicio de F03-C | NO APTO: cierre integrado y regresiones todavía pendientes |
| Edge para laboratorio | APTO CON CONDICIONES: solo el recorrido verificado |
| Producción | NO APTO |

Sin push, PR, despliegue, publicación, bases compartidas, certificados globales
ni cambios de firewall. Los procesos, PostgreSQL tmpfs y directorios de ejecución
de los laboratorios se retiraron; se conserva la evidencia final y el candidato
local regenerable para las siguientes verificaciones. No se construyeron imágenes
Docker ni se crearon volúmenes persistentes.

## Checkpoint 3: espacio compartido y recuperaci�n

Verificado con el candidato release-lab SHA256
`01209fa8bca2a4762306a434200a56e94b1ffd46cf36150d5643f07ed02ec100`.
El laboratorio `edge-pos-lab.mjs` termin� PASS, evidencia local
`.artifacts/f03b3-edge-pos-30812-632665ec/`: historial de otra caja con filtro,
detalle original y devoluci�n relacionada, inventario vivo, administraci�n real
en navegador (login, existencias, comprobantes, precio, series con motivo,
cortes y revocaci�n). Se corrigi� la carrera que descartaba cambios de filtro
durante una consulta en curso.

Se perdi� deliberadamente la respuesta despu�s de APPLIED en PostgreSQL.
La UI conserv� el intento sin proyectar efectivo local; una incidencia supervisada
persisti� tras reiniciar y el panel recuper� la misma operaci�n una sola vez.
Dos devoluciones parciales completaron exactamente los 44.00 hist�ricos aunque
el precio nuevo fuera 23.00; la mercanc�a da�ada no aument� existencias vendibles.
El navegador del laboratorio conf�a solamente en la clave p�blica de su certificado
sint�tico; el cliente nativo sigue verificando la CA fijada. No hay certificados
globales ni relajaci�n de TLS del producto. Proxies propios bloquean HTTP(S)
externo de esos procesos; esto no certifica ausencia absoluta de tr�fico del SO.

Pruebas adicionales: Edge refund Rust 4/4; store 12/12 y un benchmark ignorado;
contratos POS/SDK 14/14; identidad/offline 179/179; ESLint dirigido y privacidad
sin hallazgos. Ventas n=15 p50 84 ms/p95 124 ms; Enter a confirmaci�n UI 159 ms,
solo loopback. Las regresiones completas y dict�menes finales siguen pendientes.

## Checkpoint 4: concurrencia y resoluci�n administrativa

El laboratorio ampliado `.artifacts/f03b3-edge-pos-34276-d1ffd7f5/` termin� PASS.
Dos pantallas de devoluci�n compitieron por la misma unidad; solo una produjo
reembolso, efectivo y reincorporaci�n. La administraci�n rechaz� el intento
perdedor con motivo y su caja recuper� ese resultado desde Confirmaciones.
Ambas sesiones pudieron cerrar. Eventos: 12 firmados para 12 operaciones
aceptadas en ese punto. Ventas n=15 p50 76 ms/p95 111 ms; Enter a confirmaci�n 165 ms.

La primera ejecuci�n encontr� un defecto: la resoluci�n REJECT cambiaba el
estado del inbox pero conservaba su ACK firmado anterior. La caja permanec�a
bloqueada de forma segura. Ahora la resoluci�n y su ACK final se escriben en
la misma transacci�n. La prueba PostgreSQL verifica firma, replay y ausencia
de venta/consumo al rechazar. PostgreSQL POS: 28/28 PASS tras la correcci�n.
Se conserv� el fallo anterior en evidencia local, sin contabilizarlo como PASS.

Regresi�n Rust: 76 PASS en once targets, tres benchmarks ignorados, ejecutables
y datos propios retirados por el runner. SDK/API ampliado: 121 PASS.
Lint global PASS con exclusi�n limitada a target y target-* de src-tauri;
el c�digo fuente JavaScript permanece incluido. Las regresiones Windows y
migraciones integrales contin�an; estos resultados no certifican producci�n.
