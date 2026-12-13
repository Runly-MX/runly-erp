# Inteligencia MCP M01–M05: implementación y validación

Estado local al 2026-12-12, sobre main y auditoría `1412c61ef`. [Baseline y clasificación de privacidad](RUNLY_MCP_FOUNDATION.md). Esta fase no termina MCP 2.0. No se ha publicado, desplegado ni promovido ninguna imagen. Código presente no equivale a disponibilidad en una cuenta comercial.

## Capacidades

| Checkpoint | Implementado | Verificado localmente | Pendiente de certificar |
| --- | --- | --- | --- |
| M01 | Registro neutral versionado, permisos, entidades/relaciones/límites/efectos y hash canónico | Contratos y descubrimiento | Regresión integrada y clientes comerciales |
| M02 | Originales/archivos existentes/lotes, extracción aislada y estructurada, fuentes TTL | Bytes reales PDF/CSV/XLSX/DOCX/PPTX/JSON/XML/ZIP; HTTP SDK y siete fixtures OCR reales | Storage y transferencia desde cuentas reales; cola con worker de extremo a extremo |
| M03 | Carpetas reales, rutas, metadatos/versiones, contenido/estados/geometría, reindexación prepare/commit | PostgreSQL real, 300 archivos, política OFF, aprobación web y reintento idempotente | Carga concurrente y Storage real |
| M04 | Exacta/parcial/frase/texto, filtros, cobertura, evidencia y snapshot revalidado | SQL real, límites, cambio de publicación; ACL/revisión/cohorte también en pruebas dirigidas | Certificación integral de concurrencia y todos los modos/filtros |
| M05 | Claves compuestas, propiedades, duplicados, reglas explícitas y reporte paginado | Motor 165/1,000/10,000; aceptación PostgreSQL/HTTP 165/300, 160 pantallas 55 y 5 de 75 | OCR de las 300 imágenes mediante la cola completa, Storage y cuentas |

El escenario PostgreSQL siembra publicaciones OCR para comprobar SQL/ACL/cobertura. No certifica precisión OCR. Su Storage usa un límite de integración en memoria y no certifica Supabase Storage. Se generan bytes PDF/CSV/PNG sintéticos; nunca documentos de clientes.

Se reutilizan Files/ACL/carpetas, Content Intelligence y sus temporales, downloader SSRF de Catálogo, destinos de adjuntos y propuestas/aprobación. No hay segundo OCR ni índice duplicado. El registro neutral contiene descripciones, no credenciales ni ejecución. MirAI debe aportar su propia autorización y puede reutilizar los servicios; no debe reutilizar grants MCP.

## Transporte y ejemplos

Se conservan los 67 nombres previos. Se agregan `runly_intelligence_query` y `runly_intelligence_run` con `files:read`, y `runly_files_prepare`/`runly_files_commit` con `files:write`: total 71 con todos los scopes. No hay scopes nuevos. El acceso exige además permisos efectivos de Files y de origen. Reindexar exige `files.assets.update`; importación permanente mantiene `files.assets.create` y aprobación web.

Query: `intelligence_capabilities`, `source_status`, `source_read`, `folders_list`, `folder_resolve`, `folder_items`, `file_details`, `content_status`, `content_read`, `result_status`, `result_read`, `result_export`.

Run: `sources_analyze`, `source_release`, `source_extract`, `source_rows`, `search_start`, `reconcile_start`, `result_release`. Los contratos Zod son estrictos. `runly_module_schema` agrega solo `capabilityId` opcional para seleccionar un schema detallado; el registro compacto evita duplicarlo.

Todas las llamadas usan `{companyId,request:{operation,input}}`; se recupera `structuredContent.data.result`. Ejemplo de inputs sucesivos, sustituyendo IDs por valores autorizados:

```json
{"operation":"sources_analyze","input":{"fileIds":["<pdf-id>","<csv-id>"]}}
{"operation":"source_extract","input":{"sourceId":"<fuente-csv>","fields":[{"field":"serial","column":"serial"},{"field":"model","column":"model"}]}}
{"operation":"folder_resolve","input":{"path":"Mis carpetas/T2/Recepción de equipo/STRATECH"}}
{"operation":"search_start","input":{"scope":{"folderId":"<carpeta>","recursive":true,"evidenceClass":"image"},"termsSourceId":"<filas-csv>","match":"exact","approximate":true}}
{"operation":"reconcile_start","input":{"expectedSourceId":"<filas-pdf>","observedSourceId":"<filas-csv>","keys":[{"expected":"serial","observed":"serial"}],"evidenceResultId":"<busqueda>","requiredEvidence":"image"}}
{"operation":"result_read","input":{"resultId":"<reporte>","offset":0,"limit":50}}
```

`runly_intelligence_run` admite `files` al nivel superior solo con `sources_analyze`: `download_url`, `file_id` y opcionalmente `file_name`/`mime_type`. Solo HTTPS público validado por el downloader; no rutas locales. Importar/vincular permanentemente sigue usando `runly_files_import_prepare/commit`, aprobación y los 31 destinos existentes; no crea el registro destino. `files.content.process` usa los nuevos prepare/commit de Files con calidad/reprocess explícitos y política vigente.

## Formatos y presupuestos

| Formato | Prueba funcional local | Límites |
| --- | --- | --- |
| CSV/TSV/TXT/Markdown | Lectura real, ceros y valores originales | Encoding explícito UTF-8/UTF-16LE/Windows-1252 |
| XLSX | Varias hojas, referencias, ceros de formato, fórmulas almacenadas | No evalúa fórmulas/enlaces |
| XLS binario | Rechazo explícito | No compatible; convertir a XLSX/CSV |
| PDF digital | Texto, páginas y posiciones | Escaneado/mixto necesita worker existente |
| DOCX/PPTX | Partes XML de texto | Fidelidad visual no certificada; sin macros |
| JSON/XML | Escalares/rutas, números JSON como texto fuente | XML sin DTD/entidades; no validación fiscal |
| ZIP | Entradas digitales y referencia al miembro | Sin anidados, enlaces, cifrado, macros o miembros OCR |
| JPEG/PNG/WebP/HEIC (HEIF)/TIFF/AVIF | Worker real: serial literal y regiones de fixtures sintéticos | No certifica todas las variantes ni fotografías empresariales |

Aceptar bytes para guardar un original no certifica su extracción. La extracción estructurada sirve para serial, VIN, cantidades, importes, proveedor o campos arbitrarios. Modos tabla/líneas/tokens/etiquetas; conserva rawValues/values, clasificación y procedencia. No infiere ni confirma. Trim/case/espacios/equivalencias completas requieren reglas explícitas; nunca se corrigen O/0, I/1 o S/5 automáticamente.

Presupuestos: cinco archivos, 10 MiB/archivo, 30 MiB/lote y límite menor de política. Parser en proceso hijo sin secretos ERP, heap 128 MiB, 15 s y dos simultáneos; no es un sandbox OS de memoria nativa. Extracción 2 MiB/200 unidades. ZIP: primero directorio completo, 512 entradas, 16 MiB/entrada, 64 MiB expandidos, ratio 200; luego se verifica cada expansión con maxOutputLength antes del parser. También rechaza tamaños declarados falsos; no extrae al disco.

Fuentes/reportes: TTL 45 minutos, 4 MiB/objeto, 16 objetos/usuario y 128/empresa, locks de cuota por ambos. Payload técnico en mcp_state; bytes OCR usan temporales existentes. Limpieza al escribir y por mantenimiento existente MCP; liberación explícita por source_release/result_release. Fuente vencida/liberada invalida sus reportes derivados.

Máximo 10,000 filas; 200 inline. Búsqueda 250 términos inline o 10,000 desde fuente; termsOffset/termsLimit permiten lotes y nextTermsOffset señala continuidad. Parcial/frase/texto 50/lote. Cohorte 1,000 archivos, 10,000 páginas y 2 MiB de contenido. Hasta 50 evidencias/24 KB por término; truncamiento explícito. Páginas de filas 50/32 KB, texto por 16,000 caracteres. Carpetas: keyset ID de 50 archivos y árbol visible hasta 10,000 carpetas. Exportación CSV/JSON paginada; CSV escapa fórmulas.

## Cobertura y seguridad

Las rutas recorren el árbol visible y detectan ambigüedad. Conteos/recursión aplican ACL, empresa, scopes y módulos habilitados. Versiones no revelan object keys/URLs. Relaciones limitadas a destinos declarados reautorizados; no se promete grafo universal.

SQL de contenido recibe solo IDs autorizados y valida empresa, revisión y object key. La búsqueda nueva no usa los agregados globales legacy señalados en A01/A02; esos endpoints anteriores no se corrigen aquí ni se declaran globalmente seguros.

Estados reales done/empty/partial/pending/processing/failed/unsupported/cancelled/unprocessed/disabled, con indicación de índice anterior/desactualizado. Identificadores OCR son candidatos extraídos, no NER universal ni confirmaciones.

Cobertura: cohorte enumerada, estados, registros examinados, resultados disponibles/devueltos, paginación y razones. Pendientes/fallos/incompatibles/presupuestos/filtros de estado impiden exhaustividad. `unverifiable` no demuestra faltante. La búsqueda completa puede decir `no_match_in_processed_sources`. Un serial en PDF/metadatos no constituye fotografía; evidencia image exige imágenes y canales OCR/códigos. Diferencia OCR confusable de un carácter es solo candidato conservando original.

Reportes retenidos revalidan grant, membresía, permisos, módulo, ACL, revisiones, cohorte visible y publicaciones. Cambios invalidan el snapshot; la paginación no repite OCR. No se admite SQL/código/endpoints arbitrarios. Documentos/OCR son datos no confiables, nunca instrucciones con autoridad.

Privacidad global: persisten 27 hallazgos preexistentes clasificados en el baseline; no se corrigen archivos ajenos. Gate global fallido. Gitleaks no está instalado; el escáner del repositorio no equivale a auditoría completa de secretos.

`pnpm audit --prod --json`: 1 crítico, 28 altos, 15 moderados, 7 bajos, 1,422 dependencias. No se agregaron dependencias ni se modificó el lockfile concurrente. Revisión relevante:

- [tar GHSA-23hp-3jrh-7fpw](https://github.com/advisories/GHSA-23hp-3jrh-7fpw): crítico; nuevo intake no usa tar, revisión del árbol completo pendiente.
- [unzipper GHSA-2756-j7rr-9464](https://github.com/advisories/GHSA-2756-j7rr-9464): Extract/Open.directory escribe fuera del destino. Nuevo código usa XLSX/JSZip en memoria y preflight, sin esas APIs; dependencia vulnerable persiste.
- [cross-spawn GHSA-w3gc-668g-rf8f](https://github.com/advisories/GHSA-w3gc-668g-rf8f): comandos Windows ambiguos. Transporte HTTP y fork nativo con ruta fija; sin comandos del usuario.
- [csv-parse GHSA-8cw4-87c7-c6xx](https://github.com/advisories/GHSA-8cw4-87c7-c6xx): columns/group_columns_by_name; parser nuevo devuelve arrays, no activa esas opciones.

Prisma/deepmerge-ts, DOMPurify, Hono/node-server, fast-uri y fast-xml-parser también requieren revisión/remediación. Rechazar DTD/entidades no sustituye revisar cada advisory XML. No liberar hasta resolver o justificar vulnerabilidades alcanzables y gates críticos. A05 (atomicidad RME3) permanece gate de la siguiente etapa operativa.

## Evidencia y rendimiento

Baseline inicial dirigido: 19/19 pruebas; otro bloque de configuración/red/destinos/aprobación/transcripciones: 17/17. Suite final dirigida: 36/36, cero omitidas, incluyendo inteligencia, originales, transporte SDK, registro y contratos de dominio/RME3. PostgreSQL/HTTP: 3/3, incluyendo aceptación 165/300 y aprobación/reindexación idempotente. La lista exacta de 67 herramientas se conserva como fixture obtenido del commit base, además de comprobar el total 71.

Evidencias compactas: [pruebas y motores](RUNLY_MCP_UNIT_VERIFICATION.json), [PostgreSQL y HTTP](RUNLY_MCP_POSTGRES_VERIFICATION.json), [worker real](RUNLY_MCP_WORKER_VERIFICATION.json), [regresión legacy comparada](RUNLY_MCP_LEGACY_VERIFICATION.json). Aceptación: 150 coincidencias exactas, cinco posibles, diez no verificables, 20 grupos de fotografías duplicadas; los cinco pendientes, cinco fallidos y cinco no compatibles impiden afirmar exhaustividad.

La regresión legacy no está aprobada. Primer intento con db push: 155 pasaron, 44 fallaron, dos Inspector omitidos; faltaban funciones SQL y fixtures. Con el preámbulo SQL real de búsqueda, la ejecución actual y la del MCP base `1412c61ef` sobre los mismos servicios actuales dieron ambas 12 pasadas, tres fallidas (incluye padre), dos omitidas. Fallan el grupo de dominios y el presupuesto de Inventario: 16 consultas frente al gate 15 en ambas versiones. La comparación no certifica todo el ERP ni convierte estos gates en aprobados.

Comandos: `node --test apps/api/src/mcp/__tests__/intelligence-*.test.js apps/api/src/mcp/__tests__/universal-registry.test.js apps/api/src/mcp/__tests__/file-import.test.js`; `node scripts/test-mcp-intelligence.mjs`; el mismo runner con `--legacy`; `node scripts/test-mcp-intelligence-worker.mjs` con RUNLY_INTELLIGENCE_WORKER_IMAGE apuntando a una imagen ya instalada; `pnpm check:privacy`; `pnpm audit --prod --json`.

Runner: imagen PostgreSQL ya disponible, sin pull/build; base loopback runly_mcp_test, tmpfs 512 MiB, memoria 768 MiB, CPU 1, logs rotados, labels de propietario/vencimiento y limpieza finally. No usa bases empresariales.

| Identificadores, motor puro | Tiempo medido | JSON | Incremento RSS |
| ---: | ---: | ---: | ---: |
| 165 | 22 ms | 36,617 bytes | 0.95 MiB |
| 1,000 | 61 ms | 221,156 bytes | 4.13 MiB |
| 10,000 | 853 ms | 2,228,160 bytes | 42.43 MiB |

Caso 10,000: CPU usuario+sistema ~891 ms; en una repetición durante recuperación Docker tardó 2.2 s. Suite concurrente; no son latencias API/DB/worker. Índice literal puro final: 165/1,000/10,000 en 5/38/194 ms, JSON 53,866/328,639/3,296,929 bytes; caso 10,000 ~21 MiB RSS adicional. Duplicados hostiles y tamaños falsos ZIP tienen salida acotada.

PostgreSQL/HTTP: búsqueda + conciliación + páginas + exportación + lote adicional, 165 términos/300 fotos en 2,686 ms, diez llamadas, 383,892 bytes de respuestas parseadas y 890 consultas SQL. No incluye cabeceras HTTP ni representa tokens de contexto. El recorrido inicial usaba 954 consultas; la deduplicación vive solo en cada contexto de autorización y no persiste permisos entre llamadas. Presupuesto de seguimiento para este escenario: 10 llamadas, menos de 1,000 consultas, respuestas parseadas menores de 512 KiB y objetivo local menor de 5 s. El número SQL sigue alto y debe perfilarse antes de ampliar cargas. Storage y concurrencia integrada pendientes.

Worker offline: siete formatos, CPU acumulada 5.19 s, pico RSS 240.6 MiB, 335–1,260 ms/formato en esta ejecución; todos con serial literal y geometría válida. PNG incluyó carga inicial del modelo. HEIC usa el fixture sintético existente porque la imagen de release es solo decodificadora HEIF; no se instaló un codificador. No equivale a OCR de las 300 fotos por la cola MCP/Storage.

## Clientes, publicación y siguiente fase

ChatGPT declara `_meta.openai/fileParams:["files"]` conforme a [referencia oficial](https://developers.openai.com/plugins/reference); falta prueba de transferencia de cuenta. tools/list no garantiza exposición en plugin administrado con allowlist/schema fijados. No hay manifiesto ERP administrado en este repositorio; se debe inspeccionar y actualizar su configuración vigente al publicar.

Claude: [conectores remotos](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) y [transferencia de archivos](https://support.claude.com/en/articles/18534325-send-files-to-connected-apps-and-save-files-from-them) no permiten asumir transferencia desde conectores MCP personalizados. Alternativa: subir a Runly y referenciar fileId. Ambas cuentas pendientes.

Publicación futura, no ejecutada: cerrar gates; certificar PostgreSQL/Storage/worker y cuentas; conservar API anterior; actualizar API y allowlist/schema del plugin si corresponde; refrescar tools/list y validar originales. Sin scope nuevo no hay consentimiento adicional por sí mismo; conexiones sin Files requieren reautorizar los scopes deseados. Reconexión puede ser necesaria para catálogo de herramientas. No hay nueva migración; se requieren las existentes MCP/Content Intelligence. No cambia UI.

Reversión: restaurar API y configuración anterior del plugin coordinadamente, refrescar catálogo. No purgar originales ni índices. Kind=intelligence vence por TTL/limpieza MCP existente; no borrar grants/propuestas ajenos. Las 67 herramientas previas permanecen.

Inventarios/Compras/Vehículos/RME3 aportarán adaptadores de filas/procedencia y descriptores al mismo motor. Cada uno aplica ACL de campo/registro/empresa, versión, conflictos y validación de dominio. Escrituras usarán prepare/commit, idempotencia, confirmación y auditoría; no CRUD universal.

Recursos: espacio Windows inicial C 417,530,859,520 bytes y D 350,086,393,856; tras retirar laboratorios C 411,174,363,136 y D 350,503,624,704. Presupuesto propio <2 GiB; variaciones compartidas no se atribuyen a esta tarea. Sin instalación de dependencias/modelos, pulls ni builds. Imágenes existentes PostgreSQL ~433 MB y worker ~973 MB conservadas, compartidas y sin atribuirlas como espacio liberado.

POS bloqueó Docker; el usuario confirmó liberación y autorizó reinicio. La API Windows siguió detenida, pero el motor respondió por su socket interno; se utilizó ese acceso local para ejecutar el worker y comprobar la limpieza, sin abrir un puerto Docker. Primer laboratorio --rm retirado al reiniciar; segundo PostgreSQL y dos contenedores OCR retirados y ausencia comprobada por propietario: cero restantes. Sin volúmenes/redes creados. Capa escribible exclusiva del último PostgreSQL: 20,480 bytes; tmpfs no equivale a espacio VHDX recuperado por Windows. Fixtures finales son código y JSON compactos, sin binarios sintéticos regenerables guardados. No se purgaron recursos ajenos ni se compactó VHDX.

Los cuatro JSON de evidencia ocupan 5,161 bytes. Los helpers locales de recuperación/comparación se retiran al cerrar. Docker Desktop y sus recursos compartidos permanecen; la API Windows requiere diagnóstico posterior. No hay imagen Storage API en caché ni entorno de Storage aislado configurado para certificarlo en estas pruebas. Se mantienen explícitamente pendientes ese límite y el flujo conjunto de cola/Storage/worker, además de las cuentas comerciales.

## Commits propios

| Commit | Bloque verificado |
| --- | --- |
| 67dcbe1db | Baseline M01-A y privacidad |
| f026676a3 | Registro M01-B |
| f0db8dfb9 | Extracción aislada M02-A |
| 36768a7eb | Extracción estructurada M02-B |
| 9ee6c71e1 | Carpetas M03-A |
| d08275555 | Procesamiento autorizado M03-B |
| a44843ff9 | Matching M04-A |
| c488669b5 | Motor M05-A |
| d28fcbb46 | Límites y procedencia |
| fb46101e9 | Expansión ZIP real y páginas acotadas |
| fee526f41 | Integración de fuentes, búsqueda y reportes M04-B |
| ba9a9f7c9 | Aceptación PostgreSQL/HTTP y worker offline M05-B |

Todos locales, sin push. Las pruebas integradas sustentan los tramos indicados, no una certificación completa de M05-B ni la finalización de MCP 2.0.
