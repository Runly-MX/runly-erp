# Arquitectura actual

Actualización D (2026-12-13): la administración existente incorpora configuración efectiva, simulación pura y actividad técnica por ámbito. Comparte runtime/plan/admisión con A/B y separa consulta/generación C. [Contrato](22-MI01D-SPEC.md). La integración utilizó PostgreSQL/Prisma/Hono/Chromium/JWT reales con identidad y permisos sintéticos; no certifica login/RBAC completo del ERP.

Actualización C (2026-12-13): Home Query/show_query_result compatibles producen referencias persistentes a IDs/revisiones. [Contrato C](19-MI01C-SPEC.md), [resultado](20-MI01C-REPORT.md). La selección observada no se ensancha al reabrir y requiere autorización actual; las tablas siguientes conservan la fotografía histórica. UI/SQL/login de instancia juntos siguen pendientes.

Fotografía MI00. Para el flujo de admisión y medición implementado después, consultar [MI01-A](13-MI01A-SPEC.md); no interpretar estos diagramas históricos como evidencia de despliegue del código nuevo.

**CONFIRMADA EN CÓDIGO** salvo los resultados de laboratorio expresamente enlazados. Referencias de líneas y hashes: [sources.md](evidence/sources.md).

`apps/api/src/index.js:2399` crea el catálogo Home con `createHomeSources`, registro MirAI de permisos y `createHomeQueryService`; `:2729` monta `/home/query`, y `:2731` monta conversaciones. El mismo proceso inicializa `createAiRuntime` (`:253`) y Chat publica su servicio MirAI mediante `onMirai`. No es solo un prototipo descrito en documentación.

`WorkspaceHome.jsx:294–330` distingue query/search/MirAI antes de enviar. `HomeComposer.jsx` y el command engine ofrecen acciones, búsquedas y gramática; no todas las preguntas de texto se convierten en turnos generativos. Home clásico, Home analítico y Home conversacional coexisten en el árbol; qué variante ve una persona depende de sus preferencias/ruta. **PENDIENTE DE VERIFICACIÓN**: variante activa de la instancia del reporte.

## A. Pregunta sencilla

```mermaid
flowchart LR
  A[Compositor: cuántos switches tengo] --> B[Gramática del navegador con vocabulario autorizado]
  B --> C[Plan runly.query/v1 y terms switches]
  C --> D[POST home conversations id turns: query]
  D --> E[service.reply y HomeQueryService.run]
  E --> F[Permiso de módulo y alcance de áreas]
  F --> G[matchTerms contra catálogos de empresa]
  G --> H{Ambiguo o desconocido}
  H -->|sí| I[Tarjeta de aclaración]
  H -->|no| J[inventory analyticsWhere y Prisma count]
  J --> K[Recibo y plan persistidos; tarjeta número]
```

No usa modelos. `inventory-terms.js` consulta seis catálogos, cada uno con tope 2,000 y `enabled:true`. El plural de Switch se normaliza; los sinónimos no se infieren. El conteo aplica `companyId`, áreas y estados administrativos predeterminados `registered/deregistration_proposed`; no significa todos los históricos ni asignados a mí.

## B. Pregunta explícita a MirAI

```mermaid
flowchart LR
  A[Modo MirAI o prefijo] --> B[WorkspaceHome.askMirai]
  B --> C{directQuery corto sin imagen ni cita}
  C -->|sí| D[Turno query exacto]
  C -->|no| E[Turno mirai; SSE]
  E --> F[Validar propietario empresa y chat.mirai.use]
  F --> G[miraiPieces: historial memoria referencias documentos]
  G --> H[Clasificador]
  H --> I[Context Builder y Home tool loop]
  I --> J[AI router y proveedor permitido]
  J --> K[Eventos stage delta reset]
  K --> L[Respuesta y chatMiraiRun]
```

El backend también tiene un atajo determinista para identificadores (`home-conversations/service.js:425`). No comparte la misma decisión de `directQuery` del navegador. Un consumidor HTTP puede saltarse la optimización lingüística del cliente enviando directamente `kind:mirai`.

## C. Búsqueda de registros

```mermaid
flowchart LR
  A[Consulta de búsqueda del Home] --> B[Receta q scope fileKind match]
  B --> C[Turno search guarda receta]
  C --> D[Cliente solicita resultados actuales]
  D --> E[GET search y runSearch]
  E --> F[Proveedores oficiales autorizados y RME3 searchable]
  E --> G[Índice de contenido: archivos con ACL]
  F --> H[Tarjetas de registros y enlaces]
  G --> H
```

MirAI llega a búsqueda mediante `search_runly` y `mirai-federated-search.js`, reutilizando búsqueda de registros y contenido. Las tarjetas `show_records` vuelven a resolver el acceso. Buscar texto no demuestra un conteo exacto de una categoría.

## D. PDF adjunto

```mermaid
flowchart LR
  A[Adjuntar PDF] --> B[File queda en memoria de pestaña; turno guarda ref nombre tamaño]
  B --> C[Procesar en AttachmentWorkspace]
  C --> D[home query attachments inspect]
  D --> E[inspectAttachment y PDF worker aislado]
  E --> F[Texto páginas tablas aproximadas e identificadores]
  F --> G[DocumentWorkspace monta HomeSerialCompare]
  F --> H[Reconocimiento temporal opcional]
  H --> I[temp_job y temp_page; worker local]
  I --> J[Turno document registra jobId con TTL]
  J --> K[read_home_document con propietario empresa sesión y caducidad]
```

Comparar Inventario es una decisión del componente, no del modelo. Extraer texto localmente no registra por sí solo un documento en la memoria conversacional del servidor: ese vínculo se establece con el reconocimiento temporal.

## E. Fotografía adjunta

```mermaid
flowchart LR
  A[Foto de pestaña] --> B[Reconocimiento temporal con política OCR]
  B --> C[Worker media HEIC y OCR; temp_page]
  C --> D[Documento temporal disponible a MirAI]
  A --> E[Pregunta explícita MirAI]
  E --> F[liveImagesOf reduce imagen; hasta MAX_IMAGES]
  F --> G{Hay ruta mirai_vision autorizada}
  G -->|sí| H[Herramienta look_at_image y presupuesto del turno]
  G -->|no| I[Herramienta no ofrecida]
  H --> J[Groq o gateway con permiso de imágenes]
```

La imagen reducida va en el turno solo si el navegador todavía dispone del archivo. Recargar no reconstruye los originales de la pestaña. OCR persistente de Archivos y reconocimiento temporal tienen almacenamiento y vida diferentes.

## F. Varias herramientas

```mermaid
flowchart LR
  A[Contexto inicial: módulos disponibles] --> B[Modelo pide use_module]
  B --> C[Registro MirAI verifica instalación y permiso]
  C --> D[Activa máximo tres módulos]
  D --> E[Herramientas nuevas en ronda siguiente]
  E --> F[Modelo pide consultas; ejecución secuencial por tool call]
  F --> G[Resultado acotado al perfil]
  G --> H[Reenvía mensajes acumulados al modelo]
  H --> I{Respuesta o límite}
  I -->|otra herramienta| F
  I -->|fin| J[Tarjetas resultados y respuesta]
```

Seis iteraciones configuradas permiten cinco llamadas al modelo: la sexta devuelve el mensaje de demasiados pasos sin hacer otra llamada. No hay un máximo global de tool calls igual a seis: una ronda admite varias. Home excluye `propose_action/cancel_proposal`; sidebar/Chat sí tienen propuestas.

## G. Continuación

```mermaid
flowchart LR
  A[solo Cisco] --> B[continueQuery sobre plan activo o citado]
  B --> C{Varios contextos compatibles tras otro mensaje}
  C -->|sí| D[Usuario elige contexto]
  C -->|no| E[Conserva filtros y modifica plan]
  D --> E
  E --> F[Servidor reautoriza y ejecuta datos actuales]
  F --> G[Memoria v2: ocho contextos y ocho documentos]
  A --> H[Si se envía como MirAI: recientes digest y recuperación]
  H --> I[Interpretación generativa sin snapshot completo de registros]
```

`memory.js` guarda planes/referencias y recibos, no el conjunto íntegro de filas. `service.js` recupera 12 mensajes recientes y hasta tres anteriores por texto completo; el digest determinista describe cantidades de turnos, no un resumen semántico integral. Históricos se ocultan al cambiar la clave de acceso; reejecutar una tarjeta consulta datos actuales.

## H. Exceso de límites

```mermaid
flowchart LR
  A[Mensaje más instrucciones] --> B{Cabe en Context Builder}
  B -->|no| C[context-overflow: no llamada chat]
  B -->|sí| D[Acumula entradas de rondas]
  D --> E{admit antes del router}
  E -->|no| F[operation-budget]
  F --> G[Conservar tarjetas si ya existen; resumen no redactado]
  E -->|sí| H[Router; reserva dinero solo para gateway]
  H --> I{Proveedor devuelve 413 o contexto}
  I -->|sí| J[failure invalid: sin fallback]
  I -->|429 o servidor| K[Reintentos; siguiente destino permitido]
```

El clasificador ya pudo consumir IA antes del overflow de chat. El presupuesto mensual en dinero y el presupuesto interno de tokens son controles separados; aumentar saldo no resuelve el rechazo de `admit`.

## Streaming, errores y divergencias

`home-conversations-routes.js` enlaza cierre SSE y timeout con AbortController; libera cupo en `finally`. `ai-client.js` evita repetir texto tras una respuesta parcial. La respuesta incluye registros y resultados estructurados aunque falle la redacción por límite. `recordRun` es best-effort: la ausencia de fila no demuestra ausencia de consumo.

La gramática limita a 24 tokens escaneados y cuatro términos sobrantes; `directQuery` limita a ocho palabras y dos términos. El esquema backend admite seis términos. El modelo puede producir planes que el navegador no ofrecería; ambos pasan por validación cerrada, pero no interpretan necesariamente la misma semántica. La lista de herramientas reducida por `buildContext` no se pasa directamente al loop Home: `getTools` recalcula `homeTools`. **HIPÓTESIS**: esta discrepancia incrementa entradas reales respecto al informe de contexto; MI01 debe medirla con las definiciones efectivamente enviadas.
