# Runly Home 2.1 - Q1, Q2 y Q3: vertical de Inventario

Fecha: 2026-12-03. Estado: Q1, Q2 y Q3 implementadas y verificadas en local (commits locales, sin push, sin despliegue, sin migraciones). Base: `docs/audits/RUNLY_HOME_21_Q0_AUDIT.md` (`4def96536`). Q4/Q5, otros modulos, extensibilidad RME3 y MirAI 2.0 quedan fuera.

| Bloque | Commit | Contenido |
| --- | --- | --- |
| Q1 | `58218a882` | contrato de plan, gramatica analitica, `inventory_group`, `POST /home/query` y exportaciones |
| Q2 | `763541752` | superficie de resultados en el Home, continuacion, graficas, exportacion e informe PDF |
| Q3 | `4cecbfe86` | adjuntos en el compositor, lectura deterministica y comparacion de numeros de serie |

## 1. Arquitectura

```
Compositor del Home (texto)                 Adjuntos (boton, pegar, soltar)
  -> grammar.js (local, sin red)              -> admitFiles (limites en el cliente)
  -> plan runly.query/v1                      -> "Procesar" explicito
  -> POST /home/query                         -> POST /home/attachments/inspect
       requireActiveCompany                        firma real + worker con memoria limitada
       registro de capacidades (modulo,       -> POST /home/inventory/serials/compare
         instalado, habilitado, permiso)           mismo registro + alcance por areas
       alcance por areas (scopeFor)           -> POST /home/inventory/serials/export
       Zod estricto + resolucion de catalogos
       inventory_group / listItems / duplicados
  -> HomeQueryWorkspace (lazy)                -> HomeAttachmentWorkspace (lazy)
```

Ningun paso llama a un modelo. El Home tiene cuatro estados: Inicio, busqueda (resultados del compositor), consulta o archivos (`work`) y conversacion de MirAI. MirAI solo se abre si la persona lo pide.

### Herramientas reutilizadas

- Registro de capacidades de MirAI (`createMiraiCapabilityRegistry`, `createScopedErpContextResolver`) con una lista cerrada: solo `inventory_group`. Las herramientas de internet y las generativas quedan fuera.
- Alcance de Inventario: `createInventoryAccess().scopeFor`, `scopeSql`, `canViewArea`. Falla cerrado.
- Filtros de Inventario: `buildInventoryWhere` y los estados administrativos listados por defecto.
- Exportacion de registros: `createInventoryExportService.exportItems`, con las columnas por defecto y el mismo alcance.
- PDF: `pdfkit`, `drawPdfHeader`/`drawPdfFooter` y `resolveCompanyBranding`.
- CSV: `csvCell`, con proteccion contra formulas.
- XLSX: ExcelJS, con columnas de texto (`numFmt '@'`).
- Lectores PDF y DOCX: `readDocument` de `services/ai/attachment-reader.js`. Ahora se exporta y se usa sin la rama de vision.
- Coincidencia de texto: `normalizeText`, `stem` y la distancia de una letra del motor universal.
- Graficas: recharts, con la paleta y el tooltip del tablero de Inventario.
- Descargas: `saveBlob`.

## 2. Contratos

### Plan `runly.query/v1` (Zod estricto, `apps/api/src/services/home-query/plan.js`)

`{ v: 1, module: 'runly.inventory', entity: 'item', op, field?, filters, period?, groupBy?, order?, page?, limit?, present?, terms? }`

- `op`: `count | list | group | duplicates`. `group` exige `groupBy`.
- `filters`: `categoryId`, `brandId`, `locationId`, `modelId`, `areaId` (uuid o `__none__`), `status`, `adminStatus`, `missingSerial`, `createdFrom`, `createdTo`, `serialNumber`, `assetTag`. Se rechaza cualquier otra clave.
- `groupBy`: `brand | category | model | location | area | status | adminStatus | createdMonth`.
- `period`: `today | week | month | year`. Se calcula en el servidor con la zona horaria configurada.
- `terms`: hasta 6 palabras de 60 caracteres. El servidor las resuelve contra los catalogos que la persona puede ver.
- Limites: `page` 1-1000, `limit` 1-50, 50 grupos por pagina con indicador honesto de "mas grupos", 50 filas por pagina en las listas.
- No hay SQL, expresiones, URLs ni campos libres. El servidor revalida el plan completo en cada peticion.

Respuesta: `{ status: 'ok', plan, chips, result, source, dimensions }` o `{ status: 'needs_input', plan, ambiguities, unmatched, source }`. `result` es una estructura tipada (`number`, `groups`, `series` o `list`). Nunca contiene HTML.

### Adjuntos

- `POST /home/attachments/inspect` (multipart `file`) devuelve uno de tres resultados:
  - `{ kind: 'sheet', sheets: [{ name, headers, headerRow, rows: [{ n, c }], rowCount, truncated }], moreSheets }`
  - `{ kind: 'document', format, text, truncated, identifiers, scanned }`
  - `{ kind: 'image' }`

  Para imagenes y PDF escaneados se agrega `contentIntelligence: boolean`.
- `POST /home/inventory/serials/compare` recibe `{ values: [{ row, value }] }` y devuelve `{ total, counts, rows: [{ row, value, result, firstRow?, items? }] }`.
- `POST /home/inventory/serials/export` recibe `{ values, format: 'xlsx'|'csv', only? }` y recalcula la comparacion al momento.

Las tres requieren sesion y empresa activa. La comparacion y su exportacion tambien exigen Inventario habilitado, el permiso `inventory.item.read` y el alcance por areas.

## 3. Consultas soportadas (matriz real)

Verificadas con la API de prueba o en el navegador. "Continuacion" significa que el texto modifica la consulta que esta en pantalla.

| Frase de ejemplo | Plan resultante | Estado |
| --- | --- | --- |
| Cuantos equipos tenemos | `count` | implementado |
| Cuantos switches Cisco tenemos | `count` + terminos -> Tipo: Switch, Marca: Cisco | implementado |
| Muestrame los equipos en bodega | `list` + "bodega" -> pregunta Ubicacion o Area | implementado |
| Inventario por ubicacion / por marca / por tipo / por modelo / por area / por estado / por estado administrativo | `group` | implementado |
| Grafica de equipos por marca / distribucion por tipo / grafica circular | `group` + `present` | implementado |
| Grafica de inventario (sin dimension) | pide elegir la dimension | implementado |
| Activos registrados este mes / este ano / esta semana / hoy | `period` | implementado |
| Altas por mes | `group createdMonth` (serie de hasta 24 meses) | implementado |
| Equipos sin numero de serie | `missingSerial` | implementado |
| Cuantos en mantenimiento / disponibles / asignados | `status` | implementado |
| Informe de activos para baja | `list` + `adminStatus` + informe PDF | implementado |
| Exportar equipos cisco a Excel / CSV | exportacion de la tabla o de los registros | implementado |
| Series duplicadas / numeros de activo repetidos | `duplicates` (ignora los demas filtros) | implementado |
| Solo Cisco / Agrupalos por ubicacion / Ahora por tipo / Mostrar grafica / Tabla / Exportar a Excel / Quitar filtros | continuacion | implementado |
| Tolerancia a errores: cuantso, cisko, sin acentos, plurales | prefijo y distancia de una letra | implementado |
| Comparar periodos (este mes contra el anterior) | - | futuro |
| Otros modulos (Flotilla, Compras, Tareas, Calendario) | - | futuro (Q4/Q5) |
| Consultas desde la paleta Ctrl+K fuera del Home | - | futuro: en el Home, Ctrl+K enfoca el compositor, que si las ofrece |

## 4. Operaciones con adjuntos

| Formato | Lectura | Acciones |
| --- | --- | --- |
| XLSX | worker con 256 MB de memoria y 20 s maximo; hasta 10 hojas, 5000 filas, 50 columnas, 150 000 celdas y 200 caracteres por celda | elegir hoja y columna, vista previa, conteos, duplicados internos, vacios, comparacion y exportacion |
| CSV | mismo worker; delimitadores `, ; tab`; UTF-8 con respaldo Windows-1252 | igual que XLSX |
| PDF con texto, DOCX, TXT, MD | lectores existentes (PDF hasta 20 paginas); 12 000 caracteres | vista del texto, identificadores encontrados (hasta 500) y comparacion |
| PDF escaneado, imagenes | no se leen | vista previa y "Guardar en Archivos" (explicito). Content Intelligence reconoce el texto ahi. Se informa si su worker esta conectado. |

Validaciones:

- La firma real debe coincidir con la extension.
- Zip bomb: proporcion de compresion mayor a 100 en entradas de mas de 8 MB, mas de 150 MB descomprimidos o mas de 3000 entradas.
- Se rechazan los libros con `vbaProject.bin` (macros).
- Las formulas no se evaluan: solo se lee el valor guardado.

Limites del cliente: 5 archivos, 10 MB por archivo y 20 MB en total, con 2 lecturas simultaneas. El servidor permite 3 peticiones en curso por persona.

Cada lectura se puede cancelar. Al quitar un archivo, salir al Inicio, cambiar de empresa o cerrar sesion se cancelan las lecturas en curso y se liberan las vistas previas (`URL.revokeObjectURL`). Nada se guarda en el servidor.

Comparacion de numeros de serie:

- Usa la regla de Inventario: sin espacios al inicio ni al final y sin distinguir mayusculas.
- Solo considera activos vigentes (`enabled`).
- Cada fila cae en una sola categoria: encontrado, varios activos, no encontrado en tus areas, repetido en el archivo (indica la primera fila), vacio o no valido.
- Los indicadores siempre suman el total.
- Se conservan el valor original y los ceros a la izquierda en pantalla y en las exportaciones.
- Es de solo lectura: nunca modifica Inventario.

## 5. Seguridad y privacidad

Decision aplicada: «No encontrado en tus areas». La consulta SQL solo alcanza los activos permitidos (empresa, `enabled` y `scopeSql`). Por eso un numero de serie de otra area y uno inexistente producen exactamente la misma fila, el mismo conteo y el mismo mensaje. No hay ids ocultos, conteos restringidos ni ampliacion automatica del alcance.

| Prueba | Resultado |
| --- | --- |
| Alcance restringido contra la base real: area Bodega, serie `SN-HIDDEN-01` del area Direccion frente a una serie inexistente | comparacion: misma fila (`not_found`); conteo filtrado: 0 y 0; agrupacion por area: solo Bodega; duplicados: ninguno visible |
| Prueba unitaria: el SQL de comparacion lleva `area_id = ANY` y la fila oculta tiene las mismas claves que la inexistente | pasa |
| Area oculta en filtros por id | 400 "Uno de los filtros ya no esta disponible" (el mismo mensaje que un id inexistente) |
| Catalogos | `loadCatalogEntries` filtra las areas con `canViewArea` |
| Modulo no instalado o sin permiso | 403 sin datos |
| Plan con clave `sql` o con `groupBy` no permitido | 400 |
| Sin empresa o sin sesion | 401 |
| Mas de 10 000 valores | 400 |
| Archivo renombrado (exe como xlsx), libro con macros, zip bomb | 400 / 422 con un mensaje claro |
| Inyeccion de formulas en exportaciones | CSV con `csvCell`; XLSX con celdas de texto |
| Cambio de empresa | `work` se limpia; las claves de React Query incluyen la empresa |
| Llamadas generativas | 0 en el navegador (Q2 y Q3) y 0 lineas de Groq en el registro de la API de prueba (sin `GROQ_API_KEY`) |

## 6. Pruebas

- `node --test` de las pruebas del Home, la prueba de MirAI de Inventario y las del motor universal: 46 de 46 pasan.
  - `apps/api/src/services/home-query/__tests__/home-query.test.js`
  - `apps/api/src/services/home-query/__tests__/home-attachments.test.js`
  - `apps/api/src/routes/inventory/__tests__/inventory-mirai.test.js`
  - `apps/desktop/src/lib/__tests__/universalQuery.test.js`
- ESLint limpio en los archivos tocados.
- Navegador (Playwright contra una API y un Vite de prueba propios, empresa "Runly Pruebas E2E", sin proveedor de IA):
  - Q2: 16 de 16.
  - Modo oscuro, movil y regreso al Inicio: 5 de 5.
  - Q3: 17 de 17.

### Criterios de aceptacion

| # | Criterio | Estado |
| --- | --- | --- |
| 1 | Conteo | verificado |
| 2 | Respuesta dentro del Home | verificado |
| 3 | Filtro por marca | verificado (switches Cisco = 5) |
| 4 | Filtro por ubicacion | verificado (Bodega tras aclarar la ambiguedad = 5) |
| 5 | Agrupar por tipo | verificado ("Ahora por tipo") |
| 6 | Grafica | verificado |
| 7 | De grafica a tabla | verificado, sin nueva consulta |
| 8 | Continuacion | verificado |
| 9 | Filtro ambiguo | verificado: pregunta Ubicacion o Area |
| 10 | Informe PDF | verificado |
| 11 | XLSX | verificado |
| 12 | Adjuntar Excel | verificado |
| 13 | Arrastrar y soltar | verificado (con un evento de soltar sintetico) |
| 14 | Pegar imagen | verificado (con un evento de pegar sintetico) |
| 15 | Quitar adjunto | verificado |
| 16 | Vista previa de PDF | parcial: el texto se verifico con TXT; la ruta PDF usa el lector existente y no se probo en el navegador |
| 17 | Procesar Excel sin IA | verificado |
| 18 | Duplicados | verificado (repetidos en el archivo; consulta de series duplicadas por API) |
| 19 | Comparar series | verificado |
| 20 | Sin fugas de datos restringidos | verificado con un alcance restringido contra la base real (la persona de E2E es administradora) |
| 21 | Exportar la comparacion | verificado: ceros a la izquierda y texto original |
| 22 | Abrir un activo | verificado desde la lista y desde la comparacion |
| 23 | Funciona sin Groq ni otro proveedor | verificado |
| 24 | MirAI, Ctrl+K y Pulso se conservan | Ctrl+K verificado. MirAI no se probo con clave: en la pila de prueba esta deshabilitado y su boton se oculta como debe. El Pulso solo se reviso de forma superficial. |
| 25 | Claro y oscuro | verificado |
| 26 | Movil | verificado para consultas (390 px, sin desbordamiento); los adjuntos en movil no se probaron |
| 27 | Cambio de empresa | por codigo (se limpia `work` y la cache va por empresa); no se probo en el navegador |
| 28 | Cero llamadas generativas | verificado |

## 7. Rendimiento

Medido contra la base de desarrollo remota, con unos 80 ms por consulta de red. Las cifras no representan produccion.

| Medicion | Tiempo |
| --- | --- |
| Reconocimiento de la frase | local, en el cliente; sin red |
| Conteo, agrupacion y terminos | 1.5 a 2.1 s (casi todo es latencia de la base remota) |
| Rechazo de un plan invalido | unos 450 ms (antes de llegar a los datos) |
| Lectura de XLSX de 7 KB / 116 KB con 5000 filas | 0.97 s / 1.1 s |
| Comparacion de 5000 valores | 2.1 s (consultas en bloques de 1000) |

Peso en gzip: la superficie de resultados pesa 6.6 kB, la de adjuntos 6.3 kB y la grafica 1.5 kB (recharts se carga aparte, solo al graficar). El Inicio no carga recharts, exportadores, tablas ni lectores. La gramatica vive en el chunk del Home (66 kB sin comprimir en total).

Memoria del servidor: el worker de hojas tiene un limite de 256 MB y se termina al responder o a los 20 s.

## 8. Evidencia visual

Capturas de flujos completos en `.e2e/shots/home21/` (local, no se versiona):

- `01-suggestions`, `02-count`, `03-group-location-chart`, `04-table`, `05-ambiguity`, `06-brand-chart`, `07-drill-list`
- `10-inicio-light`, `11-chart-dark`, `12-mobile-groups`
- `20-attached`, `21-sheet-preview`, `22-compare-result`, `23-document-compare`, `24-image`

Guiones:

- `.e2e/home21-ui.mjs`, `.e2e/home21-ui-extra.mjs` y `.e2e/home21-q3-ui.mjs`
- `.e2e/home21-perf.mjs`
- `.e2e/home21-seed.mjs` y `.e2e/home21-files.mjs` (datos de prueba)

## 9. Limitaciones conocidas

- `duplicates` no se combina con otros filtros, salvo el estado administrativo. Devuelve 400 con un mensaje claro.
- Los ceros a la izquierda se conservan cuando la celda es texto. Un numero con formato `00000` en Excel llega sin ceros, porque ExcelJS no aplica el formato.
- Las imagenes y los PDF escaneados no tienen OCR efimero; el unico camino es guardarlos en Archivos.
- La paleta Ctrl+K fuera del Home no ofrece filas de consulta.
- El area de trabajo de una consulta o de unos archivos vive en memoria: no sobrevive a recargar la pagina.
- La deteccion de la columna de serie es heuristica: usa el encabezado o, si no lo encuentra, la forma de los valores. La persona siempre puede cambiarla.

## 10. Clasificacion

Apto para revision del propietario en local. La vertical de Inventario esta completa para Q1, Q2 y Q3, con pruebas unitarias, de navegador y de privacidad. No esta lista para desplegar hasta cerrar:

- Pruebas de navegador pendientes: PDF, cambio de empresa, adjuntos en movil y MirAI con clave.
- Una medicion con la base local de la instancia.

No se publico nada, no se aplicaron migraciones y no se hizo push.
