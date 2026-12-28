# F05-C0 - Unidades, cantidades fraccionarias y venta por peso (informe parcial: CP1 en línea)

Fecha: 2026-12-12. Estado: **F05-C0 NO está cerrada.** Solo CP1 (contrato de cantidades, migración y motor comercial en línea) está implementado y verificado con PostgreSQL real. CP0, CP2, CP3 y CP4 quedan pendientes. Producción, piloto y certificación física/metrológica siguen NO APTO. Sin push, despliegue ni migración a bases compartidas (la migración `20270217000000_commerce_units_exact_quantities` y la pendiente `20270216000000_pos_receipt_templates` solo se aplicaron a una pila Docker desechable).

## 1. ADR-01: representación exacta de cantidades

| Decisión | Valor |
|---|---|
| Escala | 3 decimales (milésimas) en todo el sistema |
| Rango de venta | 0.001 a 999,999,999.999 (`numeric(12,3)`); saldos `numeric(14,3)` |
| Autoridad central | PostgreSQL `numeric`; JS usa `Prisma.Decimal` (aritmética decimal exacta); nunca doble IEEE 754 |
| Forma de cable | Cadena decimal (`"0.850"`). Las DTO de **visualización** (existencias, movimientos) salen como número JSON: hasta 14 cifras con 3 decimales ida y vuelta sin pérdida; no es autoridad aritmética |
| Motores sin conexión (CP2) | Entero de milésimas: SQLite `INTEGER`, Rust `i64`. Aún no implementado: sigue en piezas enteras |
| Alternativa descartada | Reinterpretar a milésimas enteras en PostgreSQL: cambiaría el significado de cada cantidad histórica (5 pz -> 5000) |
| Migración | Aditiva y que preserva valores: `integer` -> `numeric(x,3)` (5 -> 5.000); ninguna cantidad histórica cambia de significado |

Unidades iniciales (`catalog_product.quantity_unit`): `PIECE` (conteo), `KG` (masa), `L` (volumen), `M` (longitud). Gramo, mililitro y centímetro quedan como unidades de captura futuras: **hoy el artículo se inventaría y se vende en su unidad base**; no hay conversión entre magnitudes ni entre unidad comercial y de inventario (pendiente, declarada). Cada artículo define `quantity_min` y `quantity_step` (una cantidad válida es >= mínimo y múltiplo del incremento). `PIECE` exige mínimo e incremento enteros.

Redondeo monetario (sin cambios, ya en `pos-contracts.lineTotals`): importe de línea = `round_half_up(precio x cantidad)` a centavos, luego impuestos sobre ese importe. No se redondea la cantidad. Devolución parcial: importe prorrateado `total x cantidad / cantidad vendida` a centavos; la devolución que agota la línea toma el residual exacto (suma de devoluciones == importe original).

Política de transición de unidad: la unidad solo cambia mientras el artículo no tenga movimientos distintos del saldo inicial, ventas, cupos, delegaciones ni saldo distinto de cero (trigger `commerce_unit_lock_guard`, error `UNIT_LOCKED`); después se crea un artículo nuevo.

## 2. Matriz de impacto (auditoría)

| Contrato | Estado antes | F05-C0 |
|---|---|---|
| `pos_order_line.quantity`, `pos_refund_line.quantity`, `returned_quantity` | `numeric(12,3)` ya fraccionable | Sin cambio de tipo. Se añade `pos_order_line.quantity_unit` (instantánea histórica; no se recalcula con la configuración actual) |
| `catalog_stock_balance.quantity`, `catalog_stock_movement.quantity_delta`, `catalog_product.stock`, `catalog_product_variant.stock` | `integer` | `numeric(14,3)`; triggers de proyección/guarda recreados idénticos; guarda `commerce_piece_whole_guard` impide fracciones en `PIECE` |
| Motor comercial (`pos-recovery-*`, `lineTotals`) | Decimal en importes; validación `trackStock => entero` | Validación por unidad (`assertSaleQuantity`); un artículo `PIECE` rechaza fracciones; mínimo/incremento por artículo |
| Libro de existencias (`catalog-commerce-stock.js`) | Aritmética de números | Aritmética Decimal, sin tope de 32 bits; rango y escala validados; idempotencia por `operationKey` intacta |
| Devolución parcial | Entera si hubo movimiento de stock | Fraccionaria exacta por la unidad de la venta; reposición exacta; no excede lo vendido |
| `pos_terminal_stock_quota`, `edge_stock_delegation`, `edge_stock_release`, `pos_terminal_stock_quota_event` | `integer` | **Sin cambio y bloqueado** para artículos no `PIECE` (servicio `FRACTIONAL_NOT_SUPPORTED` + trigger de base) |
| Proyección sin conexión (`sellables.project`: POS autónomo e importación Edge) | Piezas | Artículos no `PIECE` salen `available:false`, `UNIT_NOT_SUPPORTED_OFFLINE` |
| SQLite (`cart_reserve.qty`, `stock_consumption.qty`, `refund_line`), Rust, Edge permanente/híbrido, contingencia, Ticket Designer, Analytics, báscula MT-SICS en POS | Piezas enteras | **No tocados** (CP2/CP3/CP4) |

## 3. Qué se verificó (PostgreSQL real, pila Docker desechable, oráculo entero independiente)

`apps/api/scripts/verify-f05c0-online.mjs` levanta la pila desechable, aplica todas las migraciones desde cero (instalación limpia), clona la base como `commerce_test` y ejecuta las suites. Resultado final:

- Recorrido obligatorio de la sección 13 (`f05c0-online-journey.test.mjs`): producto por kg a 89.90, 25 kg de entrada, venta de 0.850 kg = **$76.42** (76.415 con mitad hacia arriba, calculado con BigInt independiente), pago, existencias 24.150 (saldo y agregado), devolución parcial de 0.300 kg = **$26.97** (prorrateo independiente), existencias 24.450, repetición idempotente de la devolución (una sola fila), `returnedQuantity` 0.300, rechazo de devolver más de lo vendido.
- Rechazos: 0.8555, 0.005 (< mínimo), 0.855 (no múltiplo), 0, -1, `1e3`, pieza con 1.5.
- Últimas existencias: 1 kg, venta de 0.600 + segunda de 0.600 -> la segunda falla `INSUFFICIENT_STOCK`, quedan 0.400 exactos.
- Acumulación: 300 entradas y 100 salidas de 0.001 -> 0.200 exacto.
- Cupos bloqueados para fraccionarios; unidad bloqueada con historial y editable sin él; guarda de base contra fracciones en piezas; proyección sin conexión bloqueada y DTO en línea con unidad, mínimo, incremento y existencias.
- Regresión: 89 pruebas PostgreSQL de Commerce/POS existentes verdes (phase2 13, recovery 15, retail 13, restaurant 21, commerce-sync 8, refunds 4, commercial 7, quota 5, receipt-profile 3) tras ajustar sus aserciones de tipo (Decimal en lugar de entero) y una más: la devolución fraccionaria de una pieza sin salida de stock conserva el comportamiento anterior. Más 2 pruebas unitarias del contrato y 115 pruebas sin base de Catalog/POS/Edge verdes.

## 4. Dictámenes por capacidad

| Capacidad | Dictamen |
|---|---|
| Cantidades exactas, venta, pago, stock, devolución parcial en línea (PostgreSQL) | APTO en laboratorio |
| Migración (instalación limpia; conservación de enteros) | APTO en instalación limpia; actualización con datos históricos reales no probada |
| Cupos, delegaciones Edge, contingencia | Fraccionarios **bloqueados explícitamente**; recorrido pendiente (CP3) |
| POS autónomo (SQLite/Rust), cola, recuperación | Bloqueado explícitamente (proyección no disponible); pendiente (CP2) |
| Edge permanente (dos cajas, 1 kg, 2 x 0.600) | No probado: solo se cubrió la carrera en el motor central; pendiente (CP3) |
| Báscula MT-SICS + interfaz POS (captura, confirmación del operador, Enter) | No implementada (CP2) |
| Ticket Designer (cantidad con unidad, precio por unidad, etiquetas) | No implementado (CP4); CP0 de F05-B no tocado |
| Analytics / F05-A | No coordinado: no se localizó ni se modificó F05-A; no se suman piezas con kilos todavía |
| Interfaz de catálogo (selector de unidad, mínimo, incremento) | API lista (`quantity_unit/min/step` en crear/editar); **pantalla no implementada** |
| Rendimiento (300 ms p95) | No medido |
| Certificación física y metrológica | No aplica / NO APTO |

## 5. Riesgos y notas

- Las DTO de existencias salen como número JSON (compatibilidad con la UI actual); es solo visualización. La autoridad es decimal.
- Una venta de pieza sin salida de stock puede seguir devolviéndose parcialmente (comportamiento anterior preservado a propósito).
- Artículos sin control de existencias que antes aceptaban fracciones (p. ej. 0.5) ahora los rechazan si son `PIECE`; si hay datos que dependan de eso, se debe elegir otra unidad.
- La unidad comercial distinta de la unidad base (venta en gramos de un artículo en kg) y cajas/paquetes siguen como contrato futuro.
- `pnpm-lock.yaml` con cambio ajeno (`immer`) no se tocó; B3-19/S8 siguen abiertos.

## 6. Pendiente para cerrar F05-C0

CP0 (diseños de devolución/corte en Edge permanente, reimpresión, prueba de impresión sin cambiar la plantilla activa, medición 50 ventas con y sin plantilla), CP2 (SQLite/Rust, catálogo y carrito fraccionarios, básculas con confirmación, UI), CP3 (Edge permanente/híbrido, delegaciones y cupos decimales, contingencia), CP4 (devoluciones sin conexión, documentos, Analytics, laboratorios con binarios Windows, rendimiento) y la pantalla de configuración de unidades en el catálogo.

## 7. CP1-V (continuación, 2026-12-12): validación de la migración y contrato entre motores

**Migración sobre esquema histórico.** `apps/api/scripts/verify-f05c0-history.mjs` levanta una pila desechable, aplica todas las migraciones menos `20270217000000`, genera el cliente Prisma **del esquema anterior** (commit padre) y lo puebla con él: artículos por pieza (controlado, sin control, de 2,000,000 de piezas, variable con variante), saldos por sucursal, movimientos de venta y devolución, venta con descuento e impuesto y una línea de 0.5, pago, devolución parcial, dos cupos de terminal, delegación Edge y plantilla de comprobante. Toma una instantánea textual de cada columna de cantidad, aplica la migración y compara tabla por tabla: ids y conteos iguales, `5` -> `5.000` (nunca 5000), `0.500` y `2000000.000` intactos, importes idénticos, cupos y delegaciones sin cambios, todo artículo en `PIECE`/1/1, instantánea `PIECE` en las líneas y agregado == suma del libro. Resultado: **OK**. Instalación limpia con toda la cadena: OK (`verify-f05c0-online.mjs`). Límite declarado: la población usa el cliente antiguo directamente, no los flujos del motor antiguo (el código del motor anterior no se reconstruyó).

**Contrato canónico entre motores (ADR-01 consolidado).** Escala 3 se mantiene. Forma canónica en toda frontera de decisión: cadena decimal `^\d{1,9}(\.\d{1,3})?$` (sin signo, exponente, espacios ni decimales de más; > 0; máximo 999,999,999.999). PostgreSQL `numeric`; Prisma/JS central `Decimal`; JS del runtime y Rust: milésimas enteras (`i64`/número seguro). Los números JSON de existencias y movimientos son solo presentación; ninguna operación nueva decide con ellos. Vectores compartidos `packages/local-identity/src/vectors/quantity-vectors.json` (25 casos: límites, desborde, negativos, exponente, precisión excesiva, mínimo, incremento, pieza controlada y heredada) prueban decisiones **idénticas** en tres motores: JS del runtime (`quantity.js`), Rust (`quantity.rs`, `tests/quantity.rs`) y el motor central (`commerce-quantity.js`). El motor central ya no recorta espacios: la forma canónica es estricta.

**Compatibilidad con artículos existentes.** El motor anterior solo exigía enteros a los artículos con control de existencias; los artículos sin control aceptaban cualquier cantidad positiva (servicios por hora, granel por pieza). Esos casos legítimos no se reinterpretan: un artículo `PIECE` sin control conserva su comportamiento (hasta 3 decimales, sin mínimo/incremento) y se avisa; para medirlo con rigor el administrador le asigna explícitamente KG/L/M (bloqueado si ya tiene historial: se crea un artículo nuevo). Un artículo controlado `PIECE` sigue entero. Una cantidad con tres decimales se acepta si cumple el mínimo y el incremento configurados (0.855 con incremento 0.005, vector y prueba). No se modificó ningún dato histórico.

**Compatibilidad entre versiones (política de capacidades).** Un binario que solo cuenta piezas: (1) nunca recibe un artículo medido como vendible (la proyección lo marca `available:false`, `UNIT_NOT_SUPPORTED_OFFLINE`); (2) no recibe cupos ni delegaciones de esos artículos (servicio y triggers); (3) si aun así enviara una venta con un artículo medido, la importación central la rechaza como `RECONCILE UNIT_NOT_SUPPORTED_OFFLINE` GRAVE sin efectos (nuevo en esta entrega); (4) sus operaciones por pieza, devoluciones y concesiones pendientes se aplican como antes (89 pruebas PostgreSQL de Commerce/POS verdes, incluida la sincronización offline). La importación descuenta existencias con `Decimal`, ya no con `Number`.

**Verificación CP1-V.** Online: 13 + 8 pruebas del recorrido; sync 8, refunds 4, commercial 7, quota 5, receipt-profile 3, recovery 15, restaurant 21, retail 13 (todas verdes tras estos cambios); contrato 4; vectores JS 1; vectores Rust 1.

**Dictamen CP1-V: APTO en laboratorio** (migración histórica y limpia, contrato, compatibilidad). Condiciones: migración no probada sobre datos reales de un cliente; pendiente aplicarla a bases compartidas con autorización del propietario.

## 8. Catálogo visual (2026-12-12)

La pestaña **Venta** del artículo (`ProductSaleTab.jsx`) tiene la tarjeta **Unidad de venta**: unidad (pieza, kilogramo, litro, metro), cantidad mínima e incremento permitido, con ejemplos generados con la configuración (p. ej. `0.050 kg, 0.060 kg, 0.100 kg`), el título del precio cambia a "Precio por kilogramo" y avisa que los artículos medidos solo se cobran con conexión. La unidad queda deshabilitada cuando el artículo ya tiene movimientos, ventas, cupos, delegaciones o saldo (`unit_locked` calculado en backend con la misma regla del trigger); mínimo e incremento siguen editables porque no alteran el historial. Las reglas se aplican en backend (esquema Zod, restricciones de base y `409 UNIT_LOCKED`), no solo en pantalla. No hay conversión entre unidad comercial y unidad base: una unidad canónica por artículo. El alta rápida crea artículos por pieza; la unidad se configura después en la pestaña Venta.

Prueba en navegador real (Chromium, API y web del árbol de trabajo, pila desechable; `.e2e/f05c0-catalog-units-ui.mjs`): configurar kilogramo con 0.050/0.010 y guardar, ver ejemplos, rechazo en pantalla de 0.0555 y de mínimo menor que incremento, rechazo del API de decimales de más, unidad desconocida, mínimo menor que incremento y pieza fraccionaria, y artículo con saldo con unidad deshabilitada y `409 UNIT_LOCKED`. Resultado: **OK**; capturas locales `.artifacts/f05c0-catalog-unit-*.png`.

## 9. CP2 (POS autónomo Windows, SQLite/Rust, básculas, cupos, consolidación): NO INICIADO en la parte nativa

Qué existe: el contrato canónico de cantidades en Rust y JS con vectores compartidos (sección 7); la aritmética monetaria nativa (`money.rs`) ya trabaja con cantidades de 3 decimales; la central bloquea artículos medidos hacia dispositivos de solo piezas y rechaza sus ventas si llegaran. Qué **no** existe y por tanto sigue bloqueado: columnas SQLite de cantidad exacta (`cart_reserve.qty`, `stock_consumption.qty`, `refund_line.qty/sold_qty`, `sale_line.qty` son `INTEGER > 0` con triggers de inmutabilidad), carrito y captura de cantidad en la interfaz del POS, aplicación de lectura de báscula con confirmación, cupos fraccionarios, consolidación de ventas fraccionarias autónomas y los laboratorios con el binario Windows. Ninguna venta fraccionaria autónoma está habilitada (la proyección sigue marcándolas no disponibles). No se midió rendimiento nativo.

Plan concreto de CP2 (orden):
1. Migración SQLite `018`: reconstruir `cart_reserve`, `sale_line`, `stock_consumption`, `refund_line` añadiendo `qty_milli INTEGER` (relleno `qty * 1000` desde datos existentes; el `qty` histórico no se reinterpreta y queda como respaldo de lectura), con triggers de inmutabilidad y de devolución reescritos sobre `qty_milli`; prueba de actualización desde almacenes `017` con ventas, cola, folios, identidad y trabajos de impresión pendientes (no desde base vacía).
2. Rust: `cart_add`/`cart_set_qty`/`charge_confirm`/disponibilidad/consumo con `quantity::validate_sale`; el catálogo local descarga unidad, mínimo, incremento y marca `quantityContract` para consumidores nuevos; consumidores antiguos siguen sin ver artículos medidos.
3. Cupos: ampliar `pos_terminal_stock_quota` a milésimas con generación, unidad y firma; quitar el trigger de bloqueo solo para terminales con la capacidad nueva.
4. Importación central: la venta fraccionaria autónoma se acepta únicamente con capacidad declarada, unidad coincidente y consumo exacto de cupo; acuse y reintento idempotentes.
5. UI del POS: entrada explícita de cantidad (teclado y táctil), aviso de precisión, aplicación de lectura MT-SICS solo estable/vigente/de unidad compatible/dentro de mínimo e incremento y con confirmación del operador; Enter de escáner o báscula nunca cobra.
6. Laboratorio con el binario Windows real, simulador de báscula y PostgreSQL desechable (los 16 pasos del encargo) y mediciones release (p50/p95/n).

## 10. Dictámenes de esta entrega

| Alcance | Dictamen |
|---|---|
| CP1-V (migración histórica y limpia, contrato exacto entre motores, compatibilidad de artículos y de versiones) | APTO en laboratorio, con las condiciones de la sección 7 |
| Catálogo visual | APTO en navegador real sobre pila desechable |
| CP2 nativo (SQLite/Rust, POS, básculas, cupos, consolidación) | NO ENTREGADO: bloqueo explícito vigente |
| F05-C0 | NO CERRADA. Producción y piloto NO APTO |

## 11. Plan de CP3 (Edge), sin iniciar

Requiere CP2. Pasos: (1) delegaciones y cupos de Edge a milésimas con unidad y generación (migración de `edge_stock_delegation`/`edge_stock_release`, evento de protocolo versionado); (2) el motor comercial compartido del Edge ya valida con `commerce-quantity`: habilitar `project` para dos cajas reales con 1 kg y dos solicitudes simultáneas de 0.600; (3) contingencia con cupos fraccionarios (agotamiento exacto, no liberar por expiración, devoluciones bloqueadas); (4) sincronización Edge-central con acuses y paquetes de recuperación que conserven cantidad, unidad y precisión originales.

## 12. CP2 - POS nativo fraccionario (2026-12-12)

Commits locales: CP2-A `0d6ab8cdf`, CP2-B `972084962`, CP2-C `c782d2236`. Sin push, sin despliegue, sin bases compartidas.

### CP2-A - SQLite y Rust: APTO en laboratorio
- Migracion `018_exact_quantities`: cantidades de carrito, reservaciones, cupos y consumos pasan a milesimas enteras (`i64`), con columnas `quantity_unit/min/step` en catalogo y planificacion. Los triggers de inmutabilidad se recrean dentro de la misma transaccion; el runner conserva el snapshot `.pre-v18`, `foreign_key_check` y `SCHEMA_TOO_NEW`. Se agenda una descarga completa del catalogo (`catalog_force_full`).
- Laboratorio `apps/local-runtime/scripts/f05c0-sqlite-history.mjs`: el runtime anterior (`571ed9d56`, v17) escribe un almacen poblado (ventas, devolucion, carrito suspendido, cupo, folios, operaciones pendientes, identidades, plantillas, trabajo UNKNOWN, configuracion de perifericos); el runtime actual lo migra. Verifica filas y bytes de cada tabla sin cambio salvo la escala x1000, operaciones firmadas intactas (payload y `consumption` numerico sin `quantityContract`), atomicidad ante fallo, y que el runtime anterior responde `SCHEMA_TOO_NEW`. Resultado: HISTORY LAB OK.
- Vectores compartidos: 32 (25 + 7 de limites/forma canonica) con resultados identicos en JS y Rust.
- Rust completo: 146 pasan, 0 fallan, 7 ignoradas (laboratorios que corren aparte).

### CP2-B - Motor autonomo, cupos y consolidacion: APTO en laboratorio (PostgreSQL desechable)
- Mismo motor: `cart_add_qty` (cantidad explicita; `None` solo para pieza), `cart_set_qty_text`, `cart_quote_line`, `cart_add_weight`. Importes en milesimas por centavos, mitad hacia arriba por linea. 0.850 kg x 89.90 = 76.42; cupo 5 -> 4.150. Doscientas ventas de 0.001 no derivan.
- Excepcion historica conservada: pieza sin control de existencias acepta fracciones. Edge y contingencia rechazan medidos (`FRACTIONAL_NOT_AVAILABLE_IN_MODE`). Devoluciones fraccionarias sin conexion: `FRACTIONAL_REFUND_NOT_AVAILABLE` (CP4).
- Central: `pos_terminal_stock_quota` y su bitacora a `numeric(14,3)` (migracion `20270218000000`), trigger que exige enteros para pieza. Capacidad `x-runly-quantity: exact-v1`: un cliente sin ella no recibe articulos ni cupos medidos; una venta medida sin `quantityContract` se rechaza `UNIT_NOT_SUPPORTED_OFFLINE` (GRAVE).
- Suites PostgreSQL (`verify-f05c0-autonomous.mjs`): cupos, sincronizacion comercial, devoluciones, recorrido en linea CP1 y 6 pruebas nuevas de consolidacion fraccionaria (venta, reintento sin duplicado, dos terminales con cupos independientes, agotamiento exacto, consumidor incompatible).

### CP2-C - Interfaz, bascula y documentos: NO VERIFICADO EN BINARIO
Implementado: fila de captura (`ui/pos-quantity.js`) con unidad, precio por unidad, minimo, incremento, disponibilidad e importe previo; el escaneo de un articulo medido no agrega nada; Enter en la fila agrega la linea y no abre cobro; teclado numerico tactil; lectura de bascula en dos pasos ("Leer bascula", "Aplicar peso") con las reglas de `scale::check_for_sale` (autorizada, valida, estable, vigente 3 s, minimo e incremento, un uso por lectura). Comprobante estandar, plantilla, ESC/POS (`receipt.rs`, `receipt_template.rs`, `receipt-layout.js`) y pantalla de cliente muestran cantidad exacta y unidad. Las pruebas Rust cubren el motor y las reglas de peso (9 en `fractional.rs`); los renderizadores tienen sus vectores JS/Rust.
Falta: ninguna de la interfaz se ejecuto en el binario real. La plantilla incompatible con aviso explicito en la UI no se agrego (se usa el formato estandar).

### CP2-D - Laboratorio integrado y rendimiento: EJECUTADO, APTO EN LABORATORIO (2026-12-14, commits locales)
Actualiza el estado anterior ("NO EJECUTADO"). Binario Windows real, debug y release-lab recompilados desde el arbol actual (preflight F04-E: buildId `a9a2b16f39caad5b`, esquema 18; debug sha256 `6227f06b...a228`, release-lab sha256 `91123a90...5300`). Resultado: `F05C0 POS LAB OK`, 44 pasos OK, 0 FAIL.

**Laboratorio.** Reescrito para poder fallar: las esperas lanzan error al vencer, un paso solo pasa con `ok === true`, cada cobro se verifica ("Venta confirmada" mas una venta nueva), los rechazos se leen solo de `#posmsg.bad` y del aviso de la fila, hay lista de pasos obligatorios, controles negativos (H1-H4) y ciclo de vida de reservas (RS1-RS5). Defectos del arnos corregidos: busqueda por prefijo que nunca encontraba el articulo, `qtySource` comparado como cadena (es un objeto), `availableText` sin escala (se compara `availableMilli`), carritos DRAFT abandonados por `clear()`, esperas siempre verdaderas, lectura de peso sin esperar "Aplicar peso" habilitado, copia de la base mientras el motor renombraba el WAL.

**Defectos de producto encontrados y corregidos.**
1. Doble descuento tras consolidar: `stock_consumption.synced` nunca pasaba a 1, asi que una venta consolidada se restaba del cupo dos veces (el cupo central ya la incluia en `consumed`). Afectaba piezas y medidos. Correccion en `quota_install` (`store/cart.rs`): al instalar un cupo mas nuevo se marcan sincronizadas las ventas ya acusadas por la instancia (el push va antes del pull). Guarda para bases anteriores a la migracion 005 (prueba `a_v4_database_with_carts_upgrades_in_place`, regresion propia detectada y corregida). Regresiones en `tests/fractional.rs` para piezas y medidos (se verifico que fallan sin la correccion).
2. Un rechazo de bascula quedaba en pantalla despues de una lectura valida (`ui/pos-quantity.js`).

**Politica de reservas (intencional, documentada).** Carrito DRAFT/READY_FOR_PAYMENT retiene su reserva; SUSPENDED la retiene hasta `SUSPEND_HOLD_MS`; `cancel` la libera localmente sin venta, consumo ni outbox y sin devolver cupo a la central; un carrito PAID no se cancela. "Limpiar" en pantalla solo suelta el puntero: el carrito sigue reteniendo hasta cancelarse. Los 2.100 kg observados en la auditoria eran un carrito abandonado en pantalla por el laboratorio mas el doble descuento (defecto 1). No se libera nada asociado a resultado desconocido (`chargeAbandon`/UNKNOWN); ese caso no es reproducible en el laboratorio y queda cubierto solo por pruebas del motor.

**Escenario financiero (oraculo independiente, BigInt).** 25 kg, cupo 5, $89.90/kg, 0.850 kg sin conexion: importe 76.42, cupo restante 4.150, existencia total 24.150, inventario libre central 20, una orden, un pago, un folio, un consumo; el segundo envio no cambia nada.

**Rendimiento (ms; 50 ventas verificadas, 30 lecturas de peso; lab local, simulador MT-SICS, PostgreSQL desechable; solo acciones completadas).**
| Medicion | debug p50/p95 | release-lab p50/p95 |
|---|---|---|
| F8 a "Venta confirmada" | 112.9 / 165.2 | 81.3 / 107.9 |
| Enter en cobro a confirmada | 27.7 / 37.5 | 17.7 / 31.4 |
| Captura (Enter a linea) | 27.9 / 41.5 | 20.9 / 49.9 |
| Vista previa (incluye 120 ms de debounce de la UI) | 144.7 / 151.5 | 136.7 / 142.1 |
| Actualizacion de carrito | 15.0 / 20.4 | 8.2 / 11.8 |
| Lectura de peso | 32.0 / 41.9 | 23.0 / 28.3 |
| Aplicar peso | 35.0 / 48.0 | 29.1 / 35.6 |
Consolidacion de 50 ventas: 3131 ms (50 ordenes, pasada debug). Objetivo 300 ms p95 desde la interfaz: cumplido.

**Regresiones (secuenciales, 2026-12-14).** OK: `cargo test` completo (sin fallos), vectores JS, verify-f05c0-online, verify-f05c0-autonomous, verify-f05c0-history (8 tablas), f05c0-sqlite-history, pos-lab, till-lab, receipt-lab, refund-lab, scale-lab, ticket-designer-lab, commerce-lab, https-lab, `build:web`, `pnpm lint`. Los fallos iniciales de pos-lab (Q1/Q2), refund-lab (R11c), scale-lab (R1), edge-pos-lab (P3-P12 y B3-*) y verify-f05c0-history eran expectativas viejas frente a los contratos de cantidades exactas (cadenas decimales, `Decimal` de Prisma, lectura de bascula aplicada por el operador, migracion CP2-B en el estado previo); se corrigieron en los laboratorios sin tocar el producto. **edge-pos-lab: queda B3-19/S8 abierto** (el census de WebView2 ve una conexion no loopback del propio WebView2); el resto de edge-pos-lab pasa con cantidades enteras.

**No cubierto.** Compatibilidad con clientes antiguos solo por `verify-f05c0-autonomous` (PostgreSQL), no por el binario. Resultado desconocido no ejercitable en el laboratorio. Edge, contingencia y devoluciones fraccionarias sin conexion siguen bloqueados (CP3/CP4). Sin migraciones nuevas en este bloque. Commits locales (sin push): `d2bde26af`, `ad6ff8b50`, `cf2af42b5`, `fa1bbdc7d`; en GitHub solo hasta `29e35e1af`.

**Dictamen CP2.** Validez del laboratorio: APTO. Reservas de carrito: APTO (comportamiento intencional documentado). POS autonomo fraccionario, bascula simulada, cupos, consolidacion, recuperacion tras reinicio y documentos: APTO en laboratorio. Rendimiento: APTO (release p95 107.9 ms). CP2 completo: CERRADO EN LABORATORIO con el binario Windows real. F05-C0, piloto y produccion siguen sin cerrar (B3-19/S8, hardware y bascula fisicos, CP3, CP4).

### Coordinacion F05-A
No se localizo Commerce Analytics: ningun commit ni documento de F05-A del dominio (el unico "F05-A" del historial es de Runly Bump, ajeno). El anexo 46 sigue provisional. Contratos afectados a coordinar: cantidades vendidas por unidad, costo por unidad, inventario.

### Bloqueos vigentes
Devoluciones fraccionarias sin conexion (CP4), Edge y contingencia fraccionarios (CP3), conversion entre unidad base y comercial, plantilla incompatible con aviso en pantalla, CP0 residual de Ticket Designer, certificacion fisica y metrologica. Produccion y piloto: NO APTO.

## 13. CP3 - Edge fraccionario (inicio 2026-12-14, commits locales)

### CP3-A - Edge permanente e inventario compartido: APTO EN LABORATORIO
**Cambios.** `cart.rs`: un registro bajo Edge ya puede agregar artículos medidos (la contingencia sigue bloqueada, CP3-C). `pos-commerce-import-service.js`: el Edge permanente (`exactShared`, solo topología `EDGE_PERMANENT`) aplica ventas medidas con el mismo motor y movimientos `Decimal` del libro; la autorización del Edge proyecta con `exact` cuando la operación firmada declara `exact-v1`; una caja sin ese contrato recibe `UNIT_NOT_SUPPORTED_OFFLINE` (antes `ITEM_UNAVAILABLE`). El Edge híbrido y la central siguen rechazando medidos (CP3-B): el catálogo que sirve un Edge híbrido no los marca vendibles. Sin migraciones.

**Evidencia (ejecución).** `verify-edge-fractional.mjs` (Edge real HTTPS, PostgreSQL desechable, dos cajas sintéticas): PASS en A0-A10: 1.000 kg con dos solicitudes de 0.600 kg simultáneas deja una venta, un pago, un folio, un movimiento y 0.400 kg; el perdedor no deja filas; reintento idempotente; carrito mixto kg+L+m+pieza consume 0.150/2.500/3.200/2; mínimo e incremento; agotamiento exacto y exceso rechazado; reinicio del Edge conserva existencias. `edge-pos-lab.mjs` paso CP3-A1 con dos procesos reales de Runly POS release-lab sobre un mismo Edge: CONFIRMED_EDGE + VOIDED INSUFFICIENT_STOCK, 0.400 kg, 0.600 KG x 89.90 = 53.94. Prueba Rust `tests/fractional_edge.rs`. `verify-edge-commerce.mjs` (enteros) PASS tras normalizar sus comparaciones a `Number` (defecto de arnés por Decimal, no del producto). edge-pos-lab: solo B3-19/S8 sigue fallando (abierto).

**No cubierto en CP3-A.** Lectura de báscula y cancelación de carrito bajo Edge desde la interfaz, litro y metro desde la interfaz real, documentos fraccionarios bajo Edge, rendimiento release Edge, compatibilidad con un binario anterior real.

### CP3-B - Delegaciones exactas Edge hibrido: APTO EN LABORATORIO (commits locales, sin push)
**Migracion** `20270220000000_edge_delegation_exact_quantities` (solo local; no aplicada a bases compartidas): `edge_stock_delegation` (assigned, consumed, returned, released, release_requested), `edge_stock_delegation_event.delta`, `edge_applied_stock.applied_assigned` y `edge_stock_release.quantity` pasan de entero a `numeric(14,3)`; el valor se conserva (5 pasa a 5.000), ninguna identidad, version, evento ni firma se reescribe. El guardian de piezas enteras (CP1) se reemplaza por `commerce_delegation_whole`: un artefacto `PIECE` nunca retiene fraccion en ningun componente. La migracion es una sola transaccion: una interrupcion revierte todo (verificado).

**Contrato.** Cantidades exactas con `Prisma.Decimal` (`exactQty`, maximo 3 decimales) en `assignStock`, `requestRelease`, `applyRelease`, `held`, `consumeEdgeDelegation` y la devolucion; `Number` ya no es autoridad. El mensaje firmado de liberacion escribe la cantidad sin ceros finales (`"5"`, `"2.5"`), identico byte a byte al formato entero historico. Negociacion: el Edge declara `x-runly-quantity: exact-v1` en cada solicitud firmada; el central responde `quantityContract: 'exact-v1'`. Un Edge sin el contrato recibe numeros enteros y NINGUNA delegacion medida (nunca se muestran milesimas como piezas); uno con el contrato recibe cadenas de escala 3. El Edge hibrido solo vende medidos despues de aprender que el central habla exact-v1 (`up.centralExact`, persistido), y su catalogo no los ofrece antes. El importador central ya no bloquea medidos de origen Edge (contingencia sigue bloqueada, CP3-C).

**Evidencia (ejecucion).** `verify-edge-fractional-hybrid.mjs` (central real HTTPS, Edge hibrido real, dos PostgreSQL desechables, cajas sinteticas): B0-B9 PASS: 25.000 kg, 10.000 delegados (libre central 15.000), venta Edge de 0.850 kg = 76.42 sin central, consolidacion una sola vez (consumo 0.850, retenido 9.150, total central 24.150, libre 15.000), reenvios sin segundo descuento (revalida el defecto de CP2-D), liberacion de 2.500 kg con ack firmado (retenido 6.650, libre 17.500), exceso sobre lo retenido rechazado, agotamiento exacto, delegacion fraccionaria de pieza y cuarto decimal rechazados, caja sin exact-v1 rechazada, compatibilidad de estado. `verify-f05c0-history.mjs`: ahora corre sobre un pre-estado poblado con delegaciones (parciales, liberaciones, eventos, aplicados, liberaciones pendientes, segunda empresa), compara 12 tablas, comprueba identidades y el guardian, y la migracion interrumpida a la mitad no deja la tabla convertida. Regresiones PASS: verify-f05c0-online, -autonomous, verify-edge-commerce, -fractional, -central, -events, -f03d-cp0, -central-panel (varias comparaciones de arnes se normalizaron a `Number`/`Decimal`: defecto del arnes por el cambio de tipo, no del producto).

**Binario Windows real.** `edge-hybrid-pos-lab.mjs` (central real HTTPS, Edge hibrido real, dos PostgreSQL desechables, dos Runly POS release-lab; buildId `a9a2b16f39caad5b`, esquema 18): RESULT PASS, incluyendo CP3B-1 a CP3B-4: venta de 0.850 kg con el central desconectado bajo la delegacion de 10.000 kg (CONFIRMED_EDGE, 76.42, Edge 9.150, central 25.000), cantidad fuera del incremento (0.855, paso 0.010) rechazada por la caja, carrito mixto 0.100 kg + pieza, consolidacion una sola vez con reenvios (consumo 0.950, total central 24.050, libre 15.000, 2 ordenes, 2 salidas), y liberacion de 2.500 kg (Edge 6.550). Tambien pasan las contingencias enteras, el respaldo y la restauracion (HC1-HC3, HD1-HD4). Confirmacion Edge hibrido en caja real: p50 89 ms, p95 138 ms (n=15, central caido). Estas pruebas difieren de las sinteticas: usan el binario real y la interfaz/motor de la caja. Las comparaciones viejas del laboratorio (H1, H3-H5, H7, HC3, HD1-HD4) fallaban por `Decimal` contra numero y se normalizaron; ademas mi primer carrito mixto movia una pieza de BULK y desplazaba esas expectativas (ahora usa un articulo sin control de existencias).

**Riesgos y bloqueos.** (1) Una pagina de administracion que mostraba `held` como numero ahora lo recibe como cadena: se ajusto la unica pantalla que lo sumaba (`EdgeEstablishmentsPanel.jsx`); `lint` y `build:web` pasan. (2) Los envios al central de un Edge ya instalado con codigo previo siguen funcionando: sin cabecera exact-v1 solo ve piezas enteras. (3) La delegacion fraccionaria exige que el central este actualizado antes que el Edge: un Edge nuevo contra un central anterior no recibe `quantityContract` y no vende medidos. (4) B3-19/S8 sigue abierto (no se reejecuto en este bloque). (5) Contingencia fraccionaria y devoluciones fraccionarias sin conexion siguen bloqueadas.

**Requisitos concretos de CP3-C.** La contingencia reserva cupos del libro del Edge: `edge_contingency_*` y la prepara/consumo de cupo nativos usan enteros; hay que (a) llevar las cantidades de la concesion de contingencia a milesimas en SQLite (`stock_quota` ya es exacto) y a `numeric` en las tablas de concesion del Edge, (b) quitar el bloqueo de `cart.rs` para contingencia y del importador (`p.contingency`), (c) probar los cupos 3.000/2.000 kg del escenario obligatorio, expiracion sin devolucion automatica, reinicio con pendientes y consolidacion unica, y (d) inyeccion de fallos para resultado desconocido (aun no reproducido en laboratorio).

**No cubierto.** Binario anterior real de central o de Edge (no hay artefacto aislado disponible: la compatibilidad se verifica contra el contrato de estado con y sin cabecera). Dos Edges con delegaciones independientes, venta central concurrente con venta Edge y liberacion concurrente con una venta no tienen caso propio todavia (cubiertos solo por el bloqueo de fila y `committedQuota`). Edge hibrido con contingencia fraccionaria sigue bloqueado (CP3-C).

## 14. CP3-C - Contingencia fraccionaria y concurrencia residual (2026-12-15, commits locales, sin push)

Commits locales: `5374bdbb4` (CP3-C0, verificador de concurrencia), `92ea612a6` (producto: contingencia fraccionaria), `2f8c817f0` (laboratorios con binario real, verificador de resultados desconocidos, medicion release). GitHub sigue en `29e35e1af`. Sin migraciones nuevas (el cupo de contingencia reutiliza `pos_terminal_stock_quota` de CP2 y `stock_quota` de SQLite, ya exactos).

### CP3-C0 - Concurrencia residual de CP3-B: APTO EN LABORATORIO
`verify-edge-fractional-concurrency.mjs` (central real HTTPS, DOS Edges hibridos reales con su PostgreSQL desechable, cajas sinteticas; operaciones lanzadas con `Promise.all`, oraculo `Decimal`): PASS en C0-1a a C0-4.
- Central contra Edge: con 25.000 kg y 10.000 delegados, una venta central de 15.001 se rechaza (`INSUFFICIENT_STOCK`); dos ventas centrales de 15.000 mas el Edge vendiendo sus 10.000 al mismo tiempo dejan exactamente una venta central ganadora, la otra rechazada, la venta del Edge aplicada, central 0.000 y delegacion consumida.
- Dos Edges independientes (sucursales A y B; un Edge por sucursal es una regla del producto): delegaciones 6.000 y 4.000 del mismo articulo; cada Edge queda limitado a su concesion (4.500 > 4.000 rechazado, 0.050 mas en el Edge agotado rechazado), consolidar ambos a la vez deja consumos 6.000 y 4.000, retenidos 0.000.
- Liberacion concurrente con ventas: liberacion de 6.000 pedida mientras dos cajas venden 3.000 y 2.000 en el Edge. El resultado depende del orden, por eso el oraculo es la conservacion: vendido + liberado + retenido = 10.000, el libro del Edge iguala lo retenido, el total central es 25.000 menos lo vendido y el acuse queda una sola vez. En la corrida, la liberacion tomo el stock primero (liberado 6.000, vendido 3.000, 2.000 rechazado por stock, retenido 1.000).
- Un acuse gastado no se reutiliza: reenviar la misma solicitud de liberacion no libera de nuevo, una liberacion nueva por encima de lo retenido es `RELEASE_EXCEEDS`, y una venta por encima del remanente se rechaza sin efectos.
- Oraculo de libro: 25.000 (33.000 la sucursal B) mas los movimientos `POS_SALE` consolidados iguala el saldo central de cada articulo.
**No se encontro ningun defecto de integridad.** Limite: la liberacion "con operaciones pendientes o desconocidas" se demuestra por construccion (el Edge libera como maximo lo que su libro conserva, y su libro ya descuenta lo vendido aunque no este consolidado), no con un caso de resultado desconocido en el Edge.

### CP3-C - Contingencia fraccionaria: APTO EN LABORATORIO (Edge permanente e hibrido)
**Cambios de producto.**
- `store/cart.rs`: se elimino el bloqueo `FRACTIONAL_NOT_AVAILABLE_IN_MODE` en contingencia; el articulo medido se vende contra el cupo exacto instalado (`NO_VALID_QUOTA` si no hay cupo, `QUOTA_EXCEEDED` si se excede).
- `edge/edge-commerce.js` (`/edge/terminals/:id/contingency`): la cantidad del cupo se entrega como cadena (antes `Number`) y un cupo de articulo medido solo se concede si el libro de ese Edge habla cantidades exactas de punta a punta (`exactShared`: Edge permanente, o hibrido cuyo central demostro exact-v1); en otro caso `409 UNIT_NOT_SUPPORTED_OFFLINE`.
- `pos-commerce-import-service.js`: se quito el bloqueo `p.contingency`; el importador del Edge consume el cupo exacto de la caja (`QUOTA_MISSING/EXCEEDED/EXPIRED` siguen aplicando) y la venta se rechaza `UNIT_NOT_SUPPORTED_OFFLINE` si el Edge no es exacto.
- Dos defectos reales del producto encontrados por el laboratorio con el binario real: (1) `contingency_cmd.rs` `edge_contingency_prepare` no enviaba `x-runly-quantity: exact-v1` al bajar `/offline-devices/sync/stock-quotas`, de modo que el Edge retenia los cupos medidos y la caja vendia con `NO_VALID_QUOTA`; (2) `grant()` evaluaba `available` con `as_i64`, de modo que un remanente fraccionario (2.150 kg) volvia invalida la concesion (`valid:false`); ahora `as_f64 > 0`.
**Autorizacion (no basta una cabecera).** Una venta medida en contingencia solo se aplica si coinciden: el contrato `exact-v1` en el sobre FIRMADO de la operacion, un cupo medido concedido por un Edge exacto (el cupo no existe de otro modo) y un cupo vigente con saldo; la cabecera del cliente solo decide que cupos recibe, nunca los crea.

**Evidencia con el binario Windows real** (`edge-permanent-lab.mjs` y `edge-hybrid-pos-lab.mjs`; dos Runly POS release-lab, Edge real, PostgreSQL desechables; paso comun `apps/local-runtime/scripts/lib/cp3c-fractional.mjs`; oraculo `Decimal` sobre filas reales del Edge y, en hibrido, del central):
- Permanente, escenario obligatorio: 25.000 kg bajo autoridad del Edge, cupo A 3.000, cupo B 2.000, compartido 20.000. Concesion con rechazo de exceso (409), ambas cajas instalan cupo exacto y su rango de folios exclusivo (CP3C-1); activacion supervisada, carrito abierto de 0.500 kg retiene (disponible 2.500), cancelar lo libera localmente sin devolver nada al Edge (CP3C-2); A vende 0.850 kg a $89.90 = $76.42, cupo A 2.150, B 2.000, compartido sin cambio (CP3C-3); exceso rechazado (A 2.151 aunque B conservaba 2.000; B 2.001), agotamiento exacto A 2.150 y B 2.000, 0.050 mas rechazado en ambas (CP3C-4); reinicio de la caja A con ventas pendientes: sigue en contingencia, cupo agotado (no resucita), devolucion bloqueada `REFUND_BLOCKED_IN_CONTINGENCY` (CP3C-5); Edge de regreso: ambas `EDGE_RESTORED`, consolidacion exacta y una sola vez aunque se repita (3 ordenes de 76.42 + 193.29 + 179.80, un pago y un comprobante cada una, 3 folios distintos, cupos consumidos 3.000 y 2.000, libro 25.000 a 20.000 con tres salidas que suman -5.000) (CP3C-6).
- Hibrido: mismo recorrido contra un Edge con 6.550 kg delegados (libre 1.550) y el central vuelve despues: CP3C-1 a CP3C-6 identicos, y CP3C-7: el central aplica las tres ventas una vez, consumo de la delegacion +5.000, total central 19.050, tres ordenes y tres movimientos.
- Resultado desconocido con binario real (CP3C-8, ambos): una venta de 0.100 kg a traves del Edge con el Edge inalcanzable queda `PENDING_VERIFICATION`; la caja pasa a `BLOCKED/UNKNOWN_RESULTS_PENDING` y no puede activar contingencia (no vende de nuevo lo comprometido); al volver el Edge la MISMA venta se confirma una vez (una orden, una salida de 0.100, libro 20.000 a 19.900). Ningun cupo ni libro se toco a mano.
- `verify-edge-fractional-unknown.mjs` (Edge real, PostgreSQL desechable, caja sintetica): fallo ANTES del commit (Edge caido, nada llega, 25.000 intactos; reenvio aplica una vez 76.42), commit confirmado con respuesta perdida (el Edge ya tiene la venta y el stock; el reenvio con la misma identidad no duplica orden, pago, folio ni movimiento), reinicio del Edge con operacion comprometida y tres reintentos simultaneos (mismo veredicto), operacion rechazada (30.000 > 23.250) con el mismo veredicto al reenviarla y sin efectos, oraculo final 23.250 kg con tres ordenes y -1.750. La perdida de respuesta se simula del lado de la caja (la caja descarta la respuesta y reenvia la misma operacion); no se uso un proxy que pierda la respuesta en la red, y la caja con resultado desconocido del lado cliente la cubre CP3C-8 con el binario real.
**Rendimiento (release-lab, binario `b35b316160b81784`, esquema 18, condiciones: una caja, contingencia, cupo medido, IPC real hacia Rust + SQLite + outbox):** 50 ventas verificadas de 0.050 kg, confirmacion (chargeBegin + charge) p50 13 ms, p95 15 ms, objetivo 300 ms; las 50 se consolidan una sola vez al volver el Edge (50 ordenes, 50 salidas, -2.500 kg) en 3 681 ms contando el apreton de manos de retorno supervisado. Esta medicion NO es la de la interfaz con teclado de CP2-D (F8 a "Venta confirmada", p95 79.3 ms en release con 50 ventas, mismo barrido); no se comparan entre si. El p95 de confirmacion en Edge hibrido con el central caido, del mismo barrido, fue 240 ms en la ultima corrida y 95 y 138 ms en dos anteriores (n=15, varianza entre corridas; sigue bajo 300 ms).

**Regresiones (ejecucion).** `cargo test`: 149 pasaron, 0 fallaron, 7 ignoradas (no cuentan como aprobadas; la prueba `fractional_edge` se reescribio: la contingencia ya no rechaza, exige cupo exacto). Verificadores sin ventana: `verify-edge-fractional-unknown`, `-concurrency`, `-fractional-hybrid`, `-fractional`, `verify-edge-commerce`, `-central`, `-events`, `-f03d-cp0`, `-central-panel`, `verify-f05c0-online`, `-autonomous`, `-history`: todos PASS (las primeras corridas de `-events`, `-online`, `-autonomous` y `-history` fallaron por ejecutarse desde `apps/api` en vez de la raiz; se repitieron bien). `pnpm lint` y `build:web`: OK. Laboratorio CP2-D (buildId `b35b316160b81784`): 44 OK, 0 FAIL, release p95 F8 a confirmada 79.3 ms. `edge-hybrid-pos-lab`: PASS (38 OK). `edge-permanent-lab`: PASS (32 OK; sus comparaciones de libro eran `Decimal === numero` desde CP3-A y se normalizaron a `Number`, defecto del laboratorio). `edge-pos-lab`: unica falla B3-19 (el WebView2 mantiene una conexion establecida no loopback), sigue ABIERTO junto con S8; no se investigo.

### Dictamenes independientes de CP3-C
| Area | Dictamen | Base |
|---|---|---|
| Concurrencia residual de CP3-B | APTO EN LABORATORIO | C0-1 a C0-4, Edges reales y operaciones simultaneas; sin defectos |
| Contingencia en Edge permanente | APTO EN LABORATORIO | CP3C-1 a CP3C-6, CP3C-8 y 4b/9 con binario real |
| Contingencia en Edge hibrido | APTO EN LABORATORIO | CP3C-1 a CP3C-8 con binario real y central real |
| Cupos fraccionarios | APTO EN LABORATORIO | exactitud milesima, aislamiento entre cajas, agotamiento exacto, reservas de carrito conservadas |
| Resultados desconocidos | APTO CON CONDICIONES | caja real (CP3C-8) y Edge con fallos inyectados; la perdida de respuesta es del lado de la caja, no de la red; sin caso de central desconocido durante consolidacion hibrida |
| Consolidacion | APTO EN LABORATORIO | una sola vez, repetida, tres niveles en hibrido |
| Integridad comercial | APTO EN LABORATORIO | un pago, un folio y un movimiento por venta; sin doble descuento |
| Rendimiento | APTO CON CONDICIONES | p95 15 ms (IPC) y 79.3 ms (interfaz, CP2-D); falta la medicion release de consolidacion autonoma y concurrentes/impacto de sincronizacion (CP3-D) |

### No cubierto y bloqueos restantes de CP3-C
- B3-19/S8 abiertos (WebView2). Instalador firmado, DPAPI/TPM, hardware y bascula fisicos, Android: sin cambio.
- Compatibilidad con un binario anterior real (central, Edge o caja): no hay artefacto aislado; se mantiene la verificacion contra el contrato de estado y la negociacion de cabeceras. Pendiente para CP3-D.
- Documentos: la contingencia fraccionaria no se verifico sobre comprobante estandar, plantilla publicada, pantalla del cliente ni reimpresion con kg (solo ventas y cupos); el aviso explicito de plantilla incompatible sigue pendiente. Pendiente para CP3-D.
- Recuperacion con paquetes de recuperacion del Edge con ventas de contingencia fraccionaria sin consolidar: no se ejecuto. Pendiente para CP3-D.
- El cupo no se devuelve por expiracion (regla vigente de F03-D); no se agrego un caso que fuerce un cupo vencido con fraccion.
- Medicion release de consolidacion autonoma de CP2 y rendimiento de ventas concurrentes e impacto de sincronizacion: CP3-D.
- Devoluciones fraccionarias sin conexion: bloqueadas hasta CP4 (`FRACTIONAL_REFUND_NOT_AVAILABLE`); en contingencia toda devolucion esta bloqueada.

### Requisitos concretos de CP3-D
1. Barrido integral: pos-lab, till-lab, receipt-lab, refund-lab, scale-lab, ticket-designer-lab, commerce-lab, https-lab y device hub sobre el binario actual; B3-19/S8 sin nuevas investigaciones.
2. Un binario anterior real aislado (central o Edge o caja) en el laboratorio para la matriz de compatibilidad, o documentar el limite con evidencia.
3. Documentos con cantidades fraccionarias bajo Edge y contingencia: comprobante estandar, plantilla publicada, pantalla del cliente, historial, reimpresion, y el aviso de plantilla incompatible.
4. Recuperacion: paquete de recuperacion del Edge con ventas de contingencia fraccionaria pendientes y restauracion con unidad, cantidad, generaciones, folios y firmas.
5. Mediciones release: consolidacion autonoma (CP2), ventas concurrentes en Edge, impacto de la sincronizacion sobre cajas activas; comparar solo entornos iguales.
6. Plan de CP4 (devoluciones fraccionarias sin conexion): ver la seccion 15 (emitido por CP3-D); depende de que la devolucion exacta consuma o devuelva cupo sin tocar la autoridad central.

## 14b. CP3-D - Integracion final y recuperacion (2026-12-15, commits locales, sin push)

Commits locales (todos sobre `2b64f342e`, GitHub reportado en `29e35e1af`): `a189e2b1c` (verificador de resultados desconocidos sobre transporte con perdida), `14216f7c9` (POS antiguo de solo piezas contra el Edge nuevo), `6c6f67383` (recuperacion del Edge permanente con ventas fraccionarias posteriores al respaldo), `36f7f2006` (idem hibrido), `444b43e77` (aviso explicito de diseno incompatible, producto), `d329f7663` y `456450154` (laboratorios: consolidacion release, documentos fraccionarios, pantalla del cliente). Sin migraciones nuevas. Binarios: debug y release-lab recompilados desde este arbol, build `bedad82da94b6da9`, esquema 18 (debug sha256 `ac40060b...02f8`, release-lab `dbc593ea...a85`).

### Cambio de producto (uno solo)
`store/templates.rs`: cuando el diseno nombrado por el documento SI esta instalado pero no puede componerlo (tipo equivocado o no valida), el papel dice "Formato estandar: el diseno no es compatible con este documento."; antes decia que el diseno "no esta en este equipo", que era falso. El caso de diseno ausente conserva su aviso. Importes y folio siguen saliendo del snapshot. Prueba Rust nueva en `tests/docs.rs` (ambos avisos, el folio presente en ambos).

### 1. Recuperacion del Edge con ventas fraccionarias pendientes (ejecutado, binario real)
Un cupo de contingencia medido se concede e instala ANTES del respaldo (el respaldo lo conoce). Despues del respaldo: una venta fraccionaria confirmada por el Edge, luego se pierde el Edge y la otra caja vende en contingencia supervisada, con la venta pendiente solo en la caja. Se restaura el respaldo anterior en un servidor nuevo, las cajas migran su confianza (rotacion de clave) y re-entregan.
- Permanente (`edge-permanent-lab.mjs`, D1-D6 y D5b): 0.500 kg (Edge) + 0.400 kg (contingencia) -> dos ordenes, dos salidas por -0.900 kg, libro igual al oraculo independiente (inicial menos 0.900), sincronizaciones repetidas sin cambios, folio de contingencia conservado; la autoridad antigua sigue rechazada (D6: el servidor viejo no confirma, la venta se confirma una sola vez en el nuevo).
- Hibrido (`edge-hybrid-pos-lab.mjs`, HD1-HD4 y HD3b): 0.350 kg (Edge, ya en la central antes de la perdida) + 0.300 kg (contingencia); la central termina con exactamente 2 ordenes y 2 salidas, consumo de la delegacion +0.650 y existencia central -0.650 contra el oraculo; reenvios sin efecto; el Edge viejo es rechazado por la central (HD4).
- Limite: el cupo se concedio ANTES del respaldo. Un cupo concedido DESPUES del respaldo (el Edge restaurado no lo conoce) no se probo con cantidades; solo el rango de folios posterior al respaldo (D4b, ya cubierto desde F03-E).
- Defectos del arnes corregidos, no del producto: la serie HB de la caja 2 estaba agotada por escenarios previos (`SERIES_EXHAUSTED` es la respuesta correcta); el administrador central delega otro rango de folios por la ruta del producto. Cantidades reducidas a lo que la delegacion del laboratorio (1.450 kg) permite.

### 2. Resultados desconocidos sobre transporte real (ejecutado)
`verify-edge-fractional-transport.mjs` (central HTTPS real, Edge hibrido real, proxy de laboratorio con los mandos `refuseSale` y `dropSaleReply` en `edge-fault-proxy.mjs`; no cambia ninguna garantia del producto): X0-X6 PASS. POS->Edge cortado antes del commit (nada llega, 25.000 intactos, el reenvio aplica una vez), commit del Edge con respuesta perdida (la caja reintenta y recibe el mismo resultado, un folio), corte Edge<->central, acuse central perdido tras consolidar (central aplica una vez, el Edge reenvia y no duplica), reinicio del Edge con tres reintentos y dos sincronizaciones simultaneas. Oraculo: 25.000 - 2.150 = 22.850; cuatro ordenes centrales por 193.29; cuatro folios distintos, igual en Edge y central. Esto complementa a `verify-edge-fractional-unknown.mjs` (perdida del lado de la caja) y a CP3C-8 (binario real).

### 3. Compatibilidad con versiones anteriores
- **Ejecutado con binario real:** POS antiguo = `c488669b5` (ultimo commit antes de CP2-A, esquema 17, solo piezas), compilado aislado fuera del repositorio, contra el Edge permanente NUEVO (`LAB_COMPAT_OLD`, paso CMP1): se aprovisiona por el asistente, vende piezas (CONFIRMED_EDGE, folios propios), no puede agregar el articulo medido (ni como 1 pieza ni como 0.850: `INVALID_QTY`), el carrito no contiene linea, los 25.000 kg quedan intactos y ninguna orden contiene kg.
- **Ejecutado contra contrato (no con binario antiguo):** central nueva con Edge anterior y Edge nuevo con central anterior: la negociacion exact-v1 por cabecera/estado (CP3-B, `verify-edge-fractional-hybrid.mjs`); un Edge sin el contrato solo recibe delegaciones enteras, un central sin el no habilita medidos en el Edge hibrido.
- **NO certificado:** Edge anterior real y central anterior real. Bloqueo exacto: son codigo JavaScript con `node_modules` y Prisma del arbol actual; reconstruir `c488669b5` de `apps/api` en un directorio aislado exigiria un cliente Prisma y migraciones del esquema anterior y un segundo PostgreSQL con ese esquema; no se hizo. POS antiguo contra central nueva, y actualizacion con ventas y concesiones pendientes, sin ejecutar con binario antiguo (la actualizacion de esquema SQLite 17->18 con datos esta cubierta por `f05c0-sqlite-history.mjs` y `f05c0_history.rs`, no por el POS antiguo).

### 4. Documentos e interfaz bajo Edge (ejecutado, caja real)
- `CP3D-DOC` (permanente e hibrido): la venta fraccionaria de contingencia (0.850 kg x 89.90 = 76.42) muestra en la vista previa el folio, "0.85 kg x 89.90" y 76.42 con el diseno publicado que su snapshot nombra, sin aviso de formato estandar; la copia de reimpresion lleva las mismas lineas mas su marca y difiere de la original; el historial de la caja lista la venta.
- `CP3D-DISP` (hibrido): la pantalla del cliente de la caja real muestra la linea medida de 0.500 kg con el carrito abierto en contingencia.
- Ya cubierto antes del CP3-D: captura manual, bascula simulada, cancelacion de carrito y recibo estandar fraccionario en `f05c0-pos-lab.mjs` (F1-F6, R2); la recuperacion no repite comprobantes ni cajon (HP3 y F6).
- Sin ejecutar: ESC/POS de un comprobante FRACTIONAL contra un receptor controlado (los pasos de receptor existentes imprimen ventas por pieza), y reproduccion estandar contra fiel de un comprobante historico fraccionario (la logica existe en `docs.rs`, probada con piezas).

### 5. Rendimiento release (build `bedad82da94b6da9`, esquema 18, una caja, laboratorio local)
| Medicion | n | p50 | p95 | Nota |
|---|---|---|---|---|
| Interfaz: F8 a "Venta confirmada", POS autonomo | 50 | 66.8 ms | 74.2 ms | `f05c0-pos-lab.mjs` P1, <300 |
| Interfaz: Enter (cobro) a confirmada | 50 | 12.3 ms | 15.8 ms | idem |
| Captura manual de kg / aplicar peso / actualizar carrito | 50/30/50 | 13.9 / 27.5 / 4.6 ms | 31.6 / 34.5 / 5.4 ms | idem |
| Consolidacion autonoma 50 ventas (HTTPS, central de laboratorio) | 50 | 2525 ms total | n/a | P2 nuevo; debug 2375 ms |
| Contingencia, confirmacion por IPC (Edge permanente) | 50 | 14 ms | 15 ms | NO es la interfaz: chargeBegin + charge sobre IPC |
| Retorno de contingencia + entrega de 50 ventas al Edge | 50 | 3897 ms total | n/a | incluye el apreton supervisado |
Aviso: la confirmacion desde la interfaz solo se midio en el POS autonomo; en Edge permanente, hibrido y contingencia solo hay tiempo IPC. No se midieron ventas concurrentes con cargas, impacto de la sincronizacion sobre cajas activas ni la consolidacion Edge->central de 50 ventas (el verificador de transporte la valida funcionalmente con 4 ordenes). Quedan sin cerrar.

### 6. Regresiones finales (ejecutadas secuencialmente sobre el binario actual)
- Sin ventanas: `node --test` de cantidades exactas (5/5); verificadores PostgreSQL f05c0-online, -autonomous, -history; edge-commerce, edge-fractional, -hybrid, -concurrency, -unknown, -transport, edge-central, edge-events, edge-f03d-cp0, edge-central-panel; `f05c0-sqlite-history`; `cargo test` completo (149 pasaron, 0 fallaron, 7 ignoradas: las ignoradas no cuentan como aprobadas); `pnpm lint`; `build:web`.
- Laboratorios con binario real: pos-lab (57 OK), till-lab (31), receipt-lab (21), refund-lab (21), scale-lab (23), ticket-designer-lab (11), commerce-lab (23), https-lab (21), f05c0-pos-lab/CP2-D (45), edge-permanente (34), edge-hibrido, edge-pos-lab 49 OK y 1 FAIL: B3-19 (conexion no loopback de WebView2, sin cambio; B3-19/S8 siguen abiertos).
- Incidente propio: se corrio `pnpm build` de `apps/desktop` por error (compila el instalador del ERP en `src-tauri/target`, ignorado por git); sin efecto en el repositorio.

### Dictamenes independientes de CP3-D
| Area | Dictamen | Base |
|---|---|---|
| Edge permanente | APTO EN LABORATORIO | CP3-A/C, D5b, documentos, regresiones |
| Edge hibrido | APTO EN LABORATORIO | CP3-B/C, HD3b, documentos, pantalla del cliente |
| Contingencia | APTO EN LABORATORIO | CP3C-1..9 y recuperacion con venta pendiente |
| Delegaciones | APTO EN LABORATORIO | CP3-B, C0, HD3b; sin doble descuento |
| Concurrencia | APTO EN LABORATORIO | C0-1..4; sin medicion de cargas concurrentes |
| Recuperacion | APTO CON CONDICIONES | respaldo anterior + ventas pendientes ejecutado en ambos Edge; cupo concedido tras el respaldo sin probar con cantidades |
| Resultados desconocidos | APTO EN LABORATORIO | X0-X6 sobre transporte con perdida + U0-U6 + CP3C-8 |
| Compatibilidad | APTO CON CONDICIONES | POS antiguo real contra Edge nuevo; Edge/central antiguos no certificados (bloqueo documentado) |
| Documentos | APTO CON CONDICIONES | vista previa, copia, historial y pantalla con kg; falta ESC/POS fraccionario contra receptor y reproduccion historica fiel con kg |
| Rendimiento | APTO CON CONDICIONES | p95 74.2 ms (interfaz, autonomo) y 15 ms (IPC, contingencia); faltan interfaz en Edge, concurrencia, impacto de sincronizacion, Edge->central x50 |
| Cierre tecnico de CP3 | APTO CON CONDICIONES (laboratorio) | las condiciones son las filas anteriores y B3-19/S8 |

## 15. Plan de CP4 - Devoluciones fraccionarias (sin iniciar; requiere autorizacion)

Alcance: devolver cantidades medidas (kg, L, m) en el POS autonomo, en el Edge compartido entre cajas y en la central, sin tocar CP1-CP3. Sigue bloqueado hasta entonces `FRACTIONAL_REFUND_NOT_AVAILABLE` y TODA devolucion en contingencia (`REFUND_BLOCKED_IN_CONTINGENCY`); CP4 no cambia la segunda regla.

### Punto de partida (del codigo, no de informes)
- `receipt.rs` arma las lineas de devolucion con `unit: String::new()` (el comprobante de devolucion no muestra unidad); `edge_refund.rs` y `store/refund*.rs` operan en piezas enteras.
- La central y el Edge ya hablan exact-v1 para ventas; la devolucion por pieza de F02-E2 usa el identificador de la venta original y la linea original.

### Reglas de diseno
1. **Cantidad devolvible por linea = vendida - ya devuelta**, en milesimas enteras (SQLite/Rust) y `Decimal` (PostgreSQL); unidad inmutable igual a la de la linea original; no se acepta otra unidad ni redondeo.
2. **Importe exacto de residuos**: el importe de una devolucion parcial se asigna por linea con reparto de mayor resto en centavos sobre (precio unitario x cantidad), impuestos incluidos, de modo que la suma de todas las devoluciones parciales de una linea sea EXACTAMENTE el total de la linea; la devolucion que agota la cantidad toma el residuo. Un oraculo independiente de dinero comprueba la suma en cada escenario.
3. **Inventario**: Edge permanente: entrada exacta al libro del Edge; hibrido: la entrada es del Edge y se concilia con la central por el mismo canal idempotente de consumo (la delegacion registra la devolucion; el cupo autonomo NO se restituye por devolucion: regla vigente de F03-D). POS autonomo: la devolucion fraccionaria sin conexion queda como operacion pendiente que repone existencias en la central al consolidar, nunca sube el cupo.
4. **Identidad e idempotencia**: operacion `commerce.refund.commit` con identidad propia, cantidad canonica en cadena y contrato exact-v1 en el sobre firmado; reintentos y respuestas perdidas resuelven al mismo resultado; un resultado desconocido bloquea nuevas devoluciones de esa venta hasta reconciliar.
5. **Entre cajas bajo Edge**: la caja B devuelve una venta de la caja A consultando la autoridad del Edge (venta, cantidad devuelta); dos devoluciones simultaneas de la misma linea se serializan por el bloqueo de fila del Edge; la segunda recibe `REFUND_EXCEEDS`.
6. **Documentos**: comprobante de devolucion con cantidad, unidad e importe; disenos publicados con el mismo aviso de incompatibilidad de CP3-D; la reimpresion usa la version del diseno de la devolucion.
7. **Contratos de Analytics (para F05-A, sin implementarlos)**: cada evento de devolucion lleva venta original, linea, unidad, cantidad canonica, importe, indicador de residuo y origen (caja, Edge, central); las consultas futuras no reinterpretan cantidades historicas.

### Checkpoints
- **CP4-A (central y contratos)**: validadores exact-v1 de devolucion en `pos-commerce-import-service.js` y `edge-commerce.js`, migracion solo si hace falta almacenar cantidad devuelta fraccionaria (hoy la columna de cantidad es `Decimal` para ventas; auditar la de devoluciones), verificador PostgreSQL con reparto de residuos (propiedad: suma de parciales = total de linea) y compatibilidad con consumidores de piezas (no ven medidas como devolvibles).
- **CP4-B (motor Rust y POS autonomo)**: devolucion fraccionaria offline contra la venta propia y contra una venta consolidada, residuo, documentos; reservas de cupo intactas; laboratorio con binario real (extiende `refund-lab.mjs` y `f05c0-pos-lab.mjs`).
- **CP4-C (Edge permanente e hibrido)**: devolucion entre cajas, concurrencia sobre la misma linea, consolidacion central de devoluciones, recuperacion con respaldo anterior a una devolucion; resultados desconocidos con el transporte con perdida de CP3-D.
- **CP4-D (cierre)**: barrido integral igual al de CP3-D, medicion release de confirmacion de devolucion por interfaz (objetivo 300 ms p95, >=50 operaciones), dictamenes, documentacion.

### Criterios de aceptacion
Existencia total, libre central, cupo, reserva y consumo cuadran contra el oraculo despues de cada devolucion; una devolucion = un pago de salida, un folio, un movimiento de inventario; reintentos sin efectos; contingencia sigue sin devoluciones; ventas por pieza intactas; cada defecto del arnes distinguido de los del producto.

### Riesgos
Redondeo de residuos con impuestos incluidos (dos tasas en una venta); devolucion de una venta consolidada por otra caja bajo Edge hibrido con la delegacion ya liberada; compatibilidad con cajas antiguas que no entienden la devolucion medida (deben quedar bloqueadas y explicarlo).

## 16. CP4 - Devoluciones fraccionarias (2026-12-15, commits locales, sin push)

Cierre parcial de CP4. Commits locales: `28b462c96` (CP4-A: motor Rust, lado registro del Edge, importador central, interfaz), `ceb5a3cff` (CP4-B: laboratorio con el binario Windows real), `1ce2ab7f6` y el commit del verificador hibrido (CP4-C), el commit de rendimiento release y el de expectativas del laboratorio CP2-D. Sin push, sin migraciones nuevas (la columna `refund_line.qty` ya guardaba milesimas; PostgreSQL ya era `Decimal`). Binarios: debug y release-lab con build `00e2ed007d00d060`, esquema 18.

### Politica implementada
- Una devolucion de una linea medida usa milesimas enteras (Rust/SQLite) y cadenas canonicas con tres decimales en el protocolo; el sobre firmado lleva `quantityContract: "exact-v1"` solo si alguna linea es medida. Sin ese contrato la central rechaza (`LINES_INVALID` / `UNIT_NOT_SUPPORTED_OFFLINE`); una pieza nunca acepta fraccion.
- El importe sigue el reparto acumulado half-up del motor existente (`refund_line`): importe = asignacion(total, devuelto+q) - asignacion(total, devuelto). No se cambio ninguna regla de piezas. El oraculo independiente (BigInt) coincide: 0.850 kg x 89.90 = 76.42; 0.300 kg = 26.97; restante 0.550 kg = 49.45; 121 x 0.007 + 0.003 kg suman exactamente 76.42.
- La unidad se toma de la linea de la venta original (`l["unit"]`), no del catalogo actual. Se corrigio un defecto latente: una linea de 1.000 kg se trataba como pieza.
- Una devolucion no restituye cupo autonomo ni libera existencias de otra terminal; solo las piezas RESALABLE vuelven al libro del outlet (o al Edge, que las retiene en su delegacion: `returned` + RETURNED, nunca devuelve autoridad a la central).
- Toda devolucion en contingencia sigue bloqueada (`REFUND_BLOCKED_IN_CONTINGENCY`); se mantiene la compuerta de `pos.rs`.

### Evidencia (ejecutada)
| Alcance | Prueba | Resultado |
|---|---|---|
| Motor Rust | `tests/fractional_refund.rs` (4), `refund`, `edge_refund`, `receipt`, `fractional`, `docs`; `cargo test` completo | 0 fallos |
| Central PostgreSQL | `pos-fractional-refunds-postgres.test.js` (4: 26.97 / 49.45, sucesivas hasta 76.42, 121 x 0.007 + 0.003, sin contrato exact-v1), dentro de `verify-f05c0-autonomous.mjs` (suites 6, 4, 5, 8, 4, 8 sin fallos, 1 omitida preexistente) | PASS |
| POS autonomo, binario real | `f05c0-refund-lab.mjs`: 0.300 kg = 26.97, rechazo de 0.551 / 4o decimal / float / negativo / exponente, 0.200 kg DAMAGED = 17.98, ultimo 0.350 kg agota y suma 76.42, SQLite 350/300/200 de 850, reinicio, comprobante con "0.30 kg", consolidacion (3 devoluciones, orden REFUNDED 76.42, existencias 24.800 = solo 0.650 kg RESALABLE, cupo consumido 0.850), reenvios sin efectos | 19 pasos OK |
| Edge permanente, varias cajas | `verify-edge-fractional-refunds.mjs`: caja 2 devuelve la venta de la caja 1; dos cajas devuelven 0.400 kg con 0.550 kg disponibles: una se aplica, la otra se rechaza (`REFUND_EXCEEDS_AMOUNT`); el resto agota a 76.42 y las existencias vuelven a 25.000; reenvios sin efectos; sin contrato exact-v1 se rechaza | PASS (clientes sinteticos, NO binarios Windows) |
| Edge hibrido | `verify-edge-fractional-hybrid.mjs` B10-B11: devolucion con la central desconectada, tres sincronizaciones: una devolucion, delegacion `returned` 0.300, total central 17.800, libre central sin cambio 17.500 | PASS (cliente sintetico) |
| Rendimiento release (build 00e2ed007d00d060) | 50 devoluciones verificadas de 0.050 kg, confirmacion IPC incluyendo PIN de supervisor: p50 40.0 ms, p95 44.3 ms, max 44.6 ms (n=50, sin conexion, una sesion). F8 a "Venta confirmada" (CP2-D release): p50 65.9 ms, p95 72.0 ms (n=50). Consolidacion autonoma release de 50 ventas por HTTPS: 2493 ms, 50 ordenes | cumple 300 ms p95 (IPC, no latencia de interfaz) |

Regresiones secuenciales: `cargo test` completo 0 fallos; `packages/local-identity` 54/54; `verify-f05c0-online` (13) y `-history`; `verify-edge-commerce/-fractional/-concurrency/-unknown/-central/-events`; `f05c0-sqlite-history` (la tienda v18 es rechazada por el runtime anterior); lint; `build:web`; laboratorios refund (21), receipt (21), till (31), pos (57), scale (23), ticket-designer (11), commerce (23), https (21), CP2-D (45, release incluido), edge-permanent (34), edge-hybrid-pos (41). `edge-pos-lab`: una primera corrida abortó por un tiempo de espera de `locator.fill` tras 21 pasos; la repeticion llega al final con una sola falla, B3-19 (conexion WebView2 no loopback, abierto junto con S8). Defectos del laboratorio corregidos: CP2-D F2/G1 esperaban el bloqueo ya retirado; `f05c0-refund-lab` siembra existencias por la asignacion real del catalogo e instala la proyeccion de saldo porque el esquema del laboratorio no trae disparadores.

### No verificado en CP4 (pendiente, declarado)
- Dos cajas Windows reales devolviendo bajo Edge permanente e hibrido (solo clientes sinteticos con la misma fixture; el binario real solo se probo en POS autonomo).
- Resultados desconocidos de devolucion con el proxy de fallos (perdida de respuesta POS-Edge y Edge-central); el unico control es la idempotencia por reenvio.
- Cupo concedido DESPUES del respaldo del Edge y restauracion (pendiente critico de CP3-D, no ejecutado).
- ESC/POS fraccionario contra receptor controlado y reproduccion historica fiel de un comprobante en kg tras cambiar plantilla y logotipo; el comprobante estandar de la devolucion muestra cantidad y unidad.
- Latencia desde la interfaz (clics) de la confirmacion de devolucion, de la venta Edge y de la contingencia; ventas concurrentes bajo carga, impacto de sincronizacion sobre cajas activas y consolidacion Edge-central de 50 operaciones.
- Reglas de residuo con dos tasas de impuesto en una misma linea; Edge y central anteriores reales (solo negociacion de contratos).

### Contrato para Commerce Analytics (F05-A, sin implementar)
Fuente de verdad por evento: `pos_order_line` (cantidad, `quantityUnit`, precio e importes historicos), `pos_refund_line` (cantidad devuelta, importe, impuesto, `disposition`, `stockRestored`), `pos_cash_movement` y `catalog_stock_movement` (POS_SALE / POS_REFUND). Reglas: no sumar nunca unidades distintas (se agrupa por producto y unidad); ventas netas = importe vendido - importe devuelto (importes ya repartidos al centavo); cantidad neta = vendida - devuelta por unidad; el costo historico no se infiere (si no existe en la linea es nulo y la utilidad queda sin dato); existencias = libro del outlet + cupos autonomos + delegaciones del Edge, distinguiendo total, libre central, cupo, reserva y consumo; operaciones pendientes = outbox del dispositivo y `PosCommerceInbox` con estado `WAITING_DEPENDENCY` o `RECONCILE`; diferencias entre central, Edge y terminal se leen del inbox y de `edge_stock_delegation` (assigned, consumed, released, returned).

### Limpieza de recursos propios
Se elimino el arbol de scratchpad `...\scratchpad\old` (1.4 GB, extraccion del POS anterior `c488669b5`, propia, sin procesos activos) y los 14 `reg-*.log` de TEMP (78 KB). La evidencia de compatibilidad (hash, esquema 17 y resultado 3/3) queda en la seccion 14b y en `f05c0-sqlite-history`. No se toco `.artifacts/` ni otros archivos de TEMP.

### Dictamenes CP4
| Area | Dictamen |
|---|---|
| Devoluciones autonomas (POS Windows real) | APTO EN LABORATORIO |
| Edge permanente (central + Edge reales, cajas sinteticas) | APTO CON CONDICIONES (falta binario Windows real) |
| Edge hibrido (idem) | APTO CON CONDICIONES |
| Devoluciones entre cajas | APTO CON CONDICIONES (concurrencia verificada con cajas sinteticas) |
| Cantidades e importes exactos | APTO EN LABORATORIO |
| Inventario | APTO EN LABORATORIO |
| Delegaciones | APTO CON CONDICIONES |
| Recuperacion con respaldo previo | NO VERIFICADO |
| Resultados desconocidos | NO VERIFICADO (solo idempotencia por reenvio) |
| Documentos | PARCIAL (comprobante estandar con unidad; faltan ESC/POS y reproduccion fiel) |
| Rendimiento | APTO CON CONDICIONES (IPC release; faltan mediciones desde la interfaz y bajo carga) |
| Cierre del motor comercial fraccionario | NO CERRADO: las devoluciones fraccionarias existen en los tres motores, pero faltan las verificaciones listadas |

F05-C0, piloto, produccion y certificacion fisica y metrologica siguen NO APTO. Pendientes independientes: CP0 residual de Ticket Designer, F05-A, conversion entre unidad base y comercial, compatibilidad no verificada, bloqueos de piloto, B3-19/S8.

## 17. Cierre final de F05-C0 (2026-12-15, commits locales sin push)

Alcance: cerrar las verificaciones pendientes de CP4 sin tocar el motor. Commits: `2f8d3eb15` (vectores multi-impuesto), `1d336f386` (resultados desconocidos de devolucion), `f7b3baea8` (dos cajas Windows reales, Edge permanente), `1b9dcce1f` (dos cajas Windows reales, Edge hibrido con la central desconectada), `9813d2a9c` (recuperacion con cupo posterior al respaldo). Solo laboratorios y pruebas: ningun cambio de producto ni migracion nueva. GitHub sigue en `29e35e1af`.

### 17.1 Evidencia nueva (ejecutada)

| Tema | Evidencia | Resultado |
|---|---|---|
| Devoluciones entre cajas, Edge permanente | `edge-pos-lab` CP4-C1..C4: caja A vende 0.850 kg, caja B localiza la venta y devuelve 0.300 kg (26.97); ambas piden 0.400 kg de 0.550 kg restantes: una sola se confirma; el resto se devuelve desde la caja ganadora; suma 76.42 | OK; solo falla B3-19 (abierto) |
| Devoluciones entre cajas, Edge hibrido con central desconectada | `edge-hybrid-pos-lab` CP4H-1..4: mismo recorrido, luego reconexion y tres sincronizaciones: una orden, 3 reembolsos = 76.42 (REFUNDED), delegacion consumida 1.800, devuelta 0.850, retenida 6.550, central 24.050, Edge 6.550 | OK (45 pasos, PASS) |
| Resultados desconocidos de devolucion | `verify-edge-fractional-refund-transport.mjs` Y0..Y6 sobre central real + Edge hibrido real + proxy de perdida: corte antes del commit, commit con respuesta perdida (mas reintento rival de 0.400 kg rechazado), central fuera de linea, acuse central perdido, reinicio con 3 reintentos y 2 sincronizaciones simultaneas; reembolsos 26.97+17.98+13.49+17.98 = 76.42, identidades intactas, sin duplicados | OK con caja sintetica, no el binario Windows |
| Multi-impuesto | `f05c0-refund-multitax.test.js` + `fractional_refund.rs`: 7 lineas (0/8/16 %, incluido/excluido, descuento, linea de un centavo, 0.333 kg, 7.777 kg), estrategias de devolucion sucesivas/primas/mixtas, mas de 5000 pasos, oraculo independiente, paridad Rust/JS, sin residuales negativos, sin REFUND_ROUNDING | JS 2/2, Rust 5/5 |
| Recuperacion con cupo posterior al respaldo | `edge-permanent-lab` D5c: cupo KG 0.600 concedido tras el respaldo, venta de 0.250 kg en contingencia (CONFIRMED_LOCAL), linea de 0.400 kg rechazada por el cupo; con el respaldo anterior restaurado el Edge CONSERVA la venta como IN_RECONCILIATION / QUOTA_EXCEEDED | OK (comportamiento seguro, ver 17.2) |
| Regresion del laboratorio permanente | `edge-permanent-lab` completo, incluidos D5b (reentrega de 0.500 kg y contingencia 0.400 kg tras restaurar) y D6 (autoridad antigua rechazada) | 35 OK, PASS |

### 17.2 Hallazgo de recuperacion (limite, no defecto de integridad)

Un cupo fraccionario concedido DESPUES del respaldo no existe en el Edge restaurado. La venta de contingencia hecha con ese cupo no se acepta ni descuenta existencias: el Edge la deja en reconciliacion (`QUOTA_EXCEEDED`, "0 de cupo pendiente"), no se crea orden, el libro queda en el oraculo y la caja permanece en RECONCILING. No hay duplicacion de dinero, stock ni autoridad. Pero la operacion legitima no se recupera sola: requiere que el administrador vuelva a conceder el cupo y resuelva la reconciliacion. Reatestar cupos desde la caja (como ya se hace con los rangos de folios) seria una funcionalidad nueva y no se implemento. Queda como limite documentado de recuperacion, apto con condiciones.

### 17.3 No ejecutado (pendiente de certificacion, sin inventar bloqueos)

- **Documentos:** ESC/POS con cantidades fraccionarias contra receptor controlado, y reimpresion fiel de una venta en kg tras cambiar plantilla y logotipo (reinicio incluido). Existe evidencia parcial anterior: vista previa del comprobante de devolucion con "0.30 kg" (refund-lab A8), reimpresion con marca de copia y aviso de plantilla incompatible (CP3D-DOC, `tests/docs.rs`).
- **Rendimiento en una sola corrida release:** devolucion desde la interfaz (clics), ventas Edge desde la interfaz, ventas concurrentes con dos cajas bajo carga, sincronizacion con cajas activas y consolidacion Edge-central de 50 operaciones. Solo hay mediciones IPC release (devolucion p50 40.0 / p95 44.3 ms, n=50) y de interfaz de CP2-D (F8 a venta confirmada p95 72.0 ms, n=50), mas p95 146 ms con 15 muestras de confirmacion Edge hibrido (debug; una corrida aislada dio 513 ms con carga del equipo y se repitio).
- **Devoluciones con el binario Windows y proxy de perdida:** los resultados desconocidos se probaron con caja sintetica sobre transporte real.
- **Compatibilidad:** sin cambios; POS antiguo real certificado en CP3-D; Edge y central antiguos no certificados.
- **B3-19 / S8:** abiertos.

### 17.4 Dictamenes finales

| Area | Dictamen |
|---|---|
| Ventas y devoluciones exactas | APTO EN LABORATORIO (motor, vectores multi-impuesto, paridad Rust/central) |
| POS autonomo | APTO EN LABORATORIO |
| Edge permanente | APTO EN LABORATORIO (dos cajas reales) |
| Edge hibrido | APTO EN LABORATORIO (dos cajas reales, central desconectada y consolidacion) |
| Contingencia | APTO EN LABORATORIO; devoluciones siguen bloqueadas |
| Concurrencia | APTO EN LABORATORIO |
| Delegaciones | APTO EN LABORATORIO (consumida/devuelta/retenida conservadas) |
| Recuperacion | APTO CON CONDICIONES: operaciones y cupos previos al respaldo recuperados; cupo posterior retenido en reconciliacion (17.2) |
| Resultados desconocidos | APTO CON CONDICIONES: probado en transporte real con caja sintetica |
| Documentos | APTO CON CONDICIONES: pendientes ESC/POS fraccionario y reimpresion historica tras cambio de plantilla |
| Compatibilidad | APTO CON CONDICIONES: POS antiguo real; Edge/central antiguos sin certificar |
| Rendimiento | APTO CON CONDICIONES: IPC y componentes bajo 300 ms; corrida integral release pendiente de certificacion |

**Cierre de F05-C0: APTO CON CONDICIONES en desarrollo y laboratorio.** Las garantias criticas de integridad (sin duplicar dinero, stock ni autoridad en ventas, devoluciones, delegaciones, contingencia, recuperacion y resultados desconocidos) estan demostradas. Siguen separados y sin cerrar: certificacion fisica y metrologica, compatibilidad con Edge/central anteriores, distribucion y piloto (NO APTO), CP0 residual de Ticket Designer, F05-A Commerce Analytics, conversion entre unidad base y comercial, y B3-19/S8.

## 18. Entrega 1 - Commercial Foundation Closeout (registro de continuidad, 2026-12-15, commits locales sin push)

Punto de partida `ff7ad96aa`. Este registro es el unico de continuidad de la Entrega 1; actualizarlo en lugar de crear otro.

### 18.1 Hecho y verificado

| Tema | Evidencia | Commit |
|---|---|---|
| D5c/D5d recuperacion con cupo posterior al respaldo: nota obligatoria (400), reintento antes de re-conceder deja la venta retenida, tras re-conceder el cupo un reintento la aplica una vez (1 orden, 1 movimiento), segundo reintento 409, resoluciones auditadas. Sin cambios de producto | `edge-permanent-lab` D5d, PASS (cajas Windows reales) | `2bde0ca97` |
| D5e sin autoridad: un cupo de 100000 kg se rechaza (409 INSUFFICIENT_STOCK), nada se reserva, la venta sigue retenida con su motivo y recuperable | `edge-permanent-lab` D5e, PASS | `7fd6c1dd8` |
| R06 central (online): cancelacion comercial de venta confirmada. Registro independiente `pos_sale_cancellation` (unico por venta), mismo folio visible (el comprobante CANCELLATION repite el folio; el indice unico lo excluye como REPRINT), leyenda CANCELADO, motivo obligatorio, permiso `pos.sales.cancel`, compensacion completa por el motor de devoluciones (efectivo de la caja ABIERTA, existencias, asignaciones), referencia manual para pagos externos, idempotente y sin carrera. Ventas con devoluciones previas, ya canceladas o con autoridad DEVICE/EDGE se rechazan | `apps/api/scripts/verify-pos-cancellation.mjs` (base desechable, todas las migraciones desde cero): 4/4 cancelacion, 13/13 retail, devoluciones 4/4 + 4/4, local-identity 56/56 | `6a6aefdee` |
| R06 UI: Cancelar venta desde el detalle (resumen, motivo, referencias, caja abierta, comprobante), CANCELADO en historial y detalle | lint, `build-web` | `3ebda238f` |
| R08 central (online): politica `pos_print_policy` terminal > sucursal > empresa, desde 2026-12-28 cada regla solo cuenta lo emitido despues de activarse (`mandatory_since`, por tipo; editarla o precisarla conserva la fecha, y una regla anterior sin fecha sigue contando todo el turno), obligacion derivada del comprobante (se crea en la misma transaccion que la operacion, sin ventana), estados PENDING/QUEUED/FAILED, ejemplares contados por trabajos SUBMITTED (nunca se afirma salida fisica), excepciones auditadas `pos.print.exception`, una falla no toca la venta | `pos-print-policy-postgres.test.js` 4/4 | `3eb09c226` |
| R08 UI: pestana Impresion en la administracion POS y banner de pendientes en Caja (imprimir, excepcion) | lint, `build-web` | `5ae5d4a37` |
| R06 sobre de comercio y Windows/Edge: el sobre `runly.refund/v1` lleva `cancellation:{saleFolio}` firmado; el importador (central, Edge, consolidacion Edge->central) solo acepta cobertura total de lineas vivas, sin devoluciones previas, una vez (si no, RECONCILE `CANCELLATION_NOT_FULL`/`ALREADY_CANCELLED`); crea comprobante CANCELLATION con el folio de la venta y fila `pos_sale_cancellation` (source EDGE/DEVICE), nunca un documento REFUND. Rust (`refund_confirm`, `edge_refund_prepare`) y ticket 'VENTA CANCELADA'. Clasificacion para Analytics: la fila `pos_sale_cancellation` es el discriminador; una cancelacion nunca cuenta tambien como devolucion | `pos-device-cancellation-postgres.test.js` 2/2, `cargo test --test refund` 11/11, edge_refund 4/4 | `37e23643d`, `2606098c4` |
| R06 UI caja Windows: boton 'Cancelar venta completa' (standalone y Edge) en `ui/refund.js` | edge-pos-lab R06-1 PASS (cancelacion desde la UI real de la caja 1 a traves de Edge: folio de la venta, un comprobante CANCELLATION, sin documento REFUND, existencias +1 una vez) | `60e321e13` |

### 18.2 NO hecho (siguiente accion marcada con >)

- R06: pendientes laboratorio hibrido/permanente con cancelacion concurrente vs devolucion, resultados desconocidos y recuperacion desde respaldo. La cancelacion central sigue rechazando ventas con autoridad DEVICE/EDGE. Contingencia sigue bloqueada.
- > R08 offline: la politica no se distribuye todavia a Edge/POS autonomo (cola `print_job` con origen AUTO en Rust sin cambios); impresora principal/alternativa son datos de la politica, aun no los consume ningun transporte; permiso de reimpresion no restringido.
- Devoluciones con binario Windows y proxy de perdida; ESC/POS fraccionario contra receptor controlado; mediciones release integrales.
- Ticket Designer CP0 (editor en Edge permanente, disenos de cancelacion/corte, impresion de prueba, versiones historicas, reimpresion tras cambio de plantilla y logotipo). Hoy el comprobante CANCELLATION usa el layout compartido, no una plantilla del disenador.
- R01-R05, R07, R09 (matriz de compatibilidad): solo inspeccion previa, sin trabajo nuevo.
- Migraciones `20270221000000` y `20270222000000` probadas solo en base desechable; B3-19/S8 sigue abierto.

### 18.3 Hallazgos de la sesion 2026-12-15 (R06 Edge)

- Defecto corregido: la consulta de venta del Edge (`apps/api/src/edge/edge-commerce.js`) solo devolvia comprobantes REFUND, asi que la caja no podia verificar una cancelacion aplicada (quedaba PENDING_VERIFICATION). Ahora incluye CANCELLATION.
- C0-1a `UNRESOLVED_REFUND` (resuelto 2026-12-15): causa raiz = preparacion del laboratorio. La caja perdedora de CP4-C3 queda con una intencion en RECONCILE (decision pendiente del administrador), que por diseno bloquea a esa caja (una devolucion sin resolver por caja protege el efectivo). El producto es correcto; el laboratorio no la resolvia. Se agrego CP4-C3b (rechazo por el administrador y consulta del resultado original desde la UI, igual que B3-15). Resultado: CP4-C3b, C0-1a, C0-1b, C0-2 y C0-3 PASS. Unico FAIL restante del laboratorio: B3-19 (censo de conexiones: msedgewebview2 con una conexion no loopback), que es el pendiente abierto B3-19/S8, no se resuelve ni se habilita nada inseguro.
- El binario release-lab fue reconstruido (identidad 4904db1a1492e288) con las ediciones Rust de cancelacion.

### 18.4 R08 offline (runtime Rust, schema v19, 2026-12-15)

- Hecho: migracion `019_print_policy` (`print_policy_local` versionada por terminal, `source` CENTRAL o EDGE_LOCAL; columna `print_job.copies`). `Store::print_policy_get/set`: CENTRAL es monotona (una version menor o igual se ignora, nunca baja la obligacion), EDGE_LOCAL usa version optimista y se rechaza si la politica es de central (`POLICY_OWNED_BY_CENTRAL`), ejemplares 1..5. Los cuatro puntos que creaban el trabajo AUTO (venta, devolucion standalone, devolucion Edge, venta confirmada por Edge) usan `auto_jobs`: una politica obligatoria crea el trabajo aunque la terminal no este en AUTO, con la impresora principal (o la configurada, o sin asignar: la obligacion existe igual), y cancelaciones usan la clave CANCELLATION. Los ejemplares viajan en UN trabajo (se mantiene el indice unico de un AUTO por documento) y el transporte RAW envia el documento `copies` veces con hash y tamano de todo el payload. La impresora alternativa solo se guarda: no se usa tras un resultado desconocido y nunca automaticamente.
- Pruebas: `cargo test` completo 30/30 binarios OK (incluye `a_mandatory_policy_queues_the_authorised_copies...` y las pruebas de actualizacion de esquema, que ahora prestan la tabla nueva). El test ignorado `f05c0_history` ahora espera schema 19.
- NO hecho de R08 offline: comando/IPC y UI para fijar la politica en Edge permanente; distribucion de la politica central hacia Edge hibrido y POS autonomo (claims/concesion); uso de la impresora alternativa tras fallo CONFIRMADO; los ejemplares multiples no se repiten en el adaptador GDI (solo RAW); permisos de reimpresion; excepciones locales auditadas. Hay que reconstruir el binario release-lab (schema v19) antes de cualquier laboratorio Windows.

### 18.5 R08 administracion/distribucion y propiedad de laboratorios (2026-12-15)

- Hecho (commit `6f57b6168`): la politica central viaja firmada en la concesion offline (`posPolicy.printing`, version = `updatedAt` mas reciente de las filas de la empresa, precedencia terminal > sucursal > empresa en `printPolicyClaim`); el runtime la aplica de forma monotona (version menor o igual se ignora, no se desactiva por falta de conexion) antes de cada accion con concesion. IPC `printPolicy` (lectura) y `printPolicySet` (capacidad `printer.manage`, solo EDGE_LOCAL, auditada como `print-printPolicySet`; rechaza si la politica es de central o hay conflicto de version). Panel 'Impresion obligatoria' en la pantalla de dispositivos de la caja (solo lectura si es de la instancia). Impresora alternativa: solo tras FAILED confirmado de un trabajo AUTO, una vez; UNKNOWN nunca se reenvia. Pruebas: `cargo test --test refund` 12/12 (incluye alternativa y UNKNOWN), claim 2/2, `offline-device-postgres` en base desechable 1/1.
- Propiedad de laboratorios: los laboratorios Edge ya marcaban su carpeta de trabajo con `.runly-lab-owner` (`scripts/lab-owner.mjs`, la carpeta se borra al terminar). Las carpetas de EVIDENCIA (`.artifacts/f03c-edge-pos-*`, `edge-permanent-*`, `edge-hybrid-*`) no tenian marca: desde esta fecha `edge-pos-lab`, `edge-permanent-lab` y `edge-hybrid-pos-lab` escriben el marcador con su RUN id (retencion 30 dias, nunca se borran solas). Las carpetas anteriores a esta fecha siguen siendo de propietario desconocido y no se tocan.
- Pendiente de R08: ejemplares multiples en GDI (solo RAW los repite) y seguimiento por ejemplar; permisos de reimpresion distintos de `receipt.read`; excepciones locales auditadas offline; pantalla de incidencias de impresion con resolucion; laboratorio Windows con el binario v19 (reconstruir y verificar identidad antes).

### 18.6 R08 permisos, excepciones y ejemplares (2026-12-15)

- Permiso de reimpresion `pos.receipts.reprint` (commit `95c343397`): central exige el permiso para cualquier impresion posterior a la primera de un comprobante (`/pos/v2/receipts/:id/print-jobs`, 403 sin el); capacidad offline `pos.receipt.reprint` mapeada en la concesion y exigida por el runtime para `enqueue` con origen REPRINT; roles Edge supervisor/administrador lo incluyen. Se agrega con el seed y NO se concede a ningun rol de empresa existente (el administrador lo asigna), igual que `pos.refunds.create`; las concesiones offline existentes no lo reciben hasta reemitirse. Consultar (`pos.receipt.read`) ya no basta. Distincion: impresion automatica (AUTO), reintento tecnico (`Reintentar`, receipt.read), reimpresion (REPRINT, receipt.reprint), resolucion de resultado desconocido (supervisor).
- Excepciones locales (commit `f695930f0`): un trabajo AUTO obligatorio no se cierra con 'Cancelar' ordinario (`PRINT_MANDATORY_EXCEPTION_REQUIRED`); `printException` exige la capacidad `pos.print.exception` (en la concesion, roles Edge) y un motivo >= 5 caracteres, conserva trabajo y documento, es idempotente (`print_exception_local`) y se audita (`print-printException`). La interfaz de trabajos de impresion ofrece 'Autorizar excepcion'. La consolidacion central de estas excepciones locales NO esta hecha.
- Ejemplares (este bloque): cada copia autorizada se envia como su propio trabajo de spooler/RAW (GDI y RAW) y su resultado se guarda en `print_job_copy`; un reintento solo envia las copias no SUBMITTED y una copia UNKNOWN deja el trabajo UNKNOWN sin reenvio automatico. Probado en Rust (`print_copy_plan/record`); NO verificado con laboratorio Windows real ni receptor controlado.
- Pendiente R08: laboratorio integral con binario v19 (impresion obligatoria de ventas/cancelaciones/devoluciones, copias, alternativa, reinicio, excepcion, GDI+RAW contra receptor controlado), consolidacion de excepciones locales hacia central, y distribucion verificada de extremo a extremo hasta Edge hibrido y POS autonomo. Hay que reconstruir el binario release-lab (cambios Rust despues del ultimo build).

### 18.7 R08 consolidacion de excepciones y transicion de permisos (2026-12-15)

- Excepciones locales -> central (commits `12ae561a4`, `1102ab7d2`): `print_exception` journaliza `commerce.print.exception` (contrato `runly.print-exception/v1`, `dependsOn` la venta y, para devolucion/cancelacion, el documento). El importador central exige `pos.print.exception` en la concesion del dispositivo (`REJECTED_AUTH` si no), espera si la venta o el comprobante aun no llegaron y aplica una sola vez (`pos_print_exception`, unica por comprobante); la repeticion es idempotente. Migracion hacia adelante `20270223000000_pos_print_exception_sync` (amplia el CHECK de `pos_commerce_inbox`); probada solo en base desechable (3/3 en `pos-device-cancellation-postgres`). Rust: `refund.rs` 12/12 incluye la salida (outbox 4); suite completa 30 binarios / 156 pruebas, `pnpm lint` limpio.
- Transicion de permisos: `pos.receipts.reprint` y `pos.print.exception` NO se conceden a ningun rol de empresa; el texto del permiso indica al administrador que debe asignarlos y reemitir las concesiones offline. No se tocan concesiones firmadas existentes. La impresion automatica, el reintento tecnico y los ejemplares de la politica no requieren el permiso de reimpresion.
- Interfaz: la lista de trabajos muestra devolucion/cancelacion y 'Ejemplares enviados al spooler: n de m' (con aviso de resultado incierto); es aceptacion del spooler, no confirmacion fisica.
- Siguiente accion: binario release-lab reconstruido (verificar id/esquema 19 con `lab-preflight.mjs release-lab`), luego laboratorio integral R08 (politica firmada, principal/alternativa, copias GDI+RAW, fallo parcial, desconocido, reinicio, excepcion y su consolidacion).

### 18.8 R08 laboratorio Windows (2026-12-15)

- Binario release-lab reconstruido: id `452c2abb17b239ce`, esquema 19 (`lab-preflight.mjs release-lab`).
- `edge-hybrid-pos-lab` (Edge hibrido real + 2 cajas Windows release-lab, central desconectada/reconectada): PASS, 47 comprobaciones. Pasos R08 nuevos: R08-1 (politica obligatoria local con 2 ejemplares vence al modo MANUAL: un unico trabajo AUTO, dos resultados por ejemplar SUBMITTED, el receptor LAN controlado recibe el comprobante dos veces) y R08-2 (el cajero sin `pos.receipt.reprint` recibe `CAPABILITY_DENIED` al pedir una reimpresion). HP3 se ajusto porque el laboratorio ahora hace una venta mas (2 pulsos/acciones de cajon, una por venta); no se debilito ninguna otra asercion.
- Sigue sin laboratorio Windows: excepcion local + su consolidacion, impresora alternativa tras fallo confirmado, fallo parcial de ejemplares, resultado desconocido, reinicio con trabajos pendientes, GDI; distribucion de la politica firmada hasta el POS autonomo. Eso solo esta cubierto por pruebas Rust/PostgreSQL desechable. La confirmacion es aceptacion del receptor/spooler, nunca impresion fisica.
- Siguiente accion: R06 en Edge hibrido y Windows autonomo (cancelacion vs devolucion concurrente, respuesta perdida, respaldo), luego Ticket Designer CP0, R01-R05/R07, ESC/POS fraccionario, rendimiento, matriz final. B3-19/S8 sigue abierto (fallo en `edge-pos-lab`, no incluido en este laboratorio).

### 18.9 R06 carrera cancelacion/devolucion en Windows real (2026-12-15)

- Candidato `452c2abb17b239ce` (esquema 19, `target-pos-lab` 9.5 GB) reutilizado sin recompilar. `edge-pos-lab` (Edge permanente + 2 cajas Windows release-lab, interfaz real) con el paso nuevo R06-2: la caja 1 cancela la venta completa y la caja 2 devuelve 1 unidad de la MISMA venta a la vez. Resultado: gana exactamente una operacion (aqui la cancelacion: 1 cancelacion, recibos SALE+CANCELLATION, ningun REFUND, inventario 44 -> 46 una sola vez); la caja perdedora conserva una intencion RECONCILE que el administrador rechaza desde Incidencias y la caja consulta el resultado (mismo recorrido que CP4-C3b), tras lo cual puede cerrar caja. El laboratorio ahora cubre esa resolucion; sin ella el cierre de caja se bloquea por diseno.
- Corrida 1: 56 OK; P15 (intencion local + confirmacion Edge, n=15) dio p95 385 ms (p50 91) - anomalia bajo carga del equipo compartido; repetida sin cambios: p95 144 ms (p50 91). No es un incumplimiento sostenido del objetivo de 300 ms, pero es una medicion de n=15 sin UI; el p95 integral desde interfaz sigue sin medirse en esta entrega.
- B3-19/S8 SIGUE FALLANDO en `edge-pos-lab` (conexion no loopback de WebView2 en el censo final); no se debilito. Resto de `edge-pos-lab`: 56 OK.
- No ejecutado todavia: cancelacion en Edge hibrido y en POS autonomo (sin Edge), cancelaciones simultaneas de dos cajas, respuesta perdida, reinicio, respaldo (todo con binario real), devoluciones con proxy de perdida, R08 residual (excepcion local+consolidacion, alternativa, fallo parcial, desconocido, GDI), ESC/POS fraccionario, Ticket Designer CP0, R01-R05/R07, matriz final.
- ESC/POS fraccionario (software, no receptor fisico): `tests/fractional_print.rs` pasa. Un renglon de 0.850 kg conserva "0.850 kg x 89.90" y su total en 58 mm (32 col) y 80 mm (48 col), ninguna linea excede las columnas y los bytes ESC/POS renderizados llevan la cantidad exacta. Es el diseno por defecto; NO es una impresion contra el receptor controlado de un laboratorio ni certificacion fisica, y no cubre la referencia de devolucion ni descuentos/impuestos por tamano de papel.

### 18.10 Ticket Designer CP0 en Edge permanente (2026-12-15)

- Pantalla nueva "Diseños" en el centro de administracion del Edge (`apps/api/src/edge/edge-admin.html`, area Comercio): lista de diseños, creacion desde el modelo base, editor por bloques (subir/bajar/quitar, texto libre, agregar), bloques obligatorios sin "Quitar" (titulo, folio, referencia de devolucion, partidas, impuestos, total, pagos, aviso; el servidor sigue validando), guardar borrador, publicar y asignar a todas las cajas o a una. Reutiliza las rutas `/edge/admin/receipt-templates` (mismo servicio, versiones inmutables, auditoria `edge.receipt-template.*`); no hay editor visual con vista previa grafica ni arrastrar y soltar (el editor visual completo sigue siendo el de central).
- Verificado con interfaz real: `edge-pos-lab` paso CP0-1 (Edge permanente sin central: crear, bloque obligatorio sin "Quitar", agregar texto, publicar v1, asignar) OK; el laboratorio completo dio PASS con 58 OK en esta corrida, pero B3-19/S8 fallo en las dos corridas anteriores del mismo dia (censo con una conexion no loopback de msedgewebview2.exe) y paso en esta: es INTERMITENTE y depende del entorno, no esta corregido ni se considera cerrado; sigue abierto sin debilitar su asercion.
- Cancelacion y devolucion comparten tipo de diseño (`REFUND`): no existe un tipo `CANCELLATION` separado; la prueba `fractional_print.rs` confirma que un diseño personalizado sobre una cancelacion conserva el folio de la venta original, "VENTA CANCELADA"/"CANCELADO" y la cantidad fraccionaria exacta (0.850 kg) en 58 y 80 mm.
- No hecho en CP0: impresion de prueba desde el Edge (existe en la caja), reimpresion historica fiel tras cambiar plantilla/logotipo con binario real, recuperacion de versiones historicas ausentes, R01-R05 y R07 verificados por laboratorio, y todo lo marcado como no ejecutado en 18.9.

### 18.11 Ticket Designer CP0: vista previa, reimpresion historica fraccionaria y recuperacion de versiones (2026-12-15)

- Editor de Edge permanente (`edge-admin.html`): vista previa en texto sobre datos de demostracion (0.850 kg x 89.90, 32 o 48 columnas segun el papel) y reordenamiento por arrastrar y soltar ademas de Subir/Bajar. No es un editor grafico con propiedades por bloque ni logotipo; el logotipo sigue en el perfil del recibo. La impresion de prueba se hace desde Dispositivos de la caja (ya existia, sin folio, venta, caja ni inventario).
- Defecto corregido: una venta medida imprimia "0.85 kg" (el snapshot guarda la forma canonica sin ceros finales). Ahora KG/L/M siempre muestran tres decimales ("0.850 kg"), igual que las devoluciones; las piezas no cambian. Solo es presentacion: el snapshot no se toca.
- Prueba Rust `a_fractional_sale_and_its_cancellation_reprint_faithfully_after_the_design_changes` (`fractional_refund.rs`): venta de 0.850 kg y su cancelacion con diseño v1; tras publicar v2 con otro nombre de negocio, las copias conservan "Diseno uno", CANCELADO y el folio original, y la reimpresion no crea venta, devolucion, folio, consumo, journal ni outbox. Suite Rust completa: 31 binarios, 0 fallos.
- Recuperacion autorizada de versiones ausentes: `resolve()` del servicio de plantillas añade `history` (hasta 60 versiones, publicadas o sustituidas, de la empresa) al perfil que ya recibe la caja; la caja verifica el hash y el tipo, inserta lo que falta SIN activarlo y salta entradas alteradas (`templates.rs`, prueba en `docs.rs`; prueba PG desechable 4/4 con aislamiento entre empresas). Sin historial disponible en la instancia no hay recuperacion posible y el comprobante dice que el diseño original no esta.
- Pendiente: reimpresion historica con logotipo cambiado en binario Windows real (cubierta solo por prueba Rust `docs.rs`), R01-R05/R07 por laboratorio, resto de R06/R08 en Windows, rendimiento desde interfaz, consolidacion de 50 operaciones, matriz final. B3-19/S8 sigue abierto.
- Corrida `edge-pos-lab` con el binario reconstruido (`1b0b2586...`, commit 0ae907c5e, schema 19): todos los pasos OK salvo B3-19 (conexion no loopback de `msedgewebview2.exe`). Registro acumulado de B3-19 hoy: fallo, fallo, PASS, fallo; sigue abierto. CP0-1 con vista previa OK; P15 (n=15) p95 150 ms, p50 91 ms; con las anteriores (385 y 144 ms) conservo las tres sin concluir causa.

### 18.12 Cierre funcional: pruebas reales y matriz R01-R09 (2026-12-15, commit eddf01c33)

Candidato: release-lab tree id `aaa8c1f5e6ed045f` (schema 19, binario `1b0b2586...`, commit 0ae907c5e) y debug `target-pos` reconstruido el mismo dia. Evidencia por laboratorio (todas con Windows real, datos sinteticos, PostgreSQL desechable):

- `refund-lab` (2 cajas autonomas, sin Edge): todos OK, incluidos los pasos nuevos R06A-a/b/c: cancelacion completa conserva el folio de la venta y dice CANCELADO; segunda cancelacion y cancelacion tras devolucion parcial se rechazan; respuesta perdida tras el commit deja UNA cancelacion (entrega registrada por supervisor, reintento no crea nada); consolidacion idempotente (1 cancelacion y 1 reembolso central por venta, sin doble clasificacion). Release P1: cobro p95 10.0 ms, devolucion con PIN p95 47.5 ms (n=30, IPC desde la pagina; no incluye render).
- `edge-pos-lab` (Edge permanente + 2 cajas): 58 OK y 1 FAIL (B3-19). Nuevos: R06-3 (respuesta APPLIED de una cancelacion perdida por el proxy: una cancelacion en Edge, la caja pide verificar, consulta el resultado original, stock +1 una vez), CP0-1 con vista previa. Registro B3-19 de hoy: fallo, fallo, PASS, fallo, fallo (4 de 5).
- `f05c0-pos-lab` release, 50 ventas: F8 a "Venta confirmada" p95 78.2 ms (p50 67.5, n=50); 44 OK y 1 FAIL esperado (F1 aun exigia "0.85 kg"; el recibo ya muestra "0.850 kg x 89.90", aserciones actualizadas en eddf01c33 sin repetir el laboratorio).
- Rust: 31 binarios sin fallos (cancelacion/devolucion fraccionaria, reimpresion historica, recuperacion de versiones); PG desechable 4/4 (historial por empresa).

Matriz (I = implementado, L = laboratorio Windows, U = solo pruebas unitarias/PG; certificacion fisica en F08):
- R01 folios: I+L (series/rangos por caja, no reutilizacion tras reinicio/consolidacion en refund-lab R10; secuencia global sin huecos entre cajas desconectadas NO se promete, decision comercial pendiente de aceptacion).
- R02/R03 identificacion y fecha: I+L (snapshot con empresa/sucursal/caja/operador/fecha original; reimpresion no cambia nada, prueba Rust 0.850 kg). Sin verificacion de renombrado de sucursal en Windows real.
- R04/R05 reimpresion historica sin caducidad: I+U (diseño y datos del snapshot; versiones ausentes recuperables solo si la instancia aun las conserva y estan dentro de las 60 mas recientes enviadas). Reimpresion con logotipo realmente cambiado en binario Windows: NO ejecutada en laboratorio (solo Rust docs.rs). El limite de 60 versiones es una brecha conocida: una version mas antigua no se recupera automaticamente.
- R06 cancelaciones: I; L en Edge permanente (R06-1/2/3), L en autonomo sin Edge (R06A), U/PG en central; Edge hibrido, dos cancelaciones simultaneas de dos cajas, recuperacion desde respaldo y reinicio de Edge: NO ejecutados en Windows. Contingencia sigue bloqueada.
- R07 devoluciones: I+L (folio propio, referencia a la venta, fractional-refund y refund-lab).
- R08 impresion obligatoria: I+U; L solo R08-1/R08-2 (politica con 2 ejemplares y permiso de reimpresion en hibrido). Excepcion local con consolidacion, impresora alternativa, fallo parcial de ejemplares, resultado desconocido y GDI multiple: solo Rust/PG, NO en laboratorio Windows.
- R09 compatibilidad: matriz tecnica documentada; certificacion fisica en F08.

Pendientes reales de la Entrega 1: los marcados NO ejecutados arriba, consolidacion de 50 operaciones con cajas activas, rendimiento desde interfaz en dos cajas concurrentes, ESC/POS fraccionario contra receptor controlado con referencia de devolucion (hay prueba de software), y B3-19/S8 (abierto). Siguiente accion: laboratorio Edge hibrido con cancelacion y excepciones de impresion locales, luego R08 Windows (excepcion, alternativa, parcial, GDI).

### 18.13 Recuperacion historica especifica, R06 en Edge y estado de cierre (2026-12-15, commit 3c0457110)

- Recuperacion de una version historica concreta (cd1997a60): la caja calcula que versiones de diseño referencian sus propios comprobantes (ultimas 400 ventas y 200 devoluciones) y no tiene (`missing_template_shas`), y las pide por hash en la consulta firmada del perfil (`?need=...`, maximo 20, la consulta forma parte de la ruta firmada). El servidor devuelve esas versiones ademas de las 60 mas recientes, solo de la empresa del dispositivo; la caja verifica hash, tipo y validez, las inserta SIN activarlas y no toca el diseño vigente. Pruebas: PG desechable (62 versiones, la mas antigua sale fuera de las 60, se obtiene por hash, otra empresa no la obtiene) y Rust (`docs.rs`, pide exactamente la version faltante y deja de pedirla al recuperarla). Limite: si la instancia ya no conserva la version no hay recuperacion y el comprobante lo dice. El LOGOTIPO historico NO es recuperable desde la instancia: el perfil central guarda un solo logotipo (el vigente); cada caja conserva los suyos por hash y un respaldo restaurado sin ellos imprime sin logotipo. No se construyo otro almacen historico.
- R06 Edge permanente con Windows real (edge-pos-lab, binario reconstruido): R06-3 (respuesta APPLIED perdida) y R06-4 (dos cancelaciones simultaneas de la misma venta desde dos cajas: una cancelacion, un reembolso interno, ningun recibo REFUND, stock +1 una vez; la perdedora la resuelve el administrador) OK. Resultado de la corrida: 59 OK, 1 FAIL (B3-19). B3-19 hoy: fallo en 5 de 6 corridas (PASS una vez).
- Relacion cancelacion/reembolso en central: la cancelacion se registra como `pos_sale_cancellation` (discriminador, 1 por venta) ligada al `pos_refund` interno que reutiliza el motor financiero (importes, caja, inventario una sola vez); el recibo es CANCELLATION y nunca tambien REFUND. Para Analytics: clasificar por existencia de `pos_sale_cancellation`, no sumar el reembolso interno de una cancelacion como devolucion.
- Edge hibrido: el paso R06-H se escribio y ejecuto tres veces; la ultima corrida con efectos reales mostro Edge y central con 1 cancelacion y 1 reembolso, recibios CANCELLATION+SALE y stock +2, pero el recorrido de interfaz del segundo registro fue inestable tras la restauracion del Edge y el paso nunca paso completo, asi que se retiro del laboratorio. Cancelacion en Edge hibrido: NO verificada en laboratorio.
- Laboratorios hibrido 47 OK y permanente 59 OK tras actualizar CP3D-DOC a 0.850 kg. refund-lab (autonomo) todo OK.
- Sin ejecutar: R08 Windows (excepcion local, impresora alternativa, fallo parcial, resultado desconocido, GDI multiple, politica firmada en autonomo), reimpresion con logotipo realmente cambiado con binario Windows, ESC/POS fraccionario contra receptor con referencia de devolucion, 50 operaciones con cajas activas, rendimiento de dos cajas concurrentes desde interfaz, recuperacion de cancelacion desde respaldo. Los laboratorios R08 (receipt-lab, device-hub) usan el binario debug `target-pos` (22 GB), por eso se conserva.

### 18.14 Logotipos historicos, R08 Windows, R06 hibrido y diagnostico B3-19 (2026-12-15/16)

**Logotipo historico (R04/R05), commits `05e913785` y `d9cd74c04`.**
- Instancia: tabla nueva `pos_receipt_logo_asset` (migracion `20270224000000`, probada en base desechable) con PK `(company_id, sha256)`: inmutable, deduplicada por hash; cada logotipo que se publica se guarda ahi y la migracion siembra el vigente de los perfiles existentes. La caja pide por `GET /offline-devices/sync/receipt-profile?needLogo=<sha,..>` (max 10) SOLO los hashes que sus documentos recientes referencian y no tiene; central contesta solo de la propia empresa y calla los desconocidos.
- Caja: `missing_logo_shas` + `profile_install` verifican el hash de cada PNG recibido, lo guardan por hash (`INSERT OR IGNORE`, inmutable), nunca lo vuelven el logotipo vigente y saltan uno alterado.
- Sin recurso: una reimpresion cuyo logotipo original no esta en el equipo se imprime SIN logotipo y con la nota "Copia incompleta: el logotipo original no esta en este equipo." (`LOGO_NOTE`), nunca con el logotipo actual ni como copia integra.
- Evidencia: `cargo test --test docs` 9/9 (incl. `a_restored_register_recovers_exactly_the_historical_logo_its_receipt_used`), `fractional_refund`, `receipt`, `refund`, `edge_refund`, `fractional_print`, `--lib` OK; PostgreSQL desechable `pos-receipt-profile-postgres` 6/6 (dedup, solo lo pedido, otra empresa no obtiene nada). Windows real: `receipt-lab` paso L1 OK (binarios debug y release-lab reconstruidos, tree id actual): logotipo cambiado en central, la caja pierde el antiguo (restauracion simulada), la reimpresion dice "Copia incompleta" sin linea de logotipo, una sincronizacion pide ese hash exacto, lo recupera verificado, el logotipo vigente sigue siendo el nuevo, la reimpresion vuelve a ser fiel y no hay efectos comerciales.
- Limite: Edge permanente no guarda logotipos (no tiene central ni recursos de marca); cada caja conserva los suyos por hash. Un logotipo que nunca se publico por la instancia (anterior a esta migracion y ya reemplazado) no es recuperable: se informa en el papel.

**R08 en Windows real (`receipt-lab`, commit `0514aa322`).** W1 (politica obligatoria de 2 ejemplares: 1 trabajo, 2 resultados por copia SUBMITTED, el cajero no puede cancelarlo), W2 (UNKNOWN tras cierre del proceso, dos reinicios, sin reenvio ni segundo trabajo), W3 (excepcion local: cajero rechazado, motivo corto rechazado, supervisor acepta, repetir es idempotente, venta intacta) PASS. Honestidad: el `receipt-lab` es una seccion offline donde las ventas se reconcilian en central tras el cambio de precio/impuesto de S1, asi que la CONSOLIDACION CENTRAL de la excepcion NO esta verificada en Windows real; solo por `pos-device-cancellation-postgres` y `pos-print-policy-postgres`. P4 ahora acepta trabajos SUBMITTED ademas de PRINTER_NEEDS_DIALOG (el proposito, medir F8 -> venta confirmada con impresion AUTO sin bloquear, no cambia; mediana ~158-176 ms < 300 ms).
- Sin ejecutar en Windows real: impresora alternativa ante fallo confirmado, fallo parcial real de ejemplares, GDI con varias copias, politica firmada por concesion real hasta el autonomo, ESC/POS fraccionario contra receptor controlado con referencia de devolucion.

**R06 en Edge hibrido (`edge-hybrid-pos-lab`, 49 OK, PASS, commit `…` ultimo del bloque).**
- R06-H1: con la central DESCONECTADA, la caja 1 cancela su propia venta desde la interfaz real (confirmada por el Edge, folio de la venta conservado, recibo CANCELLATION y ningun REFUND, existencias +2 una vez); la segunda cancelacion de la misma venta desde la caja 2 no se aplica (no hay piezas devolvibles). R06-H2: tras reconectar (3 sincronizaciones) central tiene exactamente 1 `pos_sale_cancellation` y 1 reembolso interno, recibo CANCELLATION y SALE, nunca REFUND.
- Hallazgo ABIERTO, sin diagnosticar: cuando la caja 2 (que NO vendio) intenta ser la primera en cancelar la venta de la caja 1 con la central desconectada, su pantalla queda con la cotizacion lista ("Importe a reembolsar: 44.00 MXN"), el supervisor autorizado y el boton habilitado, sin resultado ni mensaje en 25 s, en 4 corridas; el Edge no registra esa cancelacion. La misma pantalla y flujo funcionan para la caja que vendio y para reembolsos parciales de la caja 2 (CP4H-1..3). El paso se reordeno para que la vendedora cancele primero: eso NO resuelve el hallazgo, solo lo evita; sigue siendo una brecha de experiencia (silencio sin mensaje) a investigar.
- Totales aguas abajo del laboratorio (HC3, HD1) y el rango de folios de la caja 1 se ajustaron por la venta y cancelacion extra, sin debilitar aserciones.
- Sigue sin verificarse: reinicio del Edge y recuperacion desde respaldo de una cancelacion en el hibrido.

**B3-19/S8 diagnostico dirigido.** Sonda `webview2-egress-probe.mjs` (90 s por variante, proxy propio que niega todo, release-lab en reposo): esta corrida, 0 conexiones externas en `lab`, `safe` y `hardened`; el proxy recibio y nego `CONNECT config.edge.skype.com:443` (x2) y `CONNECT edge.microsoft.com:443` en `lab` y `safe`, ninguno en `hardened`. Acumulado de las 4 corridas de sonda: el trafico es intermitente, lo origina el proceso navegador de WebView2 (no la pagina del POS ni el runtime comercial, que solo usan loopback; B3-18 prueba que la sonda nativa externa es negada) hacia dominios de configuracion/experimentacion de Microsoft Edge, y a veces como conexion TLS directa a una direccion IPv6 de Microsoft :443 que aparece en el censo estricto de `edge-pos-lab`. No hay evidencia del contenido (TLS) ni de datos comerciales; no se puede afirmar que no exista exposicion de metadatos hacia Microsoft. Ninguna variante de argumentos de Chromium lo elimina de forma fiable, asi que no se integro cambio. B3-19/S8 SIGUE ABIERTO como bloqueo de certificacion (F08); produccion y piloto NO APTO. Registro de B3-19 en `edge-pos-lab`: fallo en 5 de 6 corridas del 2026-12-15 (PASS una vez).

**Contrato de datos para Commerce Analytics (regla de clasificacion).** Una venta cancelada comercialmente se clasifica por la EXISTENCIA de una fila `pos_sale_cancellation` (1 por orden); el `pos_refund` interno ligado a ella solo mueve dinero e inventario y NO se cuenta como devolucion comercial ni se suma a metricas de devoluciones. Devolucion comercial = `pos_refund` sin `pos_sale_cancellation`. Recibo CANCELLATION conserva el folio de la venta.

**Pendiente real (sin cambios de alcance).** R08 Windows: impresora alternativa, fallo parcial, GDI multiple, politica firmada por concesion real, consolidacion central de la excepcion; ESC/POS fraccionario contra receptor con referencia de devolucion; devoluciones con proxy de perdida en Windows; rendimiento desde interfaz con dos cajas concurrentes; consolidacion de 50 operaciones con cajas activas; regresiones y matriz final; hallazgo de cancelacion cruzada en hibrido; recuperacion de cancelaciones desde respaldo. Edge permanente sigue sin guardar logotipos.

**Recursos (esta ronda).** Espacio libre al inicio C: 309 GB, D: 303 GB; al final C: 299 GB, D: 303 GB (compilaciones debug y release-lab reconstruidas, ~10 GB en C:). Conservados: `target-pos` 22 GB (debug; lo necesitan los laboratorios device-hub/R08 pendientes), `target-pos-lab` 9.5 GB (release-lab, candidato vigente). No quedan procesos `runly_local_runtime` ni contenedores propios; los `runly-f01e-*`, `runlyerp-collabora-dev-1` y `buildx_buildkit_runly-multiplatform0` son ajenos y no se tocaron. Logs temporales propios borrados.

### 18.15 Cancelacion cruzada en Edge hibrido, logos en Edge, impresora alternativa (2026-12-15/16)

- **Cancelacion cruzada (R06 hibrido) - causa raiz:** no era autoridad. La caja 2 conservaba la intencion de devolucion interrumpida de la perdedora de CP4H-2 (`UNRESOLVED_REFUND`, proteccion correcta); el mensaje solo salia en la barra global y el panel parecia congelado. Ahora el panel de devolucion/cancelacion muestra el motivo en linea ("No se realizo la devolucion: ..."). El administrador del Edge resuelve la intencion con `POST /edge/incidents/:id/resolve` (REJECT). Verificado en `edge-hybrid-pos-lab` (R06-H0, H0b, H1, H2; central desconectada, la caja 2 cancela la venta de la caja 1: folio de la venta, recibo CANCELLATION, sin REFUND, stock +2, 1 `posSaleCancellation` + 1 `posRefund` en central).
- **Logos historicos en Edge permanente:** el bundle ahora envia el logo en base64 y el Edge lo guarda por hash en `posReceiptLogoAsset` (`reviveProfile`); test `edge-bundle-apply.test.js` 2/2. Sin prueba de extremo a extremo con Windows real servido por Edge. Logos perdidos antes de esta conservacion no son recuperables.
- **R08 impresora alternativa:** defecto real encontrado y corregido en dos puntos: (1) `print_finish` movia solo `print_job.printer`, no el `device_id` Device Hub (la ruta seguia hacia el dispositivo fallido); ahora re-apunta al dispositivo con el nombre alternativo (`0ecec7d2d`, test en `refund.rs` 12/12); (2) la interfaz enviaba el trabajo una sola vez y quedaba QUEUED; `dispatch` reenvia una vez (`bd262be8e`). Verificado en Windows real con `device-hub-f04b-lab` paso R08-D1 (receptor principal apagado = rechazo certero; el documento llega al receptor alternativo, estado SUBMITTED = aceptado por el adaptador, no papel confirmado). Resultado desconocido nunca se mueve (cubierto en Rust).
- **B3-19/S8:** sigue abierto (sin cambios).
- **Pendiente real (siguiente accion):** fallo parcial de ejemplares y GDI multiple en Windows; politica firmada por concesion real hasta el POS autonomo; consolidacion central de la excepcion local; reinicio de Edge hibrido y respaldo de una cancelacion; devoluciones con proxy de perdida; ESC/POS fraccionario contra receptor con referencia de devolucion; rendimiento con dos cajas y consolidacion de 50 operaciones; matriz R01-R09 definitiva. Despues, informe A-J y Entrega 2.
- **Recursos:** libre C: 315 GB, D: 319 GB (otras sesiones mueven D:); `target-pos` (debug) y `target-pos-lab` conservados para los laboratorios pendientes; sin procesos propios.

### 18.16 Dictamen de cierre de la Entrega 1 (2026-12-16)

**Dictamenes independientes.**
- **Cierre funcional de desarrollo: APTO CON CONDICIONES.** R01-R09 implementados en las modalidades aplicables (matriz 18.12 + 18.14/18.15). Sin defecto critico conocido de dinero, inventario, folios, autoridad o documentos. Cancelacion y devolucion bloqueadas en contingencia.
- **Aceptacion integral de laboratorio: PARCIAL.** Ejecutado en Windows real: R06 (central, Edge permanente, POS autonomo, Edge hibrido cruzado), R08-W1/W2/W3, R08-D1 (alternativa ante fallo confirmado), R08-D2 (copias parciales: solo la pendiente pasa a la alternativa), logos historicos (L1), reimpresion fiel. Consolidacion de 50 ventas Edge->central: `verify-edge-sync-bench --sales 50` PASS (70/70 entregadas, conservacion 70, confirmacion local p95 113 ms, durante la sincronizacion p95 95 ms, sincronizacion 5.0 s ~10 eventos/s; cajas sinteticas, Edge real, loopback; una primera corrida marco FAIL por comparar un Decimal con un numero en el script, corregido en `015e473df`).
- **Certificacion de produccion: NO APTO.** B3-19/S8 abierto (5 de 6 corridas con conexion no loopback de WebView2; sin contencion demostrada). Produccion y piloto bloqueados.

**No ejecutado (registrado, sin declararlo aprobado).** Politica firmada por concesion real hasta el POS autonomo en Windows (cubierta por PG + Rust); consolidacion central de la excepcion local desde Windows (cubierta por PG); recuperacion desde respaldo y reinicio del Edge hibrido de una cancelacion posterior al respaldo (mismo mecanismo de reintento idempotente que la devolucion, sin prueba propia); devoluciones con proxy de perdida de transporte en Windows (perdida de respuesta cubierta en `edge-pos-lab`); ESC/POS fraccionario contra receptor TCP con referencia de devolucion (cubierto por `fractional_print` en Rust y por el adaptador TCP en Device Hub por separado); rendimiento desde interfaz con dos cajas concurrentes (medido una caja: venta p95 78 ms, devolucion 47 ms; P15 sin interfaz 385/144/150 ms). Ninguno es un defecto conocido; son pruebas pendientes que pasan a la aceptacion de F08 salvo que aparezca un defecto.

**Regla para Entrega 2 (Commerce Analytics):** una cancelacion se clasifica por la existencia de `pos_sale_cancellation`; su `pos_refund` interno no cuenta como devolucion comercial.

**Siguiente accion exacta:** iniciar Entrega 2 con su spec en `docs/superpowers/specs/` (alcance del plan maestro: ventas, devoluciones, cancelaciones, impuestos, costos, rentabilidad, inventario, caja), despues plan e implementacion.

### 18.17 Dictamen de cierre de la Entrega 2 (Commerce Analytics) e inicio de la Entrega 3 (2026-12-16)

**Entrega 2.** Cierre funcional de desarrollo: **APTO CON CONDICIONES** en Central, Edge y POS autonomo (informe `docs/RUNLY_COMMERCE_F05A_ANALYTICS.md`, spec 2026-12-15 secciones 1-9). Costos historicos estampados una sola vez a la fecha de venta (`catalog_product_cost` + disparadores), utilidad/margen/cobertura, marca, stock minimo, valoracion, mermas, reportes locales de la caja en Rust/SQLite. Aceptacion de laboratorio: PostgreSQL 12/12, interfaz real 25/25, Rust 1/1, panel local de caja 7/7 y panel de Edge 8/8 en navegador con JSON real. Certificacion de produccion: NO APTO (B3-19/S8). Pendientes de la Entrega 1 sin cambios (GDI multiples ejemplares, resultado desconocido de impresion y logos en Edge en Windows real).
**Condiciones.** Costo manual por historial (sin costo promedio por compras); marca actual del producto; panel local de caja no verificado dentro de una ventana del binario Windows (no se reconstruyo `target-pos-lab`); sin streaming en exportaciones (tope 50 000 filas, con aviso).
**Entrega 3 (Commerce Pro).** Spec `docs/superpowers/specs/2026-12-16-commerce-pro-design.md`. Bloque 1 (mermas con motivo cerrado, reporte valorado a la fecha, dialogo de registro) implementado y verificado. Bloques 2 (listas de precios, mayoreo, promociones, paquetes: motor unico JS/Rust con vectores compartidos y version de reglas en la proyeccion), 3 (importacion/exportacion de catalogo) y 4 (reportes programados) especificados, **no implementados**. Siguiente accion exacta: archivo de vectores compartidos + motor JS tras bandera, luego el puerto Rust.
**Recursos.** Espacio inicial C: 315 GB / D: 317 GB; final C: 313 GB / D: 317 GB (compilaciones de pruebas Rust en `target`, imagenes Docker propias ya existentes). `target-pos` (21 GB), `target-pos-lab` (9.5 GB) y `target-pos-product` conservados: siguen necesarios para las pruebas residuales de la Entrega 1 y para verificar el panel local en Windows. Contenedores `runly-f01e-*` y `runly-studio-e2e-*` pertenecen a otras sesiones y no se tocaron. Sin push, publicacion, despliegue ni migracion real.

### 18.18 Commerce Pro: motor de precios y promociones (2026-12-16, commits locales sin push)

Bloque 2 implementado: motor `pricing-v1` en JS y Rust con 22 vectores compartidos, reglas versionadas en central (tablas nuevas, migracion `20270303000000` sin aplicar a ninguna base real), cajas autonomas con migracion SQLite 20 y sincronizacion firmada del conjunto de reglas, verificacion de ventas offline contra la version exacta, lineas de ordenes centrales/restaurante, pantalla "Precios y promociones". Evidencia: pricing JS 2/2, Rust `pricing` 1/1 y `pricing_cart` 2/2 (promocion 2x1 + descuento manual encima; tres devoluciones de una unidad suman 66.66 exactos), PostgreSQL `catalog-price-rules` 5/5, regresiones Rust till/refund/analytics/folio/command_surface, pos y catalogo api 107/107, manifiestos 14/14, lint limpio. Pendiente del bloque: replicacion central a Edge de la tabla de reglas, etiqueta de promocion en la UI de la caja, verificacion dentro del binario Windows (se agrupa con la siguiente reconstruccion), recorrido de interfaz real de la pantalla. Siguen sin construir: bloque 3 (importacion de catalogo), bloque 4 (reportes programados) y los verticales de la seccion 7 del spec. Produccion y piloto: NO APTO. B3-19/S8 abierto.

### 18.19 Commerce Pro: clientes, credito, puntos, cotizaciones, apartados, catalogo, reportes programados, restaurante (2026-12-16, commits locales sin push)

**Hecho (PostgreSQL desechable, pruebas verdes).**
- Clientes sobre Contactos (`pos_customer_profile`: grupo de precio, limite y plazo de credito, puntos). Pantalla Clientes, selector en la caja de mostrador, comando `orderCustomer`; el grupo de precio entra al motor como `customerGroup`.
- Libro de credito append-only (`pos_credit_entry`; cargo, abono, reversa, ajuste; saldo siempre SUM, triggers contra UPDATE/DELETE, idempotencia por indice parcial). Limite, vencimiento FIFO que bloquea credito nuevo, abonos idempotentes que nunca son venta y entran a la sesion abierta de quien cobra. Metodos de pago CREDIT y POINTS exigen cliente. Reembolso y cancelacion revierten credito, puntos canjeados y puntos ganados (acumulativo, piso).
- Libro de puntos (`pos_loyalty_entry`) con configuracion por empresa.
- Cotizaciones (`pos_quote`: foto con precios, vigencia, EXPIRED calculado, conversion idempotente que reevalua precios e informa `priceChanged`) y apartados (`pos_layaway`: orden abierta cuyos anticipos son pagos ordinarios, liquida al cubrir el total, cancelar exige reembolsar antes).
- Importacion/exportacion de catalogo CSV/XLSX por SKU: plantilla, vista previa sin escribir, duplicados (SKU y codigo de barras), error por fila, confirmacion en lotes de 500 con idempotencia por hash de archivo y auditoria; la columna Costo solo con `pos.costs.manage` (verificado en servidor); exportacion neutraliza formulas. Dialogo en Productos.
- Reportes programados: fuente `pos_sales_daily` para `report.generate` + `email.send` de las automatizaciones existentes (ventas diarias de la empresa, periodo relativo, nunca con costos).
- Restaurante: se inspecciono lo existente (mesas, comandas, cocina, estaciones, meseros, modificadores, cuenta dividida por `allocatePayment`); la brecha real encontrada fue cambiar una cuenta abierta a otra mesa: comando `transferTable` implementado.

**Limitaciones registradas.** Apartado sin reserva de existencias (el stock se mueve al liquidar; disponibilidad validada en cada pago). Credito y puntos solo en linea (la caja autonoma no tiene concepto de cliente). Puntos pueden quedar en -1 por reversas redondeadas. Cotizacion reevalua precios al convertir. La pantalla de Cotizaciones/Apartados no existe (solo API). La importacion no crea categorias ni cambia unidad de productos existentes. Los flujos fiscales (CFDI) no se tocaron.

**No ejecutado.** Reconstruccion de `target-pos-lab` y verificacion de promociones/panel Analytics dentro del ejecutable Windows; recorrido de interfaz real de Precios, Clientes, selector, cobro con credito/puntos e importacion. Las 5 fallas de `pos-commerce-refunds/-sync/-recovery` y las 5 de `pos-restaurant-phase4` son del arnes (falta el trigger de stock) y son identicas sin estos cambios.

Produccion y piloto: NO APTO. B3-19/S8 abierto. Sin push, publicaciones ni migraciones reales.

### 18.20 Cierre funcional de Commerce Pro (Entrega 3) (2026-12-16, commits locales sin push)

**Dictamen.** Cierre funcional de desarrollo: **APTO CON CONDICIONES**. Aceptacion de laboratorio: parcial (ver No ejecutado). Certificacion de produccion: **NO APTO**; B3-19/S8 y las certificaciones de las Entregas 1 y 2 siguen abiertos para F08.

**Brechas cerradas desde 18.19.**
- Apartados con reserva efectiva: `pos_layaway_reservation` (migracion `20270305000000`, solo bases desechables). La reserva cuenta en `committedQuota` (que ya usaban ventas, ajustes de stock, cupos de terminal y delegaciones al Edge) solo mientras su apartado este ACTIVE y no vencido, por lo que cancelar, liquidar y vencer la liberan sin barrido. Se toma con los mismos candados de articulo que el libro de stock; la liquidacion excluye su propia reserva; las partidas quedan atadas a lo reservado (`LAYAWAY_LINES_CHANGED`); un apartado vencido no cobra (`LAYAWAY_EXPIRED`) y `extend` vuelve a reservar verificando existencias libres.
- Cotizaciones: la conversion fija cada partida al precio, descuento e impuesto cotizados (`pricing.pinned`, el repricing las omite); una cotizacion vencida exige `refresh` explicito (reprecia, nueva vigencia, auditoria con ambos totales); conversion directa a apartado con `layawayDueDate`.
- Puntos: la devolucion de puntos canjeados es exacta (la devolucion que cierra la orden regresa lo pendiente, nunca se pierde un punto por redondeo) y la reversa de lo ganado sigue acotada por lo ganado; un saldo negativo se expone como `pointsDebt` (deuda legitima por puntos ya gastados), no como error.
- Pantalla Cotizaciones y apartados (cotizar, enviar, convertir, actualizar precios, extender, cancelar) y dialogo Cambiar de mesa en el Comandero (`transferTable`).

**Verificado.** PostgreSQL desechable: clientes/credito/puntos/cotizaciones/apartados 11/11 (reservas, vencimiento, cancelacion, liquidacion, redondeo de puntos, precio cotizado); importacion 1/1; reglas 5/5; module-services 25/25; module-compiler 178/178; POS+catalogo API 107/107. Recorrido de interfaz real (`.e2e/pos-commerce-pro-ui.mjs`, 17/17): Precios y promociones, Clientes (condiciones, grupo de precio MAYOREO paga 90.00), venta a credito, estado de cuenta, abono de 40.00 que no es venta, cotizacion convertida en apartado desde la UI, reserva real (venta de 5 rechazada con 6 de 9 apartadas, 3 libres), cancelacion libera, importacion con vista previa y error por fila, permisos (cajero 403), tema oscuro y telefono sin desbordes. Cambio de mesa en el Comandero (`.e2e/pos-transfer-table-ui.mjs`, 3/3). Ejecutable Windows real (`commerce-pro-lab.mjs`, binario debug `target-pos` reconstruido de forma incremental, sin foco): regla 2x1 descargada firmada y usada sin conexion, etiqueta de promocion y total 100.00 en la caja, venta con folio, panel de Analitica autonomo (neto 100.00, descuentos 100.00, informacion local, sin costos), consolidacion central una sola vez con la misma regla (sin PRICE_RULE_MISMATCH).

**Fallas de arnes del restaurante, evidencia comparativa.** `pos-restaurant-phase4-postgres` falla 5 de 22 en el codigo actual y los mismos 5 casos (2, 12, 14, 15 y el de dos cajas sobre la ultima unidad) fallan en `d4ef77048`, antes de esta entrega (16 pasan, 5 fallan). Causa del arnes desechable: no tiene el trigger que mantiene `catalog_product.stock`. No se declaran aprobadas; quedan pendientes de un arnes con ese trigger.

**Reportes programados.** La fuente `pos_sales_daily` corre con las automatizaciones y el correo existentes: solo ventas de la empresa por dia, sin costos; los destinatarios son los del paso `email.send` (miembros de la empresa o direccion explicita, hasta 20, con tope por hora); quien crea la automatizacion necesita el permiso de automatizaciones. Brecha: una direccion externa puede recibir ventas si el administrador asi lo configura (comportamiento existente del paso de correo).

**Fiscal.** Sin cambios: el POS emite tickets comerciales, no CFDI, y los datos fiscales del contacto (RFC, uso de CFDI) existen sin flujo de emision; ventas a credito, apartados y anticipos no generan documento fiscal. Brecha documentada, sin reconstruir.

**Limitaciones que permanecen.** Credito y puntos solo en linea (la caja autonoma no tiene cliente). Una venta offline consolidada de mercancia apartada se rechaza como INSUFFICIENT_STOCK. Paridad de precios en el Edge cubierta por las pruebas de bundle y de importacion, sin laboratorio Edge nuevo. La importacion de catalogo no crea categorias.

**No ejecutado.** Laboratorio Edge con reglas, laboratorio de la pasada release (`target-pos-lab` no se reconstruyo), recorrido de interfaz de puntos y de Reportes programados en navegador (cubiertos por PostgreSQL y pruebas unitarias).

**Recursos.** C: 309 GB libres al inicio de esta tanda y al cierre; `target-pos` reutilizado (incremental, 21 s), `target-pos-lab` y `target-pos-product` intactos; pilas desechables eliminadas por los scripts.

### 18.21 Entrega 4: POS independiente y aplicaciones (2026-12-17, commits locales sin push)

Spec `docs/superpowers/specs/2026-12-17-pos-independent-apps-design.md`, plan `docs/superpowers/plans/2026-12-17-pos-independent-apps.md`. Cierre funcional; produccion y piloto siguen NO APTO.

**F06a dominios y shell web.** Tabla `pos_app_domain` (migracion `20270306000000_pos_app_domains`, sin aplicar a ninguna base real) hermana de `website_domain`, con exclusividad de host entre ambas por disparadores; el host oficial sale de `RUNLY_POS_OFFICIAL_HOST`, los subdominios de `RUNLY_POS_NAMESPACE_ROOT`, los dominios propios con prueba TXT `_runly-verify` como Website. Un host solo estrecha: rechaza hosts desconocidos, sin vincular o ambiguos, rechaza una empresa distinta a la del host (403 `host_company_mismatch`) y limita la API por lista permitida; nunca autoriza. El shell (`apps/desktop/src/shell/pos`) solo monta `runly.pos` y `runly.catalog`, con kiosco de interfaz (bloqueo por inactividad, desbloqueo y salida con contrasena, salida solo con `pos.settings.manage`) y la pestana "Dominios". Pruebas: PostgreSQL 6/6, guardia 7/7, kiosco 4/4, navegador sobre pila desechable 41/41. Sin DNS, certificados ni despliegues reales.

**Asistente y Windows.** Paso de preparacion compartido (`ui/readiness.js`, 4 pruebas): conexion, identidad, autorizacion, almacenamiento, catalogo, folios, sincronizacion y Edge, con la salida de cada bloqueo; una configuracion interrumpida retoma ahi al reiniciar. Comandos nativos `shell_*` (kiosco, inicio con Windows, contrato de actualizacion; ver `docs/RUNLY_POS_WINDOWS_KIOSK.md`). Candidato 0.10.0-rc.1 (lab y producto; el producto pasa el escaneo de textos de laboratorio). Ejecutable real: `shell-lab.mjs` 12/12, `till-lab.mjs` 30/30 (sin pasada release), `install-lab.mjs` I0-I7 con actualizacion 0.9.0-rc.2 a 0.10.0-rc.1 conservando identidad, turno y 5 ventas pendientes. I8 (desinstalacion tras cierre forzado, 3 ciclos) falla tambien con el instalador 0.9.0-rc.2 anterior ([false,true,true]): fallo previo del entorno, no de esta entrega; sigue abierto para F08. Cargo: 165 pruebas, 0 fallos.

**Android.** El mismo runtime Rust sobre Keystore, con camara y lectores; `docs/RUNLY_POS_ANDROID_F07.md`. Laboratorio en emulador x86_64 desechable `android-lab.mjs` 12/12 (reinicios, ventas sin conexion, consolidacion). Sin hardware real.

**Integridad.** Apartados y cupos/delegaciones son excluyentes bajo el mismo candado por articulo: nueva prueba en ambos ordenes y en carrera por las ultimas unidades (exactamente un ganador). Brecha real corregida: un excedente revisado cuyo egreso rechaza el libro por mercancia apartada ya no queda como `STOCK_LEDGER` sin salida; sigue revisable (`QUOTA_EXCEEDED`) con la instruccion de liberar existencias, sin perder la venta ni tocar la reserva del cliente (prueba en PostgreSQL). El fallo preexistente de liquidacion de apartados era un defecto del arnes: la fixture duplicaba el saldo del producto (el esquema actual ya abre un saldo LEGACY_UNALLOCATED); corregido, 12/12, sin cambio de inventario. Credito y puntos siguen solo en linea.

**Reportes programados.** Un reporte comercial (`pos_*`) adjunto a `email.send` solo puede ir a miembros de la empresa con `pos.analytics.read`; una direccion externa o un miembro sin permiso se rechaza con 403 `report_recipient_not_authorized` (3 pruebas). Cierra la brecha de 18.19; la lista explicita de destinatarios externos autorizados no se construyo (solo se bloquea). Brecha fiscal (CFDI) sin cambios; B3-19/S8 abierto.

**Pendiente fisico o del propietario (F08).** Firma Authenticode y de actualizacion, publicacion en Google Play, lectores/impresoras/cajones/basculas reales, telefonos y tabletas reales (Keystore con hardware, decodificacion de camara, bateria), 72 h sin red y 30 dias simulados, DNS y TLS reales del dominio del POS, logotipo definitivo de Runly POS.

### 18.22 Entrega 5: certificacion local (2026-12-17, commits locales sin push)

Candidato 0.10.0-rc.2 (commit de compilacion `aeb9f4d1f`). PostgreSQL 303/304 (1 defecto real corregido: dia del reporte de merma; el resto fixtures). Laboratorios rc.2: commerce 23, commerce-pro 8, refund 24, f05c0-refund 19, f05c0-pos 45, receipt 25 (0 FAIL). B3-19/S8 sigue **ABIERTO**: contencion del NetworkService demostrada, conexion directa del proceso navegador tras ~13 min no contenida. I8 inestable en el laboratorio, no reproducido aislado. Firma de actualizaciones: `update_sig.rs` (verificacion lista, sin descarga conectada). APK arm64 compilado, no ejecutado. Detalle y pendientes del propietario: `docs/RUNLY_POS_RELEASE_CERTIFICATION_E5.md`; procedimientos: `RUNLY_POS_PHYSICAL_CERTIFICATION_PROCEDURE.md`, `RUNLY_POS_DISTRIBUTION_RUNBOOK.md`, `RUNLY_POS_LONG_OFFLINE_F08.md`. Produccion y piloto: NO APTO.

Cierre local F08 (2026-12-17): flujo de actualizacion verificado (`shell_update_verify/apply`, shell-lab U2/U3), laboratorios edge-permanent 37, edge-hybrid 51, device-hub-f04b 35 con rc.2; `soak-72h.mjs` listo (solo prueba de humo), `b319-firewall.ps1` preparado sin verificar (B3-19 abierto, NO APTO), I8 dependiente del entorno. Candidato de producto `d031128d3`; detalle y hashes en `RUNLY_POS_RELEASE_CERTIFICATION_E5.md`.
