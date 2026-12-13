# M05-D — prueba desde la cuenta real

La certificación completa de MCP 2.0 utiliza ahora el [kit final de ocho escenarios M11–M14](RUNLY_MCP_FINAL_ACCEPTANCE.md). Los 16 pasos siguientes se conservan como protocolo histórico de M05-D; sus conteos antiguos de herramientas no describen el candidato actual de 74.

Estado inicial de las 16 pruebas: **NO EJECUTADAS en ChatGPT**. Los parsers locales y los resultados de M05-C no sustituyen estos pasos. Registrar por paso cliente, fecha, herramienta/operación ejecutada, identificadores de resultado, resultado observado y error, sin tokens ni URLs de descarga firmadas. La evidencia operativa con IDs reales permanece privada.

## Archivos descargables

Descargar conservando las extensiones: [PDF esperado](fixtures/m05d/expected.pdf), [XLSX esperado](fixtures/m05d/expected.xlsx), [CSV observado](fixtures/m05d/observed.csv), [TXT](fixtures/m05d/identifiers.txt), [PNG](fixtures/m05d/labels.png), [PNG duplicada](fixtures/m05d/labels-duplicate.png) y [HEIC](fixtures/m05d/labels.heic). [Manifiesto y hashes](fixtures/m05d/manifest.json). Total: 103,124 bytes de originales. Reproducción: `node scripts/generate-mcp-live-kit.mjs`.

PDF/XLSX: cuatro filas conocidas, ceros iniciales y `O0I1S5B8`. CSV: cinco filas, dos apariciones de `000002-DEMO`, modelo/tamaño discrepantes para `000003-DEMO` y extra `999999-EXTRA`. La PNG contiene `000001-DEMO` y el candidato `000003-DEM0`; el duplicado tiene los mismos bytes. El HEIC sintético existente contiene `ABC123XYZ`. Una coincidencia errónea producida por OCR debe registrarse como tal; estos originales son la verdad controlada, no una inspección física.

Adjuntar como máximo cinco archivos por llamada. Para completar el conjunto, usar dos llamadas. Las etiquetas HEIC y PNG son casos independientes; no se espera que tengan las mismas series.

## Preparación

Crear una conexión independiente **Runly MCP Piloto E2E** mediante el [procedimiento de conexión](RUNLY_MCP_M05D.md#conexión-independiente-en-chatgpt). Seleccionar solo E2E en el consentimiento. Crear en Runly una carpeta propia `M05D Sintéticos` y un registro de Inventarios identificable como sintético, sin editar registros previos. Usar los IDs devueltos por las herramientas, nunca inventarlos.

Prefijo de cada prompt: «Usa exclusivamente la conexión Runly MCP Piloto E2E para esta prueba. Ejecuta sus herramientas MCP y muestra herramienta/operación, resultado y referencias. Si una herramienta falta, registra BLOQUEADO. El análisis local de adjuntos de ChatGPT no cuenta como ejecución MCP. No cambies datos empresariales sin preparar la propuesta y esperar su aprobación web».

| Paso | Prompt para ejecutar después del prefijo | Criterio de aceptación |
| --- | --- | --- |
| 1 | Consulta identidad, empresas y capacidades de Files e Inventarios. Comprueba las cuatro herramientas nuevas y las dos de importación anteriores. | E2E autorizada; 71 herramientas del servidor, allowlist efectiva documentada; cuatro nuevas visibles |
| 2 | Analiza mediante `runly_intelligence_run`, operación `sources_analyze`, los adjuntos PDF, XLSX, CSV, TXT y PNG. Después analiza el HEIC. | Referencias reales en `files`, sources privados con SHA/estado; seis formatos por dos llamadas; no rutas locales |
| 3 | Con `source_extract` extrae serial/model/inches del XLSX y CSV mediante sus columnas. Consulta el texto PDF/TXT y las series de la PNG/HEIC. Conserva los valores originales. | `000001-DEMO` mantiene ceros; `O0I1S5B8` no corregido; pendiente OCR consultado antes de interpretar |
| 4 | Compara el PDF esperado con el CSV observado. Si el PDF no ofrece tabla inequívoca, usa su texto y una extracción declarada; informa la limitación. | Duplicado `000002-DEMO`, discrepancia `000003-DEMO`, extra `999999-EXTRA`; no inventar tabla PDF |
| 5 | Resuelve la carpeta propia M05D Sintéticos con `folder_resolve`. Muestra cuál seleccionaste; si hay ambigüedad, detente. | Carpeta autorizada, sin elegir silenciosamente entre homónimos |
| 6 | Enumera sus archivos con `folder_items` y consulta `file_details` para las fotografías: propiedades, revisión y SHA. | Solo cohorte propia; duplicados por SHA, no por nombre; paginación explícita |
| 7 | Usa `content_status` y `content_read` para el texto OCR de las fotografías guardadas. | Estado real de cola; unidades/referencias; no convertir pendiente en ausencia |
| 8 | Ejecuta `search_start` en esa carpeta, clase image, para `000001-DEMO`, `000003-DEMO`, `000003-DEM0` y `ABC123XYZ`, con aproximaciones habilitadas. | Literales OCR separados de candidatos; factura/CSV no cuentan como fotografía |
| 9 | Consulta cobertura y estados del resultado anterior mediante `result_status`. | Enumerados/procesados/pendientes/fallidos/no compatibles y motivos; ninguna exhaustividad fuera del alcance |
| 10 | Ejecuta `reconcile_start` sobre las fuentes estructuradas y añade el resultado fotográfico como evidencia de clase image. | Múltiples fuentes trazables; duplicados/discrepancias y evidencia incompleta conservados |
| 11 | Recupera `result_read` en vistas summary, differences y evidence. Abre la referencia autorizada de una fotografía. | Cobertura/política de evidencia en las tres vistas; visualVerification no realizada; enlace exige ACL |
| 12 | Ejecuta `result_export` JSON y CSV paginados. | Exportación MCP; conserva advertencias y siguientes páginas, no inventa un fichero descargable si el cliente solo recibe texto |
| 13 | Prepara la importación privada del original con `runly_files_import_prepare`. Muestra la propuesta y espera que la apruebe en Runly antes del commit. | Commit previo a aprobación rechazado; tras aprobación, SHA original y replay sin duplicados |
| 14 | Consulta `files_attachment_targets` y prepara vincular una fotografía al registro sintético existente. Espera aprobación y después ejecuta el commit. | Destino nativo autorizado y visible inline; no crea otro inventario ni cambia un registro previo |
| 15 | Usa `runly_files_prepare`, operación `files.content.process` con fileId propio y reprocess:true; muestra alcance/efecto y espera aprobación antes de `runly_files_commit`. | Política/permisos conservados; trabajo real de cola, consulta de resultado, replay idempotente |
| 16 | Libera fuentes y resultados temporales con `source_release`/`result_release`. Verifica que dejan de estar disponibles. | Limpieza técnica de la sesión; no elimina los originales permanentes ni objetos ajenos |

Para pasos 5–12, cargar previamente solo las fotografías del kit en la carpeta propia mediante Runly. Los pasos 13–14 verifican además transferencia y persistencia desde ChatGPT. La aprobación de ChatGPT no sustituye la aprobación de Runly.

Verificar las llamadas en la actividad MCP de Runly y la conversación. Si ChatGPT responde sin una llamada de herramienta, el paso **no pasa**. Si el cliente no transfiere HEIC, registrar esa restricción de cuenta; el análisis por `fileIds` es otra prueba, no una transferencia directa aprobada.

## Revocación y otros clientes

Desconectar únicamente Runly MCP Piloto E2E en ChatGPT y revocar su grant de prueba en Runly. Comprobar que ya no consulta fuentes/resultados y que Runly Aero conserva su conexión. Retirar solo los objetos sintéticos identificados tras guardar evidencia mínima. Claude requiere su propia conexión y resultados: si no transfiere adjuntos, cargar los originales en Runly y usar sus `fileIds` autorizados; no certificarlo con los resultados de ChatGPT o SDK.
