# F05-A Commerce Analytics (Entrega 2) - informe

Spec: `docs/superpowers/specs/2026-12-15-f05a-commerce-analytics-design.md` (contrato `analytics-v1`). Todo local, sin push.
Inicio: `23d1cfefb`. Commits: contrato y API, interfaz, Edge, medicion (ver `git log --grep "F05-A"`).

## 1. Dictamen

- **Cierre funcional de desarrollo: APTO CON CONDICIONES para Central y Edge; INCOMPLETO para POS autonomo.** No se declara el criterio de salida
  completo ("Central, Edge y POS autonomo presentan los datos de su alcance"), por eso no se inicia la Entrega 3.
- **Aceptacion de laboratorio:** PostgreSQL real 9/9, interfaz real 17/17 sobre pila desechable con ventas del motor real, medicion 100 000 ventas.
- **Certificacion de produccion:** NO APTO (B3-19/S8 abierto, produccion y piloto sin cambio).

## 2. Que se construyo

- API `/pos/analytics/*` (resumen, ventas agrupadas por 11 ejes, transacciones + detalle, devoluciones, cancelaciones, caja, inventario,
  rentabilidad, exportacion CSV/XLSX) sobre una sola CTE de movimientos (`SALE`, `RETURN`, `CANCEL`); la cancelacion se identifica por
  `pos_sale_cancellation` y su reembolso interno nunca cuenta como devolucion.
- Permisos nuevos (backend): `pos.analytics.read`, `.costs`, `.export`, `.all`. Sin `.all` todo (agregados, listas, detalle, exportacion) se limita a las
  operaciones propias; el inventario consolidado exige `.all`; costos y exportacion tienen permiso propio. Aislamiento por `company_id`.
- Interfaz `Analitica` en POS (`PosAnalyticsScreen`): filtros globales con chips y restablecer, KPI con comparacion contra el periodo anterior y
  navegacion al reporte, evolucion, formas de pago, productos, categorias, sucursales, terminales, cantidades por unidad, tablas paginadas con
  busqueda/orden, detalle documental, exportar, imprimir. Reutiliza `@runly/ui` y recharts.
- Edge: `/edge/analytics/*` sirve el mismo servicio desde la base local del Edge con la sucursal forzada; `scope` informa `EDGE_PERMANENT` /
  `EDGE_HYBRID`, operaciones pendientes y ultima sincronizacion; panel "Resumen comercial" en la administracion del Edge.
- Migracion local aditiva `20270301000000_pos_analytics_indexes` (`pos_order(company_id,paid_at)`, `pos_refund(company_id,created_at)`). No aplicada a ninguna base real.

## 3. Decisiones de semantica (resumen; formulas en el spec)

Devoluciones y cancelaciones se restan en el periodo en que ocurren (la fila conserva venta original y fecha). Importes: `net = total - impuesto`,
`gross = net + descuento`. Cantidades por unidad (`exact-v1`), nunca mezcladas. Fechas por dia local de la sucursal (zona de la sucursal, por defecto
America/Mexico_City). Dinero en `numeric` -> texto -> Decimal. El efectivo esperado reutiliza el contrato de caja (apertura + efectivo + entradas - salidas
+ entregas - devoluciones en efectivo) y marca `consistent=false` si el valor congelado de un corte no coincide.

## 4. Evidencia

| Prueba | Resultado |
|---|---|
| `node scripts/test-pos-analytics.mjs` (postgres:18 desechable, esquema actual) | 9/9. Oraculo calculado a mano: 5 ventas, 3 unidades, descuento, 2 impuestos, pagos mixtos, cancelacion, devolucion parcial, devolucion en otro periodo, 2 zonas horarias con limites de dia, 2 operadores, 2 terminales, sesiones, delegacion, empresa ajena, matriz de permisos, exportacion, Edge, sincronizacion pendiente |
| Agregados vs. detalle | por dia/semana/mes/hora/producto/categoria/sucursal/terminal/operador/origen suman igual al total; transacciones suman igual a ventas brutas |
| `.e2e/pos-analytics-ui.mjs` (pila Supabase desechable, ventas creadas/pagadas/canceladas/devueltas por el motor real) | 17/17: paridad API 255.20 = 336.40 - 58.00 - 23.20, ticket 85.07, cajero restringido, 403 en costos/exportacion/inventario, navegacion KPI, filtros y chips, CSV, tema oscuro (contraste), movil sin desborde, sin errores 5xx |
| lint, manifiestos, SDK, Edge | `pnpm lint` OK; manifiestos+SDK 119/119; Edge 12/12 |

## 5. Rendimiento (`node scripts/bench-pos-analytics.mjs --orders 100000`)

Entorno: Windows, i7-13620H 16 hilos, 32 GiB, PostgreSQL 18 (alpine) en Docker con tmpfs, API en proceso (sin red). Volumen: 100 000 ventas, 300 000 lineas,
100 000 pagos, 2 000 devoluciones, 500 cancelaciones, 2 196 sesiones, 365 dias. Mediana de 5 corridas (calentamiento descartado):

| Consulta | ms |
|---|---|
| resumen 30 dias (~8 mil ventas) | 274 |
| resumen 365 dias (todas) | 2 671 |
| ventas por dia 365 d / por producto 365 d | 1 365 / 1 370 |
| ventas por hora 30 d | 123 |
| transacciones pagina 1, 30 d / 365 d | 64 / 236 |
| devoluciones / cancelaciones 365 d | 22 / 14 |
| caja 30 d / inventario | 24 / 43 |
| exportar transacciones 30 d (CSV, 1.2 MiB) | 816 |

El tope del periodo es 366 dias; un resumen anual completo sobre 100 mil ventas tarda ~2.7 s (dos barridos: movimientos y cobros). Una primera
corrida con datos mal repartidos en un solo dia (todas las ventas en la ventana) dio el mismo peor caso. Mejora aplicada: el resumen recorre la tabla una
sola vez (totales = suma de los dias). No se midio concurrencia ni un volumen mayor.

## 6. Lo que NO esta hecho (sin declararlo aprobado)

- **POS autonomo (Tauri/SQLite): sin reportes locales.** Es la brecha que impide cerrar el criterio de salida y arrancar la Entrega 3. Siguiente accion exacta:
  reportes del turno y de la caja sobre su almacen local (ventas, devoluciones, cancelaciones, cobros, corte) con `scope.kind = DEVICE`, ultima sincronizacion y
  operaciones pendientes, reutilizando las mismas formulas.
- Panel de Edge: sintaxis y API verificadas; no se probo en navegador ni contra un Edge real.
- **Costos / utilidad / margen: `UNAVAILABLE`.** Ninguna venta, linea ni movimiento guarda costo historico. Cerrarlo exige capturar costo al vender (migracion y contrato nuevos) y es una decision de producto.
- Marca (el catalogo no tiene marca), stock minimo y valor de inventario (sin costo confiable): no se ofrecen.
- PDF = imprimir/guardar como PDF del navegador (sin generador de servidor). XLSX/CSV con tope de 50 000 filas, en memoria (sin streaming).
- Sincronizacion repetida: el analisis cuenta filas consolidadas (una por venta); la idempotencia de la importacion esta cubierta por las suites F02-E, no se repitio aqui.
- Aplicar la migracion de indices a las bases reales y deploy: no autorizado, no ejecutado.

## 7. Registro de pendientes de la Entrega 1 (seccion C del cierre) - sin cambios

| Pendiente | Estado |
|---|---|
| Logos historicos en Edge permanente | Conservacion por hash en el bundle verificada con test (2/2) y L1 en Windows real segun 18.16; sin prueba propia en esta entrega |
| GDI con multiples ejemplares en Windows | No verificado (R08-D2 cubrio copias parciales por Device Hub, no GDI) |
| Resultado desconocido de impresion en Windows | No se mueve a la alternativa (cubierto en Rust); recuperacion en Windows real no verificada |
| Resto de la seccion C | Sin cambios; pasan a la aceptacion de F08 |

B3-19/S8 sigue abierto. No se reinicio la Entrega 1 ni se uso como bloqueo.

## 8. Recursos

Esta sesion solo uso contenedores desechables propios (`runly-analytics-*`, pila `runly-purchases`/studio desechable), todos eliminados. No se tocaron
`target-pos`, `target-pos-lab` ni `target-pos-product` (siguen siendo necesarios para las pruebas residuales de la Entrega 1). Libre C: 315 GB, D: 317 GB,
igual que lo registrado en 18.15; no se atribuye ningun cambio de espacio a esta sesion y no se identifico el origen del consumo anterior de ~10 GB en C:.
