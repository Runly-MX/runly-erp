---
viewKey: /purchases/orders
title: Órdenes
summary: Órdenes de compra a proveedores, con sus conceptos, totales y avance de recepción.
---
Las órdenes de compra registran lo que pediste a un proveedor.

- Filtra por estado (Borrador, Por aprobar, Aprobada, Emitida, Recepción parcial, Recibida, Cerrada o Cancelada), busca por folio o filtra por proveedor.
- "Nueva orden" abre el editor: elige el proveedor, la fecha esperada y las condiciones de pago, y agrega conceptos (bien o servicio, cantidad, unidad, precio e impuesto). Los totales se calculan solos.
- Una orden solo se edita en Borrador. Al enviarla pasa a aprobación si una política lo pide; después se emite al proveedor.
- Ya registrada, "Corregir datos" permite corregir el folio interno, la referencia del proveedor, las observaciones, la fecha esperada (mientras espera entregas) y las condiciones de pago (si sus facturas no tienen pagos). Pide un motivo y queda en la pestaña "Historial" (sección Correcciones) con quién, cuándo y qué cambió. Proveedor, moneda, conceptos e importes no se corrigen: cancela y registra de nuevo. Requiere el permiso "Corregir órdenes registradas".
- El detalle de una orden muestra arriba el proveedor, las fechas y las condiciones; a un lado, el "Siguiente paso" (qué falta y quién lo hace, según el estado, tus permisos y la política), la política de compras, el avance de recepción y facturación, los documentos relacionados y qué se puede corregir.
- Pestañas: Partidas (pedido, recibido y pendiente por partida; los servicios no se reciben), Recepciones, Inventario, Archivos e Historial (correcciones y actividad).
- La tarjeta de política solo se pone en rojo cuando bloquea la siguiente acción del documento; si no, aparece cerrada y dice qué bloquea cada requisito.
- En la pestaña Inventario relacionas activos existentes o creas activos nuevos a partir de un concepto. Ahí mismo puedes capturar o corregir el número de activo de cada uno; los que no lo tienen aparecen como "Sin número de activo". La búsqueda de órdenes y facturas también encuentra por número de activo o serie.
- La vista "Sin factura" muestra las órdenes que aún no tienen una factura vigente.
- "Relacionar factura" en el detalle de la orden vincula una o varias facturas existentes (hasta 50 por vez): marca las que quieras y revisa cuántos inventarios tomarán la orden antes de confirmar. Una orden puede tener varias facturas, pero una factura solo una orden. Los activos de la factura también toman la orden, salvo los que ya tengan otra. Está disponible en cualquier modo, requiere el permiso "Gestionar relaciones de compra" y no se ofrece en documentos cancelados. Desde un activo, "¿Relacionar factura y orden?" aparece cuando ambos documentos aún no están relacionados.
- También puedes pedírselo a MirAI por folio, por ejemplo: "relaciona la factura 1234 con la orden de compra OC-000001". MirAI prepara una tarjeta y solo aplica el cambio cuando la confirmas.
- Puedes nombrar varias facturas ("relaciona las facturas F-1, F-2 y F-3 con la orden OC-9") o preguntar "qué falta por recibir de la orden OC-9" y "qué inventarios tiene la orden OC-9".
- Si falta una etapa obligatoria (por ejemplo, tres cotizaciones), Runly te muestra qué falta antes de emitir.
- Desde la ficha de un activo, "Crear orden" abre este editor con el activo ya relacionado.
- El folio de la orden lo escribes tú: puedes usar el formato de tu empresa o capturar el folio de una orden pasada (la fecha también puede ser anterior). Si lo dejas vacío, Runly lo genera con el formato configurado.
- Además del folio, cada orden tiene un consecutivo interno automático (N.º 1, 2, 3...) que nunca se repite, aunque escribas folios a mano.
