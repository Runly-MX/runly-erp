# MirAI x Compras: inteligencia de compras y contexto de ejecucion compartido

Base: `8cef0fb79`. No se hizo push, no se publicaron imagenes, no se desplego. Sin creditos de IA comerciales (los labs no usan proveedor de IA).
Evidencias: `docs/mirai-enterprise/purchases-lab-report.json`, `lab-report.json`, `lab-admin-report.json`, `matrix.json` / `matrix.md`.
Reproducir: `bash scripts/mirai-mi02a1/lab-up.sh purch-lab 55441`, exportar `RUNLY_MI02A1_LAB_URL` con la URL que imprime, y luego
`node scripts/mirai-purchases/lab.mjs`, `node scripts/mirai-enterprise/lab.mjs` (usa el reporte anterior para contar Compras) y `node scripts/mirai-enterprise/lab-admin.mjs`.
Correr `lab.mjs` de enterprise AL FINAL: su control de modulos deja la base sin las filas `runly.inventory`/`runly.purchases` (preexistente); recrear el lab antes de repetir.

## 1. Causa de las limitaciones anteriores

- Las operaciones de seleccion de Compras (`purchases_select`, `selection_*`, `history`, `files`, `schema`) exigen un `grantId` de sesion MCP en `recordBinding`; MirAI pasaba `grantId: null`, asi que quedaban `read-not-runnable`.
- `purchases_list_approvals`, `purchases_search_documents` y `purchases_spend_summary` estaban en `PILOT_READ_DENY` porque el escaneo de privacidad MI02-E no pudo ejecutarlas con datos reales: `availableOperations` las ocultaba sin un flujo de Compras configurado. Ademas `spend_summary` sumaba en JS y mezclaba monedas en `total`.
- Recepciones parciales: la accion existente solo recibia "todo lo pendiente".

## 2. Contexto de ejecucion compartido

`apps/api/src/routes/chat/mirai-execution-scope.js`: el binding del almacen de inteligencia (el mismo de MCP) pasa a ser propietario + empresa + conversacion, con `grantId = "mirai:<conversationId>"`. No se simula una sesion MCP ni hay llamadas HTTP; el almacen, la huella de acceso (permisos/scope/esquema) y la revalidacion por uso son los existentes. Falla cerrado sin conversacion valida. Lo usan el runner de lecturas y `accessFor` de las acciones (escrituras). MCP no cambio (`recordBinding` intacto; 121 pruebas MCP pasan, 27 omitidas por requerir su entorno).
Verificado: otra conversacion del mismo usuario, otro usuario/empresa, sin conversacion, ids de otra empresa, permiso revocado entre captura y uso, ttl del almacen (900 s por defecto) y liberacion explicita.
Contrato reutilizable por RME3 y masivas: `miraiBinding(ctx)` + `SELECTION_READS` por modulo; ampliar a otro modulo es agregar su lista, no un almacen nuevo. No se implemento RME3 dinamico.

## 3. Servicios reutilizados

`createPurchasesServices` (listado, procurement, recepciones), `createNativeDomainProvider` (validacion, estado borrador, compuertas de workflow y modo economico) y `planReceipt` (misma matematica y proteccion de sobre-recepcion que el servicio).

## 4. Lecturas

Integradas: `purchases_search_documents`, `purchases_list_approvals`, `purchases_spend_summary` (reescrita), `purchases_select`, `purchases_selection_read|derive|renew|release`, `purchases_history`, `purchases_files`, `purchases_schema`. Nuevas: `purchases_order_detail`, `purchases_pending_delivery`, `purchases_quantity_issues`, `purchases_price_history`.
- Todo se calcula en SQL/Decimal; nada de filas al modelo; paginacion con `siguiente`.
- Importes por moneda, nunca sumados entre monedas. Ordenado (ordenes), facturado y pagado (facturas) son campos distintos; las ordenes se etiquetan como "ordenado", sin implicar recepcion, factura ni pago.
- `deep_search`/`aggregate`/`relations`/`pending` ya estaban integradas y siguen igual.

## 5. Escrituras (todas apagadas por defecto; propuesta, efectos visibles, confirmacion humana, caducidad por version)

- `purchases.order.line.add` y `purchases.order.line.update` (NEW, solo ordenes en borrador, pasan por la actualizacion validada del servicio, rechazan partidas inexistentes y cambios concurrentes).
- `purchases.receipt.create` ahora admite recepcion parcial por partida (`lines`), con vista previa por partida (acumulado vs pedido) y estado resultante; pasa de "unverified" a "staged". No crea inventario ni asientos; la confirmacion duplicada registra una sola recepcion; sobre-recepcion rechazada al proponer.
- Siguen restringidas o bloqueadas: aprobar/rechazar (bloqueada por politica), pagos, cancelar, eliminar, emitir, vincular facturas/remisiones masivamente (`records.command`, `append_lines`, `documents.*` MCP: restringidas, no certificadas para MirAI).

## 6. Cobertura de partidas, recepciones, facturas, documentacion

Partidas: lectura completa y agregar/modificar en borrador. Recepciones: lectura, parcial y completa con propuesta. Facturas: lectura de facturas relacionadas (relacion explicita en `entity_relation`, con su origen), importes facturado/pagado. Documentacion: archivos asociados por `purchase_file`, solo nombres y tipo, filtrados por la visibilidad real de archivos; sin URLs firmadas.
No hay entidad de "remision" en Compras: la recepcion es el documento de entrada (la lectura lo indica). No se vincularon facturas desde MirAI (no hay servicio unitario seguro; queda restringido).

## 7. Relaciones entre modulos

Se reutiliza lo existente (`purchases_relations`, relaciones `entity_relation`). El detalle de orden solo muestra relaciones explicitas y su origen. Coincidencias textuales/OCR/modelo no se convierten en relaciones. Reconciliacion documental queda fuera (Document Intelligence).

## 8. Administracion de capacidades

Sin pantalla nueva: el catalogo sale de la misma matriz. Escrituras nuevas desactivadas por defecto (`NEW_ACTIONS`); `purchases.receipt.create` es `EXISTING_STAGED`. La politica de instancia/empresa se revalida al descubrir, preparar y confirmar (`lab-admin.mjs` 19/19).
Cifras reales de la matriz (no objetivos): capacidades universales 331 -> 335 (4 lecturas nuevas); lecturas integradas 40 -> 55 (11 de Compras); escrituras de MirAI nuevas 15 -> 17; Compras: 32 lecturas / 15 escrituras, 5 escrituras integradas.

## 9. Seguridad

Aislamiento multiempresa, permisos granulares (`purchases.order.read`, `purchases.invoice.read`, `files.assets.read`), referencias ajenas/caducadas, revocacion, idempotencia, cambio concurrente y ambiguedad de proveedor/partida estan cubiertos en el lab. El modelo no confirma propuestas (flujo existente de tarjeta). Texto de documentos y registros se trata como dato (los resultados pasan por `redact`). Sin SQL generado por el modelo: las consultas son fijas y parametrizadas.

## 10. Rendimiento y contexto

Contexto inicial sin cambio: el runner expone solo dos herramientas fijas (798 caracteres de definiciones). Consulta representativa "ordenes pendientes de recibir": descubrimiento 1 226 caracteres + resultado 865; detalle de orden 1 058. Sin regresion de Home (suites de chat/IA: 732/732).

## 11. Pruebas

- `scripts/mirai-purchases/lab.mjs`: 37 controles y 3 recorridos de escritura, PostgreSQL real, 0 fallos.
- Regresion enterprise: 25/25 recorridos, 19 controles, 17/17 acciones nuevas y 11/11 existentes cubiertas; admin 19/19.
- Unitarias: chat + compras + IA 732/732; MCP 121 pasan; lint limpio en lo tocado; matriz vigente (`--check`).
- Se corrigieron enlaces profundos de Compras (`/app/m/runly.purchases/purchases/<tipo>/<id>`) en acciones existentes.

## 12. Fichas de Compras

Orden: proveedor, estado, moneda, total, fecha, partidas, resumen de recepcion y enlace real; los archivos de la ficha (`/chat/entities/attachments`) ahora incluyen ordenes y facturas por `purchase_file` (nada por texto u OCR, visibilidad por archivo, otra empresa no ve nada). La ficha se verifico con datos reales en el lab; **no** se repitieron capturas de navegador (no hubo cambios visuales en el componente, solo en datos del backend), por lo que escritorio/movil/claro/oscuro no se re-validaron.

## 13. Limitaciones reales

- Sin pruebas con modelo real (certificacion limitada pendiente; el lab no usa IA).
- No se vincularon facturas/remisiones, no se aprueba, paga, cancela ni elimina desde MirAI.
- Las cantidades agregadas de `purchases_pending_delivery` mezclan unidades distintas (se advierte; el detalle por partida es exacto).
- `purchases_price_history` busca por texto de la descripcion de la partida (no por producto de inventario).
- El control de ordenes sin factura usa la relacion explicita, no coincidencias.
- No se probo la ejecucion de un modelo con las 4 lecturas nuevas en una conversacion Home real.

## 14. Compatibilidad futura con RME3

El binding (`mirai:<conversationId>`) y `SELECTION_READS` permiten abrir selecciones persistentes de RME3/masivas sin otro almacen. Pendiente: lecturas/escrituras RME3 dinamicas, reconciliacion documental y memoria, fuera de esta entrega.
