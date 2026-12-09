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

## Checkpoint 3: espacio compartido y recuperación

Verificado con el candidato release-lab SHA256
`01209fa8bca2a4762306a434200a56e94b1ffd46cf36150d5643f07ed02ec100`.
El laboratorio `edge-pos-lab.mjs` terminó PASS, evidencia local
`.artifacts/f03b3-edge-pos-30812-632665ec/`: historial de otra caja con filtro,
detalle original y devolución relacionada, inventario vivo, administración real
en navegador (login, existencias, comprobantes, precio, series con motivo,
cortes y revocación). Se corrigió la carrera que descartaba cambios de filtro
durante una consulta en curso.

Se perdió deliberadamente la respuesta después de APPLIED en PostgreSQL.
La UI conservó el intento sin proyectar efectivo local; una incidencia supervisada
persistió tras reiniciar y el panel recuperó la misma operación una sola vez.
Dos devoluciones parciales completaron exactamente los 44.00 históricos aunque
el precio nuevo fuera 23.00; la mercancía dañada no aumentó existencias vendibles.
El navegador del laboratorio confía solamente en la clave pública de su certificado
sintético; el cliente nativo sigue verificando la CA fijada. No hay certificados
globales ni relajación de TLS del producto. Proxies propios bloquean HTTP(S)
externo de esos procesos; esto no certifica ausencia absoluta de tráfico del SO.

Pruebas adicionales: Edge refund Rust 4/4; store 12/12 y un benchmark ignorado;
contratos POS/SDK 14/14; identidad/offline 179/179; ESLint dirigido y privacidad
sin hallazgos. Ventas n=15 p50 84 ms/p95 124 ms; Enter a confirmación UI 159 ms,
solo loopback. Las regresiones completas y dictámenes finales siguen pendientes.

## Checkpoint 4: concurrencia y resolución administrativa

El laboratorio ampliado `.artifacts/f03b3-edge-pos-34276-d1ffd7f5/` terminó PASS.
Dos pantallas de devolución compitieron por la misma unidad; solo una produjo
reembolso, efectivo y reincorporación. La administración rechazó el intento
perdedor con motivo y su caja recuperó ese resultado desde Confirmaciones.
Ambas sesiones pudieron cerrar. Eventos: 12 firmados para 12 operaciones
aceptadas en ese punto. Ventas n=15 p50 76 ms/p95 111 ms; Enter a confirmación 165 ms.

La primera ejecución encontró un defecto: la resolución REJECT cambiaba el
estado del inbox pero conservaba su ACK firmado anterior. La caja permanecía
bloqueada de forma segura. Ahora la resolución y su ACK final se escriben en
la misma transacción. La prueba PostgreSQL verifica firma, replay y ausencia
de venta/consumo al rechazar. PostgreSQL POS: 28/28 PASS tras la corrección.
Se conservó el fallo anterior en evidencia local, sin contabilizarlo como PASS.

Regresión Rust: 76 PASS en once targets, tres benchmarks ignorados, ejecutables
y datos propios retirados por el runner. SDK/API ampliado: 121 PASS.
Lint global PASS con exclusión limitada a target y target-* de src-tauri;
el código fuente JavaScript permanece incluido. Las regresiones Windows y
migraciones integrales continúan; estos resultados no certifican producción.

## Cierre final (2026-12-08)

SHA inicial `bac46c827`; SHA de la última verificación integrada `d15817200`
(scripts de laboratorio comprometidos después en `ae1c907b7`). Commits propios:
`44546f660` (checkpoint 1), `400e430f1` (checkpoint 2), `9462c3dd6` (espacio
compartido y recuperación), `fc9feea14` (rechazo firmado con su resolución),
`d15817200` (evidencia de autoridad solo desde la API del servidor), `ae1c907b7`
(laboratorios de regresión y migraciones). Las tablas de estado anteriores de
este documento son históricas; esta sección las sustituye.

Binario release-lab `0.9.0-rc.1-f03b3`, SHA-256
`01209fa8bca2a4762306a434200a56e94b1ffd46cf36150d5643f07ed02ec100`; ninguna
fuente de `src-tauri/src`, `ui` ni `packages/local-identity` es posterior a él.

### Matriz del laboratorio final

`edge-pos-lab.mjs`, dos procesos Windows independientes, Edge real HTTPS con
pinning, PostgreSQL desechable, sin instancia central. Evidencia local:
`.artifacts/f03b3-edge-pos-40464-de0aeeea/` (`checks.json`, `result.json`,
`network.json`, capturas claro/oscuro y de administración, dos PDF). 44 de 45
escenarios OK.

| Escenario | Evidencia | Resultado |
|---|---|---|
| Vinculación y PIN | S3, S4, S17a | OK |
| Aperturas independientes (desde UI) | P2 | OK |
| Ventas en ambas cajas | P12, B3-16 | OK |
| Última unidad | P6, P7 | OK |
| Cambio de precio con carrito abierto | P8a, P8b, B3-11b | OK |
| Devolución de Caja 01 desde Caja 02 | B3-1 a B3-4b | OK |
| Parciales sucesivas hasta el total de la línea | B3-14 (44.00 históricos con precio nuevo 23.00) | OK |
| Concurrencia de devoluciones | B3-15 | OK |
| Rechazo sin efectos parciales | B3-5, B3-15 | OK |
| Mercancía dañada / reincorporación | B3-13, B3-15 | OK |
| Impresión de venta y de devolución | B3-16, B3-6 | OK (impresora virtual) |
| Historial e inventario compartidos | B3-9, B3-10, B3-16 | OK |
| Movimientos y cortes independientes | B3-3, P13, B3-12 | OK |
| Respuesta perdida tras commit | P5, B3-13 | OK |
| Reinicio de la aplicación | P9, B3-7, B3-14 | OK |
| Recuperación desde Confirmaciones | B3-14, B3-15 | OK |
| Caída y reinicio de Edge | P10, P11 (venta) | OK para ventas; devolución con Edge detenido cubierta solo por el caso de respuesta perdida |
| Revocación | P16, `pos-lab` E3 | OK; revocación durante una devolución pendiente no probada |
| Aislamiento empresa/sucursal | S16a, `verify-edge-commerce` C16 | OK |
| Eventos con origen y autoridad | B3-8, `verify-edge-events` 8/8 | OK |
| Administración en navegador real | B3-11, B3-11b, B3-11c, B3-12, P16 | OK |
| Censo estricto de red | B3-18 OK, B3-19 FAIL | Ver S8 |

Doble Enter y reintentos con la misma identidad se demostraron desde la UI para
ventas (P5, P12). Para devoluciones se cubren con las pruebas Rust (misma
identidad recupera, contenido distinto se rechaza) y con el servidor; el doble
clic en la pantalla de devolución no tiene escenario propio.

Todo corre en una sola máquina por loopback. No certifica una red física.

### Regresiones

| Suite | Resultado |
|---|---|
| `verify-edge-commerce` | 20/20 PASS |
| `verify-edge-events` | 8/8 PASS |
| `verify-edge-service` | PASS |
| PostgreSQL POS comercial | 28/28 PASS |
| SDK/API ampliado | 121 PASS |
| API POS unitarias | 81 PASS |
| Identidad local y offline | 179 PASS |
| Contratos POS/SDK | 14 PASS |
| Rust unitarias e integración | 76 PASS en once targets, 3 benchmarks ignorados |
| Migraciones completas (`verify-pos-migrations-upgrade`) | M1–M9 PASS (329 limpias; 237 → 329 con interrupción y recuperación) |
| Migraciones canónicas | 329 coinciden con el contenido comprometido |
| `https-lab` | H0–H15 PASS (H9b UI p95 195 ms) |
| `pos-lab`, `till-lab`, `receipt-lab`, `refund-lab`, `commerce-lab`, `edge-lab` | PASS |
| Build web | PASS |
| `pnpm lint` | PASS |

- **E3 (`pos-lab`)**: `net::answer_reason` devuelve desde F02-F el código estable
  del servidor (`REVOKED`) antes del respaldo HTTP. La revocación sigue cerrando la
  sesión del operador y denegando carritos; se actualizó solo la expectativa.
- **M8**: la extracción de revisiones con `tar` dependía de qué `tar` hubiera en el
  PATH (GNU de Git Bash frente a bsdtar de Windows), y los cuerpos de las 34
  funciones diferían. Ahora se usa `git cat-file --batch` (blobs sin conversión).
  No hubo cambio de esquema ni de migraciones.
- **H9b**: el FAIL anterior (p95 519 ms) se produjo con el build web y las
  migraciones corriendo a la vez. Repetido en aislamiento: p95 195 ms.
- **LNK1104**: se evita con nombres de ejecutable únicos por ejecución. No se
  identificó el proceso propietario del bloqueo ni se detuvieron procesos ajenos.
- **Lint**: la exclusión pasa de `**/src-tauri/**` a `**/src-tauri/target/**` y
  `**/src-tauri/target-*/**`; el JavaScript real bajo `src-tauri` vuelve a analizarse.
- **S8 / B3-19 (abierto)**: `msedgewebview2.exe`, hijo del proceso de la caja con
  su perfil temporal y el proxy local configurado, mantiene una conexión TLS a una
  dirección de Microsoft (puerto 443). La página del POS no emitió ninguna
  solicitud externa, y el proxy propio rechazó la sonda nativa externa (B3-18).
  Todas las operaciones comerciales terminaron por loopback. Esto demuestra
  independencia funcional de internet, pero no ausencia absoluta de tráfico
  exterior. El contenido de esa conexión no es atribuible. No se modificó el
  firewall ni se eliminó la comprobación.

### Rendimiento (loopback, binario release-lab)

| Medida | n | p50 ms | p95 ms |
|---|---|---|---|
| Venta: intención local + acuse Edge | 15 | 82 | 108 |
| Enter a venta confirmada en UI | 1 | 165 | — |
| Consulta de venta original | 5 | 18 | 41 |
| Preparación de devolución | 5 | 19 | 24 |
| Login PIN de supervisor | 5 | 35 | 36 |
| Confirmación de devolución | 5 | 162 | 201 |
| Recuperación de resultado conocido | 5 | 5 | 6 |
| Historial | 5 | 15 | 20 |
| Inventario | 5 | 23 | 46 |
| Servidor: venta secuencial | 40 | 51 | 64 |
| Servidor: 5 cajas concurrentes | 50 | 125 | 193 |

Todas por debajo del objetivo preliminar de 300 ms p95. Las muestras de
devolución son pequeñas (n=5).

### Riesgos residuales

- B3-19: tráfico exterior de WebView2 no atribuido.
- Devolución pendiente con Edge detenido y revocación durante una devolución
  pendiente sin escenario dedicado.
- Delegación híbrida verificada solo con un token sintético; su emisión real es F03-C.
- Una sola máquina por loopback; sin red física, hardware de impresión ni Android.
- Siguen registradas las condiciones fuera de alcance: Authenticode, DPAPI, claves
  Edge, PostgreSQL nativo, instalador/servicio, respaldos, actualización
  interrumpida y piloto.

### Dictámenes

| Área | Dictamen |
|---|---|
| Devoluciones entre cajas (nativo + UI + comprobante) | APTO CON CONDICIONES: loopback, una máquina |
| Integridad de efectivo, mercancía, folios y comprobantes | APTO CON CONDICIONES: laboratorio |
| Recuperación de confirmaciones desde la UI | APTO CON CONDICIONES |
| Historial e inventario compartidos | APTO CON CONDICIONES |
| Administración local mínima | APTO CON CONDICIONES |
| Eventos duraderos con origen y autoridad | APTO CON CONDICIONES: delegación sintética |
| Migraciones | APTO (laboratorio desechable) |
| Regresiones críticas | APTO CON CONDICIONES: B3-19 abierto y delimitado |
| **Cierre completo de F03-B** | **APTO CON CONDICIONES** |
| **Inicio de F03-C** | **APTO CON CONDICIONES**: requiere autorización explícita; arrastra B3-19 y los dos escenarios sin cubrir |
| **Edge para laboratorio** | **APTO CON CONDICIONES** |
| **Producción** | **NO APTO** |

### Propuesta acotada de F03-C

1. Emisión y transporte real de delegaciones híbridas desde la instancia central.
2. Exportación paginada Edge → ERP sobre `pos_commerce_event` (cursor, dependencias,
   duplicados, confirmación superior, prevención de ciclos).
3. Antes de empezar: escenarios de devolución con Edge detenido y de revocación
   durante una devolución pendiente, y diagnóstico de B3-19 con captura de
   red controlada.

No se inició F03-C. Sin push, PR, despliegue, publicación, bases compartidas,
certificados globales ni cambios de firewall.
