# MI02-A1 scenario evaluation (generated)

| Scenario | Discovery | Contract | Authorization | Execution | Verdict / pending |
|---|---|---|---|---|---|
| 1 Contar switches | approved | top-ranked: runly.inventory:inventory_aggregate | permission-gated (catalog) | read via MCP/MirAI | Filtro "switches" y conteo exacto dependen de la interpretacion de MI03; hoy se cuenta con inventory_aggregate sobre categoria/texto. |
| 2 Inventarios de computadoras en agosto y noviembre | approved | top-ranked: runly.inventory:inventory_aggregate | permission-gated (catalog) | read via MCP/MirAI | Dos periodos no contiguos: Home Query y agregacion los soportan por mes, la combinacion se valida en MI03. |
| 3 Vehiculos con mantenimiento pendiente | approved | top-ranked: runly.fleet:fleet_aggregate | permission-gated (catalog) | read via MCP/MirAI | Fuente Home fleet.service y herramientas de flotilla; el criterio "pendiente" es regla de MI03. |
| 4 Mis tareas pendientes | approved | top-ranked: runly.projects:projects_detail | permission-gated (catalog) | read via MCP/MirAI | Falta resolver "mis" desde la identidad autenticada (MI02-A2/MI03). |
| 5 Compras de este mes | approved | top-ranked: runly.purchases:purchases_aggregate | permission-gated (catalog) | read via MCP/MirAI | Periodo "este mes" lo cubre Home Query; sin dependencia de escritura. |
| 6 Esta factura existe en Compras | approved | top-ranked: runly.purchases:purchases_aggregate | permission-gated (catalog) | read via MCP/MirAI | Busqueda por folio/proveedor; extraccion de la factura desde documento es MI02-E. |
| 7 Series existentes en Inventarios | approved | top-ranked: runly.inventory:inventory_aggregate | permission-gated (catalog) | read via MCP/MirAI | Validacion por lote de series: inventory_deep_search; lote grande requiere ResultSet/MI04. |
| 8 Series en fotografias | approved | top-ranked: runly.files:content_read | permission-gated (catalog) | read via MCP/MirAI | OCR y evidencia ya existen en Files/Inventario; cruce completo es MI04. |
| 9 Asignar grupo Necesidades Aeropuerto | absent (expected: capability does not exist yet) | none found | permission-gated (catalog) | no | BLOQUEADO: sin capacidad de campos personalizados ni escritura masiva sobre ResultSet (MI02-C/D). |
| 10 Crear orden de compra relacionada con inventarios | approved | top-ranked: runly.purchases:purchases.documents.create_from_source | permission-gated (catalog) | proposal only (human approval) | Solo existe preparar/confirmar por propuesta humana; relacion con inventarios y creacion desde documento son MI02-E. |
