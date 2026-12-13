# Búsqueda transversal y conciliación

## Infraestructura existente

**CONFIRMADA EN CÓDIGO**:

- `services/search/index.js` declara 21 proveedores: inventario, órdenes/facturas/casos, contactos, empleados/usuarios, cuentas/transacciones, proyectos/tareas, eventos, archivos, notas, canvas, conversaciones/mensajes Chat, cursos, vehículos, automatizaciones y ayuda. `custom-module-providers.js` añade campos declarados de módulos instalados, excluyendo secretos.
- `content-intelligence/service.js` consulta páginas publicadas de revisión actual y comprueba acceso al archivo/registro. OCR y texto digital se indexan por unidad; palabras/códigos guardan coordenadas y confianza. No todos los adjuntos de un registro tienen necesariamente OCR publicado.
- Migración `20270115000000_content_intelligence` declara `tsvector` normalizado, GIN, jobs y páginas. `20270207000000_content_page_trigram` declara trigramas; migraciones de Chat declaran `pg_trgm/unaccent`; core declara pgcrypto y otros módulos btree_gist. Las fechas de nombres de migración no acreditan despliegue. **PENDIENTE DE VERIFICACIÓN**: extensiones realmente instaladas en una base activa y planes SQL/índices en uso.
- `search-query.js` usa palabras/prefijos, frases y búsqueda parcial para códigos con dígitos; variantes OCR limitadas. No se encontró un sistema de embeddings operativo en las rutas auditadas. **PENDIENTE DE VERIFICACIÓN** fuera de estas rutas; no se infiere ausencia en todo el monorepo por esa inspección.

**REPRODUCIDA EN LABORATORIO**: `intelligence/matching.js` crea índice literal de tokens/códigos y separa exact, normalized_exact, approximate, partial, phrase y fulltext. Fulltext de ese motor es una comparación de tokens en memoria, distinta de `tsquery` PostgreSQL del buscador de contenido. La equivalencia OCR de un carácter no transforma la evidencia original ni se informa como coincidencia exacta.

## Lotes y cobertura reales

`mcp/intelligence-tools.js` ya declara `search_start`, `reconcile_start`, `source_extract`, `source_rows`, `source_read`, `result_read/export`, estado y release. `services/intelligence/file-search.js` captura cohorte autorizada, revisiones y jobs; revalida antes de entregar. Cobertura incluye archivos pendientes, fallidos, no procesados, disabled, unsupported y razones de no exhaustividad.

| Límite constatado | Valor y efecto |
|---|---|
| Términos directos | 250; para 10k usar termsSourceId y paginar |
| Fuentes de archivo analizadas | 5, hasta 10MiB cada una/30MiB lote, sujeto a política |
| Cohorte de búsqueda | 1,000 archivos; 1,001 detecta recorte |
| Contenido capturado | 2MiB y 10k unidades; no es todo el histórico |
| Índice en memoria | 50k tokens, 100k evidencias; límite visible |
| Match por valor | 100 hits internos, salida 50 y 24k bytes |
| No exactas | 50 términos/lote y presupuesto de comparación |
| Conciliación | 10k filas por lado; salida 3MiB, luego lotes |
| Store | payload 4MiB y TTL; no persistencia empresarial indefinida |

Estos límites están en el código, no certificados con carga real de Storage. `file-search.js` distingue found/possible_match/no_match_in_processed_sources/unverifiable. Si el índice está apagado, hay pendientes o cohorte recortada, “no encontrado” no demuestra inexistencia. No devolver recuentos de archivos ocultos para explicar una ausencia.

`home-query/attachments.compareSerials` permite 10k valores, consulta `ANY` por lotes y alcance de áreas, pero solo contra serial_number de Inventario. Usa trim y comparación sin mayúsculas, no OCR global. Ya existe comparación masiva sin una llamada IA por serie.

## Diseño recomendado por escala

**HIPÓTESIS**: reutilizar motor actual y medir antes de añadir infraestructura.

```mermaid
flowchart LR
  A[PDF o tabla: original y procedencia] --> B[source_extract: filas con valores crudos]
  B --> C[Handle de conjunto esperado]
  C --> D[search_start por lotes en ámbito autorizado]
  D --> E[Índice literal OCR digital códigos y registros]
  E --> F[Evidencias exactas y aproximadas separadas]
  C --> G[reconcileRows con claves y propiedades explícitas]
  F --> G
  G --> H[Resultado privado paginado y cobertura]
  H --> I[CSV JSON actual; XLSX PDF mediante exportador compartido futuro]
```

| Escala | Ejecución | IA | Gate |
|---|---|---|---|
| 100 IDs | Un conjunto y lote exacto; revalidar ACL/revisión | 0 llamadas para comparar | matches reproducibles y procedencia por fila |
| 1,000 IDs | Handle de fuente + lotes de extracción/búsqueda; no reenviar filas al modelo | 0 para matching; resumen opcional único | cobertura y cancelación; payload acotado |
| 10,000 IDs | Hash join existente en memoria por lotes de salida; jobs con cursor/checkpoint si excede tiempo o tamaño | 0 por identificador | no superar 3MiB/4MiB; revisión estable; duplicados y reanudación |

**REPRODUCIDA EN LABORATORIO**: `reconcileRows` resolvió 100/1,000/10,000 filas sintéticas idénticas en memoria, todas exactas y sin IA. No es benchmark DB/OCR ni de búsqueda de 10,000 imágenes. La complejidad del join por hash es lineal en entradas más candidatos/properties limitados; descripciones largas o muchas evidencias pueden exceder tamaño aun por debajo de 10k.

## Consultas objetivo y brecha

| Solicitud | Capacidad actual aprovechable | Ampliación necesaria |
|---|---|---|
| Series PDF contra fotos de cualquier módulo | sources_analyze/extract + búsqueda OCR con fileScope y ACL de registro | adaptador MirAI y descubrimiento de conjuntos; no solo Inventario |
| Factura vs OC vs recepción | Compras, fuentes estructuradas y reconcileRows | contrato de relación línea/producto/serie/cantidad/importe; evidencia de recepción |
| Equipos de remisión sin registrar | compareSerials en Inventario | ausencia según cobertura; incorporar otros dominios y fuentes |
| Buscar placa en todas las imágenes | `evidenceClass:image`, canales OCR/codes | cohorte histórica completa por lotes y métricas; respetar límite/estado |
| Excel de hallazgos y evidencia | Home exports XLSX/CSV/PDF; intelligence export CSV/JSON | exportar result handles con procedencia y tipos, sin otra llamada generativa |

No hay motivo demostrado para añadir una base vectorial, cola paralela ni servidor nuevo. Antes de embeddings: medir recall lexical por documento/idioma/identificador, `EXPLAIN` con permisos y cobertura, presupuesto de almacenamiento y costo de reindexado. Los identificadores seriales requieren igualdad verificable aunque después se añada ranking semántico para prosa.
