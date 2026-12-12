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
