# Inteligencia documental

## Tres caminos existentes

**CONFIRMADA EN CÓDIGO**:

1. Home inspecciona bytes sin guardar archivo empresarial: `attachments.js → attachment-reader.js → attachment-pdf-worker.js` o sheet worker. Devuelve texto, tablas aproximadas, hojas e identificadores; la pestaña conserva File. No llama a IA.
2. Content Intelligence procesa archivos persistentes o reconocimientos temporales. `content-intelligence/service.js` coordina políticas, jobs, cola, resultados/versiones y ACL; `temp-jobs.js` separa propietario/empresa/workSession/TTL. `apps/content-worker/worker.py`, `neural.py` y `media.py` implementan extracción, OCR, HEIC y códigos. Perfil por defecto OFF; código instalado no acredita worker activo.
3. MCP intelligence analiza fuentes, produce tablas/rows, búsquedas y conciliación mediante `services/intelligence/*`; su store conserva handles privados con TTL. Tiene sus propios parsers de PDF/Office y límites. Comparte infraestructura de archivos y contenido, pero no equivale al lector de Home ni al OCR del worker.

Esta coexistencia es un punto de integración, no una justificación para eliminar lectores antes de comparar fidelidad, límites y políticas.

## Formatos y pérdidas

| Formato | Implementación constatada | Límites / pendientes |
|---|---|---|
| PDF digital | Home PDF worker usa layout; MCP pdfjs extrae texto/regiones; content worker extracción digital | Home 100 páginas/200k caracteres/30s; lector MirAI genérico 20/12k/15s. MCP hasta 200 unidades/2MiB texto. Tres resultados distintos |
| PDF escaneado | Home detecta texto vacío y ofrece reconocimiento temporal; worker OCR | readDocument por sí solo no hace OCR; job requiere política, servicio, cuota y tiempo |
| PDF mixto | Layout clasifica docKind; worker puede combinar digital/OCR por página | cobertura parcial debe acompañar respuesta; no se certificó imagen escaneada real en esta sesión |
| Fotografías | OCR local, códigos, coordenadas; visión generativa separada | look_at_image solo con ruta permitida; imágenes reducidas del navegador, no original íntegro |
| HEIC/HEIF | media pipeline específico con orientación/normalización; prepareVisionImage en lector IA | formatos aceptados varían por lector y extensión; no dar por certificado cada dispositivo |
| Excel | Home hojas separadas; MCP tables con reference=nombre de hoja, celdas/rawValue/formato | Home 10 hojas, 5k filas, 50 columnas, 150k celdas; texto genérico puede aplanar. MCP 10k filas/128 columnas por hoja; fórmulas solo valor cacheado |
| CSV | sheet worker y parser MCP | encoding y delimitador declarados; no ejecutar fórmulas, preservar ceros iniciales |
| Word DOCX | lector Office/Home; worker y MCP XML de document/header/footer | puede perder jerarquía y tablas; texto no equivale a representación visual |
| XML/CFDI | worker XML como texto; MCP XMLParser seguro y estructura aplanada | parsing no acredita validación fiscal ni conciliación automática de conceptos/impuestos |
| Códigos de barras | pageSchema.codes + worker + canal codes en matching | resultados con coordenadas; sensibilidad/precisión real pendientes |

No se introdujo ninguna dependencia para MI00. La suite genera PDF sintético en memoria usando `pdf-lib` ya instalado y pasa por `inspectAttachment` real. Fixture fuente versionado en el test; PDF binario regenerable no se conserva.

## Por qué ofrece Inventario y qué ve el modelo

**CONFIRMADA EN CÓDIGO**: `HomeAttachmentWorkspace.jsx:132` convierte `data.identifiers` en valores; `:162` monta `HomeSerialCompare`. En hojas también hay tabs comparar Inventario, comparar otro archivo y buscar Runly. El texto reconocido no clasifica primero el negocio del documento. `extractIdentifiers` acepta tokens de al menos cinco caracteres con dígito, deduplica en minúsculas y limita 500: es una lista de candidatos, sin modelo de partidas ni asociación serie-producto.

MirAI Home recibe referencia de documento temporal desde memoria y llama `read_home_document`: SQL vuelve a comprobar empresa, propietario, sesión y expiración, lee hasta 200 unidades. `selectFragments` puntúa páginas por palabras de consulta, elige bloques dentro de documentChars y los marca como contenido no confiable. No envía siempre todas las páginas ni la tabla estructurada completa, y el clamp del resultado puede recortarlo de nuevo. Los encabezados separados en otra página pueden desaparecer; el ranking lexical no garantiza contexto de una fila.

Máximo ocho documentos en memoria; cada lectura compite por las mismas rondas/tokens. Varios adjuntos no crean un workspace de comparación duradero automáticamente. Si el archivo supera 10MiB Home lo rechaza antes del parser. Documentos pueden seguir en historial como metadatos tras caducar, sin texto legible. Eliminar conversación expira sus reconocimientos; cambio de empresa/propietario/sesión deniega lectura.

No hay envío directo de PDF original en el contrato `mirai_chat` auditado. La fotografía reducida sí usa formato multimodal en `mirai_vision`. **HIPÓTESIS**: habilitar originales exigiría capacidad por proveedor/modelo, política documents/images apropiada, ACL viva, consentimiento/política administrativa, tamaño/páginas/costo y tratamiento de retención; no basta cambiar el model ID. No habilitado en MI00.

## Factura privada de referencia

**REPRODUCIDA EN LABORATORIO**: [métricas agregadas](evidence/private-reference-metrics.json), comando con ruta privada del operador en [09](09-ACCEPTANCE-TESTS.md). Se usó el original local sin alterarlo ni copiarlo a Git.

| Comprobación | Resultado |
|---|---|
| Capa reproducida | `inspectAttachment` real y worker PDF, mismo servicio usado por Home |
| Clasificación técnica | digital |
| Páginas leídas | 6/6 |
| Truncamiento | no |
| Texto | 9,028 caracteres en salida combinada |
| Tiempo de esta ejecución | 165 ms; observación puntual, no benchmark p95 |
| Candidatos | **229**, reproduce el conteo reportado |
| Tablas aproximadas detectadas | 3; 1 en página 1 y 2 en página 5 |
| Referencia empresarial | 175 artículos/165 series únicas, aportada por el usuario; no se publica contenido privado |
| Precisión / recall de series | PENDIENTE DE VERIFICACIÓN con anotación privada independiente |
| Producto-serie y partidas | PENDIENTE DE VERIFICACIÓN; no inferir calidad de tres tablas detectadas |
| Fidelidad carácter a carácter | PENDIENTE DE VERIFICACIÓN contra original visual |
| Flujo UI autenticado, OCR histórico y consulta posterior | PENDIENTE DE VERIFICACIÓN; no se reutilizó base ni sesión de otra tarea |

229−165=64 es diferencia de cardinalidades, **no prueba de 64 falsos positivos**: podría haber series omitidas y ruido adicional. La heurística acepta fechas/importes/folios en el fixture sintético y reproduce el riesgo; determinar falsos positivos reales exige etiquetas privadas por candidato. La comparación visual completa, clasificación factura y validación de folio/proveedor/OC/subtotal/IVA/total no se certifican con el conteo. Las referencias fiscales del usuario no se copiaron a documentación pública.

**REPRODUCIDA EN LABORATORIO** en fixture sintético: PDF seis páginas/165 series artificiales conserva 165/165 y produce candidatos de ruido. Eso prueba la fidelidad de ese fixture limpio, no de series reales ni OCR. Caso real queda parcialmente reproducido en el lector; no se declara una prueba integrada del ERP.

## Ampliación recomendada

**HIPÓTESIS**: workspace documental neutral con source handle, revisión/hash, unidades/tablas/celdas, reglas de extracción, original privado, estado/cobertura y permisos revalidados. La clasificación puede sugerir capacidades de Compras o Finanzas, sin abrir automáticamente un comparador ni conceder acceso. Usar parser determinista para totales y series estructuradas; modelo solo para interpretación que aporte valor. Mantener caracteres originales y normalización explícita por separado.
