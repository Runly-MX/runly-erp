# F05-A Commerce Analytics (Entrega 2) - informe

Spec: `docs/superpowers/specs/2026-12-15-f05a-commerce-analytics-design.md` (contrato `analytics-v1`). Todo local, sin push.
Inicio: `23d1cfefb`. Commits: contrato y API, interfaz, Edge, medicion (ver `git log --grep "F05-A"`).

## 1. Dictamen

- **Cierre funcional de desarrollo: APTO CON CONDICIONES (Central, Edge y POS autonomo).** Cada modalidad muestra los datos de su alcance y lo declara
  (`scope.kind` = `CENTRAL`, `EDGE_PERMANENT`, `EDGE_HYBRID`, `DEVICE`). Costos historicos, utilidad y margen existen en Central y Edge; en la caja autonoma
  son `UNAVAILABLE` por diseno (los costos no viajan a los dispositivos). Condiciones: ver seccion 6.
- **Aceptacion de laboratorio:** PostgreSQL real 12/12 (oraculos calculados a mano, incluidos costos), interfaz real 22/22 sobre pila desechable con
  ventas del motor real, Rust/SQLite real 1/1 sobre ventas, devolucion parcial y cancelacion reales, panel local de la caja y panel de Edge en navegador
  real con el JSON real (7/7 y 8/8), medicion con 100 000 ventas.
- **Certificacion de produccion:** NO APTO (B3-19/S8 abierto, produccion y piloto sin cambio). Las migraciones nuevas no se aplicaron a ninguna base real.

## 2. Que se construyo

- API `/pos/analytics/*` (resumen, ventas agrupadas por 12 ejes incluida marca, transacciones + detalle, devoluciones, cancelaciones, caja, inventario,
  rentabilidad, exportacion CSV/XLSX) sobre una sola CTE de movimientos (`SALE`, `RETURN`, `CANCEL`); la cancelacion se identifica por
  `pos_sale_cancellation` y su reembolso interno nunca cuenta como devolucion.
- **Costos historicos (decision documentada en el spec, seccion 9).** No existia metodo de valoracion en el ERP (las compras no alimentan existencias del catalogo y
  ninguna venta guardaba costo). Minimo implementado: historial de costos solo-agregar `catalog_product_cost` (por producto, variante o sucursal, con vigencia) y un
  disparador de base de datos que estampa **una sola vez** `pos_order_line.unit_cost` con el costo vigente en la fecha comercial de la venta (`paid_at`), por lo que
  cubre ventas en linea, offline, importadas del Edge y consolidadas sin que el dispositivo conozca el costo. Un costo desconocido queda sin estampar (NULL), nunca cero;
  un costo fechado antes y registrado despues se aplica con `POST /pos/analytics/costs/backfill` usando el costo de la fecha de venta, no el actual. Un costo estampado
  es inmutable (disparador). Costo de devolucion/cancelacion = costo de la linea original x cantidad devuelta. Utilidad bruta = ingreso neto sin impuestos cubierto - costo;
  margen = utilidad / ingreso cubierto; `coverage` y `status` (`COMPLETE`/`PARTIAL`/`UNAVAILABLE`) hacen visible la informacion incompleta.
- **Marca, stock minimo, valoracion:** `catalog_product.brand` y `min_stock`; reporte de ventas por marca; inventario con existencia, delegacion (incluida, no sumada),
  stock bajo, baja rotacion (vendido en el periodo x 10 <= existencia), sin ventas y valor actual (existencia x costo vigente hoy, solo con permiso de costos, con productos sin costo contados aparte).
- Permisos (backend): `pos.analytics.read`, `.costs`, `.export`, `.all` y `pos.costs.manage` (administrar costos, marca y stock minimo). Sin `.all` todo se limita a las operaciones
  propias; el inventario consolidado exige `.all`; las columnas de costo solo se calculan con `.costs` (no se filtran por la interfaz). Aislamiento por `company_id`.
  `pos.analytics.all` significa todas las sucursales **de la empresa**: Runly no tiene hoy asignacion de usuarios a sucursales, por lo que no existe una restriccion por sucursal que `.all` pueda saltarse.
- Interfaz `Analitica` en POS: filtros globales con chips, KPI con comparacion y navegacion al reporte (incluidos costo, utilidad, margen y cobertura), tablas paginadas,
  detalle documental, pestanas Rentabilidad y Costos (alta de costo, marca, stock minimo, aplicar costos a ventas sin costo), exportar, imprimir con encabezado de reporte.
- Edge: `/edge/analytics/*` sirve el mismo servicio desde la base local con la sucursal forzada y costos activos; panel "Resumen comercial" con costo/utilidad/margen.
- **POS autonomo (Rust/SQLite):** `store/analytics.rs` calcula `analytics-v1` en la caja sobre sus propios documentos sellados (ventas, devoluciones, cancelaciones, sesiones,
  cuotas) y la accion IPC `pos_till/analytics`; panel `Analitica` en la caja con periodo, KPI, dia, formas de pago, productos, cantidades por unidad, operadores (solo supervisor),
  cortes con efectivo esperado/contado (el esperado de una sesion abierta respeta el corte ciego), existencia autorizada a la caja (supervisor), exportar CSV e imprimir.
  `scope`: `DEVICE`, local, operaciones pendientes de sincronizar, requieren atencion, ultima sincronizacion, resultado acotado (20 000 documentos) declarado. Un cajero solo ve sus operaciones.
  Costos: `UNAVAILABLE` con motivo explicito (no hay costos en la caja, ni en IPC ni en CSV). No descarga historial central.
- Migraciones locales aditivas, solo en bases desechables: `20270301000000_pos_analytics_indexes`, `20270302000000_pos_cost_history` (DDL) y `20270302000100_pos_cost_triggers` (disparadores).

## 3. Decisiones de semantica (resumen; formulas en el spec)

Devoluciones y cancelaciones se restan en el periodo en que ocurren (la fila conserva venta original y fecha). Importes: `net = total - impuesto`,
`gross = net + descuento`. Cantidades por unidad (`exact-v1`), nunca mezcladas. Fechas por dia local de la sucursal (zona de la sucursal, por defecto
America/Mexico_City; en la caja, zona del equipo). Dinero en `numeric` -> texto -> Decimal (en Rust, centavos enteros). El efectivo esperado reutiliza el contrato de caja
(en la caja, `Store::summary`, no una formula nueva). La marca de un reporte es la marca **actual** del producto (no se versiona).

## 4. Evidencia

| Prueba | Resultado |
|---|---|
| `node scripts/test-pos-analytics.mjs` (postgres:18 desechable, esquema actual + disparadores) | 12/12. Oraculo a mano: ventas, 3 unidades, descuento, 2 impuestos, pagos mixtos, cancelacion, devolucion parcial y en otro periodo, 2 zonas horarias, operadores, terminales, sesiones, delegacion, empresa ajena, permisos, exportacion, Edge, sincronizacion pendiente; **costos:** estampado a la fecha de venta, cambio posterior sin reescribir, devolucion/cancelacion con costo original, venta fraccionaria 0.333 kg, costo desconocido (cobertura 85.00 %, nunca cero), respaldo posterior idempotente, inmutabilidad, gestion de costos con permisos y validacion, marca, stock bajo, valoracion |
| Agregados vs. detalle | por dia/semana/mes/hora/producto/categoria/sucursal/terminal/operador/origen suman igual al total |
| `.e2e/pos-analytics-ui.mjs` (pila Supabase desechable, ventas del motor real) | 22/22: paridad API 255.20 = 336.40 - 58.00 - 23.20; costo 88.00, ingreso 220.00, utilidad 132.00, margen 60.00 % COMPLETE; un cambio posterior de costo no mueve la utilidad pasada; tablero y pestanas Rentabilidad/Costos; cajero restringido; CSV; contraste oscuro; movil |
| `cargo test --test analytics` (SQLite real, ventas/devolucion parcial/cancelacion reales) | 1/1: cancelacion aparte de devolucion, cantidades por unidad, ticket = neto / ventas no canceladas, efectivo esperado = el del corte, cajero ve solo lo propio, rango invalido, costo `UNAVAILABLE`; `command_surface` 2/2, `till` 14/14 |
| `.e2e/pos-local-analytics-ui.mjs` (navegador real, JSON real de Rust) | 7/7: alcance local, pendientes de sincronizar, costo no disponible (no cero), IPC, CSV con identificacion y sin costos |
| `.e2e/edge-admin-analytics-ui.mjs` (navegador real, `edge-admin.html` servido tal cual, JSON real del router Edge) | 8/8 en escritorio claro y telefono oscuro |
| lint, manifiestos, SDK, Edge | `pnpm lint` OK; manifiestos + SDK + API 122/122; Edge 12/12 |

## 5. Rendimiento (`node scripts/bench-pos-analytics.mjs --orders 100000`)

Entorno: Windows, i7-13620H 16 hilos, 32 GiB, PostgreSQL 18 (alpine) en Docker con tmpfs, API en proceso (sin red). Volumen: 100 000 ventas, 300 000 lineas,
100 000 pagos, 2 000 devoluciones, 500 cancelaciones, 2 196 sesiones, 365 dias. Mediana de 5 corridas (calentamiento descartado).
**Lineas base originales (sin costos, condiciones iguales): resumen 30 d 274 ms, resumen 365 d 2 671 ms, transacciones pagina 1 (30 d) 64 ms.**

Consultas nuevas o afectadas por esta fase (con costos, 300 000 lineas estampadas):

| Consulta | ms |
|---|---|
| resumen 30 dias con costo/utilidad | 338 |
| resumen 365 dias con costo/utilidad | 3 159 |
| ventas por dia 365 d / por producto 365 d (con costo) | 1 573 / 1 603 |
| ventas por marca 365 d (con costo) / rentabilidad por producto 365 d | 1 436 / 1 600 |
| inventario 30 d (con valoracion) / stock bajo / baja rotacion 365 d | 55 / 49 / 288 |
| lista de costos (pagina de 50) | 6 |
| respaldo de costos (estampar 100 000 ventas, un solo paso) | 15.0 s |
| transacciones 30 d / 365 d, devoluciones, cancelaciones, caja, exportar CSV | 73 / 247, 22, 15, 22, 797 (sin cambio material) |

Las columnas de costo agregan ~20 % al resumen (columnas extra sobre la misma CTE). El tope del periodo es 366 dias. No se midio concurrencia ni un volumen mayor ni la caja Tauri bajo carga.

## 6. Condiciones y lo que NO esta hecho (sin declararlo aprobado)

- **Costos:** el costo no se captura en compras ni se valora por promedio/FIFO; es un historial manual por producto (documentado como limitacion). Lo que no tenga costo
  figura como cobertura incompleta. La caja autonoma no muestra utilidad. El costo de ventas anteriores al primer costo registrado queda `UNAVAILABLE` hasta aplicar un costo fechado antes.
- La marca de reportes es la marca actual del producto, no la de la fecha de la venta. El valor de inventario es una valoracion actual, no historica.
- Panel local de la caja y panel de Edge: verificados en navegador real con el JSON real de Rust/PostgreSQL, **no** dentro de una ventana del binario Windows (eso exige reconstruir `target-pos-lab`; no se hizo para no gastar disco).
- Existencia en la caja: solo la cuota autorizada de la terminal (parte de la sucursal); bajo un Edge no hay cuota y el inventario local queda vacio por diseno.
- PDF = imprimir/guardar como PDF del navegador con encabezado de reporte. XLSX/CSV con tope de 50 000 filas: al excederlo la API responde con el motivo y la interfaz indica acotar periodo/filtros (no se recorta en silencio); no hay streaming.
- Aplicar migraciones a bases reales y deploy: no autorizado, no ejecutado.

## 7. Registro de pendientes de la Entrega 1 (seccion C del cierre) - sin cambios

| Pendiente | Estado |
|---|---|
| Logos historicos en Edge permanente | Conservacion por hash en el bundle verificada con test (2/2) y L1 en Windows real segun 18.16; sin prueba propia en esta entrega |
| GDI con multiples ejemplares en Windows | No verificado (R08-D2 cubrio copias parciales por Device Hub, no GDI) |
| Resultado desconocido de impresion en Windows | No se mueve a la alternativa (cubierto en Rust); recuperacion en Windows real no verificada |
| Resto de la seccion C | Sin cambios; pasan a la aceptacion de F08 |

B3-19/S8 sigue abierto. No se reinicio la Entrega 1 ni se uso como bloqueo.

## 8. Recursos

Solo contenedores desechables propios (`runly-analytics-*`, pila `runly-purchases`/studio desechable), eliminados. Se compilaron pruebas de Rust en el directorio `target` existente
(sin reconstruir `target-pos`, `target-pos-lab` ni `target-pos-product`, que siguen necesarios para las pruebas residuales de la Entrega 1). Espacio inicial/final: ver cierre de sesion en 18.16 del registro.
