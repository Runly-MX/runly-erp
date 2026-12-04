# Runly Home 2.1 - Q0: auditoria y plan

Fecha: 2026-12-03. Estado: Q0 cerrada como auditoria. No se modifico codigo funcional, no hay migraciones, no se tocaron MirAI 2.0 ni el Constructor. Base: `a8cd67a20` (Home 2.0 publicado) y `docs/audits/RUNLY_MIRAI_2_M0_AUDIT.md`.

## 1. Conclusion

El Home 2.1 no necesita un motor nuevo desde cero. Runly ya tiene, sin IA:

- funciones de consulta con permisos, empresa y areas (las "herramientas" de MirAI), que el adaptador MCP ya ejecuta sin modelo;
- el filtro de Inventario validado con Zod, la exportacion CSV/XLSX en streaming con proteccion contra formulas, el PDF con marca y las graficas (recharts);
- la lectura de XLSX/CSV/PDF/DOCX en hilos aislados.

Falta una capa delgada: un **plan de consulta** versionado, un endpoint que lo valide y ejecute sobre esas funciones, una gramatica analitica junto al motor de intenciones y una superficie de resultados en el Home. El camino mas corto es una vertical de Inventario de unos 8 bloques (§8).

## 2. Los cuatro motores

| Motor | Hoy | Entrada | Salida | IA |
| --- | --- | --- | --- | --- |
| Busqueda | `useCommandEngine` + `GET /search` (`apps/api/src/routes/search-routes.js`) | texto | filas de registros, personas, archivos | no |
| Intenciones / acciones | `lib/universal/intents.js` (14 intenciones cerradas), `commands.js`, `homeSearch` | texto | navegar, borrador, acotar busqueda | no |
| **Consultas (nuevo)** | no existe | texto -> plan estructurado | numero, tabla, grafica, informe, archivo | no |
| MirAI | `routes/chat/mirai-service.js` + registro de capacidades | conversacion | texto, propuestas | si (Groq/Ollama) |

Integracion: una sola entrada (el compositor) y un solo resolvedor (`buildUniversal`). La gramatica analitica es un productor mas de `buildUniversal`, como `intents.js`; produce una fila "Consulta" que, al elegirse, abre la superficie de resultados. Permisos y modulos los resuelve el servidor con el mismo registro de capacidades que usa MirAI; no se duplica nada.

## 3. Herramientas de MirAI como capacidades deterministas

**Si son reutilizables sin modelo.** Evidencia:

- Cada herramienta es `{ name, permission, definition, run(args, actx) }`; `run` es una consulta Prisma, sin llamada a proveedor (`apps/api/src/services/capabilities/inventory-queries.js`).
- `apps/api/src/mcp/adapters/inventory.js:188` ya ejecuta `inventory_summary` sin modelo ("never invokes an AI provider").
- El registro (`routes/chat/mirai-capability-registry.js`) filtra por modulo instalado, habilitado por empresa y permiso en la empresa activa; el contexto (`mirai-scoped-context.js`) evita fugas entre empresas. Se construye siempre, con o sin `GROQ_API_KEY` (`routes/chat/index.js:182`).
- `inventory_summary`/`inventory_search` aplican el ambito por areas (`scopeWhere`) antes de contar: los conteos ya respetan permisos por registro.

**Condiciones para reutilizarlas de forma segura:**

1. Lista blanca explicita de herramientas para el Home. Excluir las que salen a internet o a un modelo: `*_public_*`, `web_search`, `describe_image`, `read_attachment` (imagenes van a vision de Groq).
2. Pasar `scope: 'company'` (en el Home no hay `pageContext`).
3. Los argumentos se validan con el Zod de la herramienta (`queryArgsSchema`, `inventoryFiltersSchema`), no con el JSON Schema pensado para el modelo.
4. Las salidas son para un modelo (claves en espanol, muestras de 30, top 40). El Home necesita resultados tabulares completos y agrupaciones libres: se anaden funciones nuevas al mismo archivo de capacidades (§6), que MirAI tambien gana.

| Herramienta existente | Sirve para el Home | Nota |
| --- | --- | --- |
| `inventory_summary` | conteo total, sin serie | agrupa solo por marca+modelo+tipo (top 40): insuficiente para "por ubicacion" |
| `inventory_search` | listado | maximo 30; el Home usa `inventoryService.listItems` paginado (como MCP) |
| `inventory_catalogs` | resolver "Cisco", "switch", "bodega" | marcas, tipos, ubicaciones, modelos, campos |
| `fleet_summary` | total, por estado/tipo, polizas por vencer | listo |
| `purchases_spend_summary`, `purchases_pending`, `purchases_list_approvals` | Q4 | revisar forma de salida |
| `projects_task_summary`, `calendar_summary` | Q4 | listos como conteos |
| Mensajes sin leer | ya resuelto en el cliente (cache de Chat) | sin cambio |

## 4. Motor de intenciones: ampliar + complemento

`intents.js` es un clasificador de verbos y terminos con puntuacion; las sobras solo sirven como texto de busqueda. No representa operacion, filtros por valor, agrupacion, periodo ni presentacion, y no conoce catalogos. Conclusion: **se reutiliza `textMatch.js` (tokens, acentos, errores de escritura) y la forma de registro por modulo, y se anade un componente complementario**:

- **Cliente, puro y sincrono** (`lib/universal/query/grammar.js`): detecta operacion (`cuantos`, `total de` -> count; `por`, `agrupar/separar por` -> group; `grafica` -> chart; `informe/reporte` -> report; `exportar` -> export), entidad (terminos del modulo), filtros de vocabulario cerrado (`sin serie`, `propuestos para baja`, `en mantenimiento`), periodo (`hoy`, `esta semana`, `este mes`, `entre X y Y`) y deja las palabras sobrantes como `terms`. Sirve las sugerencias mientras se escribe sin red.
- **Servidor** (`POST /home/query`): resuelve `terms` contra los catalogos autorizados de la empresa (marca, tipo, ubicacion, area, modelo) y devuelve plan resuelto, o ambiguedades si un termino casa con varios catalogos o ninguno. Los datos de catalogo nunca se precargan en el cliente.

Ejemplo verificado contra el modelo real: "cuantos equipos Cisco tenemos en bodega". `bodega` **no es un estado** (estados: `available`, `assigned`, `maintenance`; administrativos: `registration_pending`, `registered`, `deregistration_proposed`, `deregistered`). Se resuelve como nombre de ubicacion (`invLocation`) o area (`invArea`); si existen ambas o ninguna, se pregunta. `Cisco` -> `brandId`. "Switches" -> `categoryId` (el UI lo llama "Tipo").

## 5. Contrato `runly.query/v1` (propuesto)

```
{ v: 1, module: 'runly.inventory', entity: 'item',
  op: 'count' | 'list' | 'group',
  filters: { ...subconjunto de inventoryFiltersSchema },
  groupBy?: 'brand' | 'category' | 'location' | 'area' | 'status' | 'adminStatus' | 'createdMonth',
  sort?: { by: 'count' | 'label', dir }, page?, limit? (<= 50),
  present?: 'number' | 'table' | 'bar' | 'pie' | 'line' }
```

- Cada modulo declara en el servidor un **descriptor consultable** (entidades, filtros permitidos con su Zod, `groupBy` permitidos, permiso, terminos). Es codigo del servidor, no del cliente: el cliente solo envia valores.
- Sin SQL, JS ni HTTP en el plan. `groupBy` y filtros son enumeraciones; valores tipados (uuid, enum, fecha ISO).
- Limites: `limit` 50 por pagina, grupos 50 (+ "Otros"), un solo `groupBy` en v1, rango de fechas maximo 5 anos, timeout de 10 s.
- Respuesta: `{ plan, interpretation: [chips], ambiguities?, result: { kind, total, rows|groups|series }, source: { module, link } }`. El cliente solo dibuja componentes propios con esos datos.

## 6. Capacidades reutilizadas y lo que falta

| Necesidad | Reutilizar | Falta |
| --- | --- | --- |
| Permisos, empresa, modulo activo | `createScopedErpContextResolver`, `createMiraiCapabilityRegistry` | instanciar el registro fuera de Chat (misma funcion) |
| Area / registro | `createInventoryAccess().scopeFor`, `scopeWhere` | - |
| Filtros | `inventoryFiltersSchema`, `buildInventoryWhere` | - |
| Conteo | `prisma.invItem.count` en `inventory_summary` | - |
| Agrupar | patron `top()` de `inventory-dashboard-service.js` | `inventory_group(groupBy)` en `services/capabilities/inventory-queries.js` |
| Serie temporal | `trends()` del mismo servicio | - |
| Listado | `inventoryService.listItems` (como MCP) | - |
| Exportar listado CSV/XLSX | `POST /inventory/export/items` (streaming, 200k, anti-formulas) | nada: se le pasan los mismos filtros |
| Exportar agrupado | ExcelJS ya instalado | 1 funcion pequena |
| Informe PDF | `pdfkit` + `drawPdfHeader/Footer` (`ledger/export-service.js`) | `home-report-pdf.js`: titulo, fecha, empresa, origen, filtros, KPI, tabla y barras dibujadas con rectangulos |
| Graficas | `recharts` (ya en el bundle de modulos) | `HomeResultChart` cargado con `lazy()` |
| Tabla | `DataTable`/`RunlyTable`, `StatCard`/`StatStrip` | - |
| Leer XLSX/CSV | `inventory-import-file.js` (ExcelJS + csv-parse, `cell.text` conserva ceros) | variante sin limite de importacion y sin imagenes |
| Leer PDF/DOCX/TXT | `services/ai/attachment-reader.js` (workers aislados, 15 s, 256 MB) | rama sin vision: hoy las imagenes van a Groq |
| Adjuntar, pegar, soltar | `MiraiSidebarThread.jsx` (onPaste, onDrop, limites 5/10/20 MB), `ChatAttachMenu` | extraer el manejo a un hook compartido; el de Chat sube a una conversacion |
| Duplicados en Inventario | `inventory-identifiers.js` (insensible a mayusculas, solo activos) | comparacion por lotes con ambito por areas |
| OCR de imagenes | Content Intelligence (worker aparte, solo sobre archivos de Archivos) | sin camino efimero; ver §9 |

## 7. Adjuntos: ciclo de vida propuesto (v1 sin almacenamiento)

1. Seleccion (boton, soltar sobre el compositor, pegar) -> validacion en cliente (extension, tamano, cantidad).
2. `POST /home/attachments/inspect` (multipart, 10 MB, 1 archivo): el servidor comprueba firma real (`%PDF-`, ZIP de OOXML), abre XLSX/CSV/PDF/DOCX en memoria, devuelve columnas, filas de muestra, conteo y para tabulares los valores de la columna elegida. **No guarda nada**: no hay referencia temporal, expiracion ni huerfanos.
3. Las operaciones posteriores (comparar series, exportar) envian los valores, no el archivo.
4. Guardar en Archivos es una accion explicita con el flujo de subida existente.
5. Las imagenes pegadas se muestran en vista previa y ofrecen "Guardar en Archivos" o "Preguntar a MirAI". Nunca se envian a un proveedor sin esa accion.

Riesgos cubiertos por lo existente: ExcelJS no evalua formulas (usa el valor en cache o el texto), las macros no se ejecutan (XLSM rechazado por extension y firma), los workers tienen limite de memoria y tiempo. Falta: limite de descompresion para XLSX (bomba ZIP) antes de ExcelJS, que se puede comprobar con `yauzl` (instalado) sumando tamanos descomprimidos.

## 8. Plan de la primera vertical (Inventario)

| # | Bloque | Archivos | Verificacion |
| --- | --- | --- | --- |
| 1 | Descriptor + plan v1 + `inventory_group` | `services/capabilities/inventory-queries.js`, `services/home-query/*` | node:test: validacion, rechazo de campos y groupBy no declarados, ambito por areas |
| 2 | `POST /home/query` (resolver terminos + ejecutar) | `routes/home-query-routes.js` | node:test con prisma simulado; empresa cruzada; sin permiso = 403; cero llamadas a `ai-client` |
| 3 | Gramatica + sugerencias | `lib/universal/query/grammar.js`, enganche en `buildUniversal` | node:test con las 16 frases del §19 del pedido, plurales, acentos, errores |
| 4 | Superficie de resultados | `app/home/HomeQueryResults.jsx` (lazy), estado en `HomeInicioView` | navegador: contar, filtrar, agrupar, grafica <-> tabla, abrir registro |
| 5 | Contexto estructurado | estado del plan en el Home, reiniciado por `activeCompanyId` y sesion | "solo Cisco", "agrupar por ubicacion", "mostrar grafica", chips removibles |
| 6 | Exportar + informe PDF | reuso de `/inventory/export/items`; `home-report-pdf.js` | archivo abierto en Excel; PDF con filtros y totales |
| 7 | Adjuntos en el compositor | hook compartido extraido de `MiraiSidebarThread`; `POST /home/attachments/inspect` | adjuntar XLSX/PDF, soltar, pegar, quitar, cancelar |
| 8 | Comparar series | `POST /home/query/inventory/serials` (lotes de 500, `mode: 'insensitive'`, ambito) | duplicados internos, vacios, encontrados, no encontrados, aproximados; exportar |

Presentacion por reglas: un numero -> indicador; `group` con <=8 categorias -> barras (circular solo si se pide y <=6); `createdMonth` -> lineas; resto -> tabla. Cambiar de grafica a tabla no repite la consulta.

Fuera de la v1: Flota, Compras, Tareas y Calendario (Q4, sobre las herramientas ya listadas), contrato RME3 `homeQuery` (Q4, requiere publicar paquetes), OCR efimero, informes guardados.

## 9. Limitaciones y decisiones abiertas

1. **Series fuera del ambito de areas.** `findActiveDuplicates` reporta coincidencias fuera del ambito como `{ restricted: true }`, lo que revela que existen. Para la comparacion propongo tratar solo el ambito del usuario y rotular "no encontrado en tus areas" para usuarios limitados. Necesita tu decision.
2. **OCR de imagenes pegadas sin IA** requiere guardar el archivo en Archivos y que Content Intelligence este activo con worker. Sin eso, la imagen solo se previsualiza.
3. **Ceros iniciales:** si la celda de Excel es numerica, el cero ya no esta en el archivo; `cell.text` conserva el formato mostrado. Se avisara cuando la columna sea numerica.
4. **Lenguaje:** la gramatica cubre patrones declarados; frases fuera de ellos caen en busqueda normal con "Preguntar a MirAI" visible. No se ejecuta una consulta distinta para aparentar comprension.
5. **Rendimiento:** la BD de desarrollo es remota (~84 ms por consulta); se mediran el numero de consultas por plan (objetivo: conteo 2, agrupado 2-3) y no los tiempos absolutos.
6. `mirai-service.js` (1006 lineas) no se toca; el Home no pasa por el.
7. Documentacion de desarrolladores y paquetes solo cambian en Q4 (RME3).

## 10. Cambios estrictamente necesarios

Servidor: 1 funcion nueva de capacidad, 1 modulo `home-query` (descriptor, validacion, resolucion de terminos), 2 rutas, 1 generador PDF, 1 lector de adjuntos sin vision. Cliente: 1 gramatica pura, 1 superficie de resultados lazy, 1 componente de grafica lazy, 1 hook de adjuntos extraido. Sin migraciones, sin variables de entorno, sin dependencias nuevas, sin cambios en `homeSearch`.
