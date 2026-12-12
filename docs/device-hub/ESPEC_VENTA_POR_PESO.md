# Especificación de la venta por peso (no implementada)

Estado: especificación de F04-E (2026-12-12). **Nada de esto está implementado**: el POS local vende solo cantidades enteras y una lectura de báscula nunca entra a una venta (lab de básculas Z2, lab integrado W3). Implementarla es una fase propia que debe coordinarse con F05-A (Commerce Analytics), porque cambia cantidades en reportes, inventario y devoluciones. Base técnica: sección 3.7 del informe F04-D.

## 1. Decisiones de modelo

| Tema | Propuesta |
|---|---|
| Unidad base | Por artículo: `PIECE` (entera) o masa `KG` (base), con `G`, `LB`, `OZ` solo como unidades de captura |
| Precisión de cantidad | Decimal escalado a milésimas (3 decimales) en todo el sistema: SQLite (entero x 1000), contrato offline (cadena decimal), central `Decimal(12,3)` |
| Cantidad fraccionada | Solo en artículos con unidad de masa; un artículo `PIECE` sigue rechazando decimales |
| Conversiones | Factores exactos fijos (1 lb = 0.45359237 kg, 1 oz = 0.028349523125 kg); la cantidad vendida se guarda en la unidad base del artículo, con la unidad y el valor capturados como evidencia |
| Precio por unidad de medida | `unitPrice` por unidad base (por kg); el importe de línea = cantidad x precio |
| Redondeo monetario | Por línea, mitad hacia arriba a centavos, con `money.js`/`money.rs`; impuestos calculados sobre el importe redondeado de la línea, igual que hoy |
| Origen de la cantidad | `MANUAL`, `SCALE` (con `readingId` del evento `runly.weight-event/v1`, estable, no vencido, sin tara pendiente) o `BARCODE_VARIABLE` (GS1 02/20-29, decodificación por plantilla configurada) |
| Lectura válida | Solo `status = OK`, estable, unidad configurada, dentro de su validez de 3 s; nunca se agrega sola: una persona confirma la línea |

## 2. Efectos por área

| Área | Cambio necesario |
|---|---|
| Libro de inventario | Consumos en milésimas; saldo central `CatalogStockBalance.quantity` hoy es `Int` y debe pasar a decimal |
| Cupos autónomos | Cupos de stock en milésimas por artículo de masa; el consumo offline descuenta la cantidad exacta |
| Delegaciones Edge | La autoridad de stock del Edge usa la misma escala; versión nueva del protocolo de sincronización |
| Devoluciones parciales | Por cantidad decimal hasta lo vendido (milésimas), con importe prorrateado y redondeo definido por línea |
| Impuestos | Sin cambio de reglas; se aplican al importe de línea |
| Descuentos | Por línea (porcentaje o importe) sobre el importe calculado; nunca cambian la cantidad |
| Folios | Sin cambio |
| Recibos | Línea muestra cantidad con unidad (`1.250 kg x $89.00/kg`) y origen si es de báscula |
| Reportes (F05-A) | Cantidades decimales con unidad; no sumar piezas con kilos |
| Pantalla del cliente | Muestra cantidad con unidad y precio por unidad |

## 3. Migraciones (orden sugerido, todas forward)

1. Central: unidad de venta por artículo; `CatalogStockBalance.quantity` a decimal; contratos de stock.
2. Contrato offline: versión nueva con cantidades decimales en cadena.
3. SQLite local: `cart_reserve.qty`, `stock_consumption.qty`, `refund_line.qty`/`sold_qty`, `local_sim.qty` de `INTEGER > 0` a milésimas, reescribiendo triggers de inmutabilidad y de devolución, con prueba de actualización desde la versión vigente sin pérdida.
4. Rust: `cart_add`/`cart_set_qty`, `charge_confirm`, recibo, devoluciones, disponibilidad.
5. UI: captura desde báscula con confirmación de una persona.

## 4. Criterios de aceptación (para la fase que lo implemente)

- Ninguna venta entera existente cambia de importe ni de cantidad tras migrar.
- Una lectura inestable, vencida, de otra unidad o con error nunca produce una línea.
- Devolución parcial de 0.500 kg de una venta de 1.250 kg con importe e impuestos correctos, también offline y vía Edge.
- Reportes de F05-A distinguen unidades.
