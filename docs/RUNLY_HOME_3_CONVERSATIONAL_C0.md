# Runly Home 3 — Espacio de trabajo conversacional: auditoría C0

Escrito para: quien revisa y aprueba la arquitectura antes de C1. Fecha: 2026-12-06. SHA de referencia: `a205aec93`.
Alcance: solo auditoría y propuesta. No hay código, migraciones ni cambios de contrato aplicados.

## 1. Resumen

Runly ya tiene casi todo lo necesario para que el Home sea una conversación persistente. Lo que falta es poco y está bien localizado:

- **La persistencia de conversaciones ya existe**: los hilos de MirAI son filas de `chat_conversations` (`type = 'mirai'`) con mensajes en `chat_messages`, `metadata jsonb`, borrado lógico, renombrado, título automático determinista, cancelación y paginación por cursor.
- **La memoria determinista ya existe en el cliente**: `continueQuery(text, prevPlan)` (`apps/desktop/src/lib/universal/query/grammar.js`) ya resuelve «solo Cisco», «por ubicación», «haz una gráfica», «exporta a Excel» sobre el plan `runly.query/v1` anterior. Hoy ese plan vive en un único `useState` (`work`) que se reemplaza y se pierde al recargar.
- **El Home sustituye resultados** porque `WorkspaceHome` guarda una sola ranura (`work` o `mirai`), no una lista de turnos.

Recomendación: **no crear un segundo sistema de chats**. Las conversaciones del Home son conversaciones de `chat_conversations` de tipo `mirai` marcadas con una nueva superficie `home`, con mensajes tipados en `chat_messages.metadata.home`, más una tabla lateral pequeña para la memoria estructurada. Todo turno convencional se escribe por un endpoint del Home que **nunca** despacha a MirAI.

## 2. Estado real (auditoría)

### 2.1 Home 2.2 (frontend)

| Pieza | Archivo | Estado |
|---|---|---|
| Orquestación | `apps/desktop/src/app/home/WorkspaceHome.jsx` | `work` = `{kind:'query'|'record'|'files', ...}` y `mirai` = `{id, text}`. Una ranura; cada consulta nueva la reemplaza. Se descarta al cambiar de empresa. |
| Vista | `HomeInicioView.jsx` | Si hay `mirai` muestra el hilo; si hay `work` muestra un único workspace; si no, el saludo. |
| Consultas | `HomeQueryWorkspace.jsx` (390 líneas) | Ejecuta `POST /home/query`; resultado en caché de TanStack Query. Chips, agrupación, gráfica, paginación, exportes, PDF, nota, aclaraciones. Sin IA. |
| Gramática | `lib/universal/query/grammar.js` | `parseQueries`, `continueQuery`, `describePlan`. Determinista, en el navegador. `steps` guarda hasta 6 frases (solo texto). |
| Adjuntos | `HomeAttachmentWorkspace.jsx`, `lib/universal/data/dataset.js` | Los `File` viven en memoria del navegador; el dataset (hasta 5,000 filas) se calcula en cliente. Nada se guarda. |
| OCR temporal | `routes/content-intelligence.js`, `services/content-intelligence/temp-jobs.js` | Clave `X-Work-Session` = un id **por pestaña y carga de página** (`workSession.js`); TTL 45 min; se borra al terminar. Una recarga lo vuelve inalcanzable por diseño. |
| MirAI en Home | `HomeMiraiConversation.jsx` | Reutiliza `MiraiSidebarThread`; crea un hilo nuevo por cada envío a MirAI desde el compositor. |
| Portapapeles | `lib/universal/query/attachments.js` (`pastedFiles`, `clipboardTable`) | Ya lee `clipboardData.files/items` y celdas TSV/HTML (commit `a205aec93`). C7 lo reutiliza tal cual. |

### 2.2 Motor determinista (API)

- `routes/home-query-routes.js`: `/home/query`, `/home/query/sources`, exportes, inspección de adjuntos, comparación de series. Empresa y usuario salen de la sesión; permisos y alcance por petición; límite de 3 consultas en curso por persona; timeouts y `AbortSignal`.
- `services/home-query/plan.js`: contrato `runly.query/v1` (Zod estricto, claves cortas, sin SQL). Es el contrato ideal para persistir: es pequeño, validable y re-ejecutable.
- Confirmado: ninguna ruta de `home-query` llama a `aiRouter`.

### 2.3 Conversaciones de MirAI

| Pieza | Archivo | Comportamiento relevante |
|---|---|---|
| Hilos | `routes/chat/mirai-threads-service.js` | `list` (máx. 50, sin cursor ni búsqueda), `create` (bloqueo consultivo por usuario+empresa, mensaje de bienvenida), `rename`, `remove` (borrado lógico + cancela propuestas), `autoTitle` (primeras 60 letras del primer mensaje, sin LLM). |
| Rutas | `routes/chat/mirai-routes.js` | Todas exigen `chat.mirai.use`. `cancel` aborta el turno en curso. |
| Turno | `routes/chat/mirai-service.js` (1013 líneas, ya sobre el límite) | **Cualquier** mensaje enviado a una conversación `mirai` por `POST /chat/conversations/:id/messages` dispara `handleUserMessage` (`routes/chat/index.js:422`), que primero hace una llamada de clasificación al modelo. |
| Historial al modelo | `loadHistory` | Últimos 20 mensajes, 4,000 caracteres por mensaje, 10,000 en total; se reenvía en cada ronda de herramientas. Sin resumen, sin memoria estructurada. |
| Resultados | `mirai-query-result.js` | `show_query_result` usa el **mismo** motor del Home y guarda tarjetas en `metadata.resultBlocks` (hasta 8 filas por tarjeta = copia persistente de datos). |
| Auditoría | `chat_mirai_run` (Prisma `ChatMiraiRun`) | Modelo, herramientas, latencia, ruta. **Sin tokens**: `services/ai/ai-router.js` no expone `usage`. |
| Respuesta | `insertMiraiReply` (`routes/chat/index.js:129`) | Inserta con `metadata`, emite `chat.message.new` a los miembros. No crea notificaciones. |

### 2.4 Chat social (lo que hay que aislar)

- `chat-conversation-reads-service.js:138`: la bandeja de Chat **muestra el hilo de MirAI más reciente** del usuario. Una conversación del Home aparecería en Chat.
- `chat-search-service.js`: no excluye `mirai`; los mensajes del Home aparecerían en la búsqueda de mensajes de Chat.
- `chat-message-send-service.js:298`: notifica a los demás miembros (en `mirai`, solo el bot). Un turno del Home no debe pasar por aquí.
- `chatSendMessageSchema` (`packages/validators/src/chat.js`): `metadata` libre (`z.record(z.unknown())`) y **sin clave de idempotencia**; un reintento duplica mensajes.
- Lista de mensajes: cursor `before`, 40 por página, máx. 100. Reutilizable para conversaciones largas.

## 3. Qué se reutiliza y qué no

| Necesidad | Reutilizar | Cambio |
|---|---|---|
| Conversación, título, actividad, borrado | `chat_conversations` + `mirai-threads-service` | Añadir superficie `home`, paginación por cursor y búsqueda. |
| Mensajes ordenados y paginados | `chat_messages` + `listMessages` | Clave de cliente para idempotencia; contrato `metadata.home`. |
| Fijar / archivar | `chat_conversation_members.pinned_at` y el archivo por miembro que ya usa Chat | Ninguno de esquema; solo rutas del Home. |
| Cancelación | `cancelTurn` (MirAI) y `AbortSignal` de `home-query` | Ninguno. |
| Consulta determinista y continuaciones | `grammar.js`, `/home/query`, `HomeQueryWorkspace` | Renderizar el workspace por mensaje en vez de una ranura. |
| Tarjetas de MirAI | `MiraiSidebarThread`, `resultBlocks`, propuestas | Renderizar dentro de la conversación del Home. |
| Adjuntos y OCR | `HomeAttachmentWorkspace`, `/content/temp` | Guardar solo referencias con caducidad. |
| Tokens / coste | `chat_mirai_run` | Columnas de tokens estimados/medidos. |
| **No** reutilizar | `POST /chat/conversations/:id/messages` para turnos del Home | Dispara MirAI y notificaciones. |
| **No** reutilizar | `chat_attachments` para adjuntos temporales | Son archivos permanentes en Storage. |

Descartado: tablas `home_conversations`/`home_messages` propias. Duplicarían hilos, cancelación, borrado, realtime y obligarían a portar el bucle de herramientas de MirAI para las conversaciones híbridas (C6).

## 4. Arquitectura propuesta

```
HomeComposer ──► grammar (navegador) ──► plan runly.query/v1
     │                                     │
     │ texto libre / @MirAI                ▼
     │                         POST /home/conversations/:id/turns   (nunca despacha a MirAI)
     │                            valida plan (parsePlan + authorize) y guarda
     │                            mensaje usuario + respuesta Runly (tx, client_key)
     │                            actualiza memoria estructurada
     ▼
POST /home/conversations/:id/mirai   (solo con @MirAI o botón explícito)
     reutiliza miraiService.runTurn con Context Builder (C5)
```

- **Superficie**: `chat_conversations.surface = 'home'` (por defecto `'chat'`). Los hilos de la barra lateral de MirAI siguen igual. Recomendación: el panel lateral de MirAI lista ambas superficies (es la misma persona y el mismo asistente); la bandeja y la búsqueda de Chat excluyen `surface = 'home'`.
- **Permiso**: las rutas `/home/conversations/*` exigen sesión y empresa activa (`requireActiveCompany`), **no** `chat.mirai.use`. Un usuario sin MirAI tiene historial del Home. El paso a MirAI sí exige `chat.mirai.use` y configuración.
- **Resultados**: el mensaje guarda la **receta** (plan) y un recibo mínimo, no las filas. Al abrir la conversación, cada resultado se re-ejecuta bajo demanda (solo los visibles) con los permisos actuales.

## 5. Migraciones necesarias (una migración nueva, hacia adelante, no aplicada)

1. `chat_conversations.surface text NOT NULL DEFAULT 'chat' CHECK (surface IN ('chat','home'))` + índice parcial `(company_id, created_by_user_id, last_message_at DESC) WHERE surface = 'home' AND deleted_at IS NULL`.
2. `chat_messages.client_key text NULL` + `UNIQUE (conversation_id, client_key) WHERE client_key IS NOT NULL` (idempotencia de reintentos y recargas).
3. Tabla `chat_conversation_memory` (1:1 con la conversación):
   `conversation_id uuid PK FK`, `company_id uuid`, `owner_profile_id uuid`, `state jsonb` (memoria estructurada, §7), `summary text NULL`, `summary_upto_message_id uuid NULL`, `version int` (concurrencia optimista entre dispositivos), `updated_at timestamptz`.
4. `chat_mirai_run`: `prompt_tokens int NULL`, `completion_tokens int NULL`, `context_chars int NULL`, `estimated boolean`. Además `ai-router` debe devolver `usage` cuando el proveedor lo informe.
5. Búsqueda: índice GIN `to_tsvector('spanish', title)` en conversaciones `home`; para cuerpos, primero medir con `ILIKE` limitado a las conversaciones del usuario antes de añadir otro índice.

Notas: tablas de Chat gestionadas con SQL crudo y modelos Prisma; añadir los campos al `schema.prisma` en la misma migración. No se aplica a bases compartidas en esta fase.

## 6. Contratos

### 6.1 Conversación (respuesta de `GET /home/conversations`)

```json
{ "id": "uuid", "title": "string", "titleSource": "auto|user", "createdAt": "iso", "lastActivityAt": "iso",
  "status": "active|archived", "pinned": false, "preview": "string", "hasMirai": false }
```
Paginación por cursor `(last_activity_at, id)`, 30 por página; `?q=` busca en títulos.

### 6.2 Mensaje del Home (`chat_messages.metadata.home`, validado con Zod en el servidor)

```json
{ "v": 1, "origin": "user|runly|mirai", "kind": "<tipo>", "...": "campos del tipo" }
```

| `kind` | Campos persistidos | Se re-ejecuta |
|---|---|---|
| `text` | solo `body` | no |
| `query` (usuario) | `plan`, `continuation:boolean` | no |
| `result` (Runly) | `plan`, `receipt {total, groups?, at}`, `presentation`, `sourceKey` | sí, al hacerse visible |
| `clarify` | `ambiguities`, `unmatched`, `plan` | no (resuelve en un nuevo turno) |
| `record` | `{ entityType, recordId, sourceKey }` | sí (ficha revalidada) |
| `export` | `{ plan, format, target }` (nunca el archivo) | regenera solo con clic |
| `report` | `{ plan, title }` | regenera solo con clic |
| `attachment` | `{ refId, name, kind, bytes, expiresAt, temp: true }` | no; se muestra caducado |
| `dataset` | `{ attachmentRefId, ops: [...] }` (operaciones, no celdas) | requiere el archivo |
| `document` | `{ attachmentRefId, pages, chars }` (sin texto reconocido) | requiere el OCR vivo |
| `error` | `{ code, message }` | no |
| `proposal` | `miraiProposalId` (contrato actual) | estado leído del servidor |

Reglas: sin HTML ni componentes; cada `kind` tiene un renderizador cerrado en el cliente; tipos desconocidos muestran «Contenido no compatible»; `body` siempre lleva un resumen de texto plano (vista previa, copiar, contexto de MirAI).

### 6.3 Turno

`POST /home/conversations/:id/turns` — `{ clientKey, text, kind, plan?, attachments? }` → `{ user, reply, memory }`.
Si `:id` es `new`, crea la conversación en la misma transacción (el nuevo chat no existe en la base hasta el primer turno: no hay conversaciones vacías). Un `clientKey` repetido devuelve los mensajes ya guardados.

## 7. Estrategia de memoria

### 7.1 Memoria determinista (C4)

`chat_conversation_memory.state`, mantenida por el servidor en cada turno, sin IA:

```json
{ "v": 1, "active": { "plan": {...}, "sourceKey": "runly.inventory/item", "presentation": "bar", "columns": [] },
  "attachments": [{ "refId": "...", "name": "...", "kind": "sheet", "expiresAt": "iso" }],
  "dataset": { "attachmentRefId": "...", "headerRow": 1, "ops": [] },
  "prefs": { "chart": "bar" } }
```

- El flujo «Cuántos equipos → Solo Cisco → Por ubicación → Gráfica → Excel» ya funciona con `continueQuery`; C4 consiste en tomar `prevPlan` de la memoria de la conversación en vez de la ranura `work`.
- Un nuevo chat empieza con `state = {}`: no hereda filtros, documentos ni contexto.
- Al reabrir: el plan se valida de nuevo con `parsePlan` + `authorize`; si el módulo ya no está o se perdió el permiso, la memoria marca `active.unavailable` y el resultado no se muestra.
- Las referencias temporales caducadas se conservan como «Archivo caducado · volver a adjuntar», nunca como disponibles.

### 7.2 Context Builder para MirAI (C5)

Función pura `buildMiraiContext({ messages, memory, summary, budgetTokens })` que sustituye `loadHistory`:

1. Sistema + línea de memoria estructurada (≈ 150 tokens, generada desde `state`, sin LLM).
2. Resumen incremental, si existe.
3. Mensajes recientes hasta el presupuesto (por defecto 3,000 tokens, `MIRAI_CONTEXT_BUDGET`); los resultados entran como su `body` resumido, nunca filas.
4. Si sobra presupuesto: mensajes antiguos relevantes por coincidencia de texto en PostgreSQL (`to_tsvector('spanish')` sobre la conversación), sin embeddings.
5. Estimación `caracteres / 4`, registrada en `chat_mirai_run.context_chars`; tokens reales cuando el proveedor los devuelva.

Resumen generativo: solo en un turno de MirAI, solo si los mensajes que quedan fuera del presupuesto superan un umbral (p. ej. 6,000 tokens), con límite diario por persona y registrado como tarea `mirai_summary`. El historial original no se toca. Los turnos deterministas nunca resumen.

Coste oculto actual: cada turno de MirAI hace una llamada de clasificación (`mirai_classify`) antes del turno. Para el presupuesto de 5–10 USD de MirAI 2.0 conviene saltarla cuando el turno viene del Home con intención explícita (@MirAI = `chat`).

## 8. Conversaciones híbridas (C6)

- MirAI solo se invoca con @MirAI, el botón «Preguntar a MirAI» o texto que la gramática no entiende **y** la persona confirma. Nunca de forma automática en una consulta resoluble.
- MirAI recibe la memoria estructurada y los resúmenes de resultados; si necesita números, usa `show_query_result`, que ya ejecuta el mismo motor con los mismos permisos. Nunca se le envían todos los registros.
- Origen visible: una marca discreta por mensaje (Runly / MirAI), sin cambiar el estilo de las tarjetas.

## 9. Adjuntos y documentos (C7)

Distinguir en el contrato: referencia (`attachment`), archivo original (solo en memoria del navegador), dataset temporal (operaciones), texto reconocido (OCR temporal, 45 min, por sesión de trabajo) y archivo guardado (solo con «Guardar en Archivos», acción explícita que ya pasa por `runly.files`).

Decisión necesaria: el OCR temporal hoy se pierde en cada recarga porque la sesión de trabajo es por carga de página. Propuesta: mantenerlo así (privacidad), mostrar caducado y ofrecer volver a adjuntar. Alternativa: ligar la sesión de trabajo a la conversación durante el TTL de 45 min.

Nada de esto se indexa en la búsqueda empresarial ni en la de Chat.

## 10. Seguridad y conservación (C8)

- Aislamiento: toda consulta filtra por `company_id` de la sesión, `created_by_user_id = actor`, `surface = 'home'`, `deleted_at IS NULL`. Identificadores ajenos devuelven 404 (patrón actual de `assertOwned`).
- Revalidación al reabrir: plan, módulo habilitado, permiso, alcance y existencia del registro. Lo no autorizado se muestra como «Ya no tienes acceso a este resultado», sin datos.
- Riesgo existente: `metadata.resultBlocks` de MirAI guarda hasta 8 filas reales; al reabrir se muestran aunque se haya retirado el permiso. Propuesta: en conversaciones del Home, MirAI guarda solo el plan y el renderizador re-ejecuta; para los hilos actuales del panel, ocultar `resultBlocks` cuando el plan ya no autoriza.
- Cambio de empresa/usuario/logout: limpiar la caché de TanStack de `home-conversations` y `home-query`, y `resetWorkSession()` (ya existe).
- Resultados tardíos: cada turno lleva `conversationId` + `clientKey`; el cliente descarta respuestas de una conversación que ya no está en pantalla.
- Varios dispositivos: `chat.message.new` ya llega por realtime; la memoria usa `version` (concurrencia optimista, el último turno gana y el otro dispositivo recarga la memoria).
- Conservación: borrado lógico inmediato (oculto), purga física a los 30 días por un job; conversaciones sin actividad 12 meses se archivan. La memoria entre conversaciones queda **fuera** de esta fase y será opcional.

## 11. Diseño (C3)

- Escritorio: barra lateral plegable a la izquierda del Inicio (Nuevo chat, buscar, fijadas, Hoy / Ayer / 7 días / Anteriores), conversación centrada `max-w-3xl`, compositor flotante fijo abajo (ya existe en modo `work`). Las pestañas Inicio / Mi espacio / Aplicaciones no cambian.
- Móvil: historial en `Sheet` lateral desde un botón en la cabecera; el dock actual mantiene el compositor; se reutiliza `--shell-viewport-height` y `safe-bottom` ya probados con teclado.
- Saludo y accesos directos solo en una conversación vacía. MirAI con su atuendo actual en la cabecera de la conversación, sin animación de entrada repetida.
- Cada respuesta se renderiza con el workspace que ya existe (`HomeQueryWorkspace`, `HomeRecordWorkspace`, `HomeAttachmentWorkspace`), en una variante compacta para mensajes anteriores y completa para el último.

## 12. Rendimiento y economía (C9)

- El historial no se carga al iniciar Runly: la lista se pide al abrir la barra lateral o al entrar al Inicio, 30 por página.
- Mensajes: últimas 30 al abrir, más hacia atrás con cursor. Resultados re-ejecutados solo al entrar en pantalla (`IntersectionObserver`) y con caché de 30 s.
- Virtualización: no hace falta al principio (30–60 mensajes con resultados compactos); medir en C9 con 300 mensajes antes de añadirla.
- Cero llamadas generativas para abrir, nombrar, buscar o continuar conversaciones convencionales. Verificable contando filas de `chat_mirai_run` y llamadas a `aiRouter.runTask` durante la batería de C10.

## 13. Riesgos

| Riesgo | Mitigación |
|---|---|
| Un turno del Home dispara MirAI por pasar por el endpoint de Chat | Endpoint propio del Home; prueba que cuenta 0 llamadas a `runTask`. |
| Conversaciones del Home visibles en la bandeja o búsqueda de Chat | Filtro `surface` en `chat-conversation-reads-service` y `chat-search-service`, con prueba. |
| Datos sensibles congelados en mensajes | Guardar planes, no filas; revalidar al abrir. |
| `mirai-service.js` (1013 líneas) supera el límite | Extraer `loadHistory`/Context Builder a `mirai-context.js` como primer paso de C5. |
| `HomeQueryWorkspace` asume ser el único resultado en pantalla (efecto de acción «exportar» al montar) | Las acciones se ejecutan solo en el turno nuevo, nunca al re-renderizar mensajes antiguos (no repetir mutaciones ni descargas). |
| Recargas que restauran adjuntos caducados | Caducidad explícita en el contrato y en la UI. |
| Coste del clasificador por turno de MirAI | Saltarlo con intención explícita. |
| Sesiones paralelas (POS, otras) en `main` | Commits por bloque, solo archivos propios. |

## 14. Plan incremental

| Fase | Entrega | Verificación |
|---|---|---|
| C1a | Migración (no aplicada a bases compartidas), contrato Zod `metadata.home`, servicio `home-conversations` sobre `mirai-threads-service` (listar con cursor/búsqueda, crear en primer turno, renombrar, fijar, archivar, eliminar) y filtros `surface` en Chat | `node --test` del servicio y de los filtros; base desechable |
| C1b | `POST /home/conversations/:id/turns` con idempotencia, sin MirAI | Prueba de duplicados y de 0 llamadas a `runTask` |
| C2 | `WorkspaceHome` pasa de ranura a conversación: lista de turnos, compositor abajo, Nuevo chat, Inicio | E2E local: 3 consultas seguidas quedan en pantalla y tras recargar |
| C3 | Barra lateral / Sheet de historial, agrupación por fecha | Claro/oscuro, movimiento reducido, móvil |
| C4 | Memoria estructurada en servidor; `continueQuery` desde la memoria; revalidación al reabrir | Flujo Cisco → ubicación → gráfica → Excel tras recargar |
| C5 | `mirai-context.js` (Context Builder), presupuesto, medición, columnas de tokens | Pruebas puras del builder; medición en `chat_mirai_run` |
| C6 | @MirAI dentro de la conversación del Home | Conversación híbrida de 7 pasos |
| C7 | Referencias de adjuntos con caducidad y «volver a adjuntar» | OCR caducado tras recarga |
| C8 | Revalidación de permisos, purga, limpieza en logout/cambio de empresa | Retirar permiso y reabrir |
| C9–C10 | Mediciones y batería completa | Informe de cierre |

## 15. Decisiones que necesitan aprobación antes de C1

1. Reutilizar `chat_conversations`/`chat_messages` con `surface = 'home'` (recomendado) en vez de tablas propias.
2. Persistir **planes y recibos, no filas**, y re-ejecutar al abrir.
3. Historial del Home sin depender de `chat.mirai.use`.
4. Las conversaciones del Home **sí** aparecen en el panel lateral de MirAI y **no** en Chat.
5. OCR temporal: caduca al recargar (recomendado) o se liga a la conversación durante 45 min.
6. Conservación: purga física a 30 días del borrado.

## 16. C1 — Conversaciones persistentes (backend y contrato)

Estado: implementado en local, sin aplicar a bases compartidas, sin publicar. Fecha: 2026-12-06.

Decisiones tomadas al aprobar C1 (las de §15, con dos ajustes):
- Reutilizar `chat_conversations`/`chat_messages`: `type = 'mirai'` + `surface = 'home'` (restricción en base: una conversación del Home siempre es de MirAI).
- Persistir plan + recibo (conteos), nunca filas ni etiquetas de grupos; el cuerpo es un resumen de texto plano.
- Rutas `/home/conversations/*` con `requireActiveCompany`, sin `chat.mirai.use`.
- **Ajuste a §15.4**: hasta C6, las conversaciones del Home **no** aparecen en el panel lateral de MirAI (allí las respuestas de Runly se verían como de MirAI). `mirai-threads-service` lista, abre (`latest`) y renombra/elimina solo `surface = 'chat'`.
- **Ajuste**: el bot de MirAI no se añade como miembro en C1; C6 lo añadirá al primer turno de MirAI (`insertMiraiReply` ya resuelve el bot por empresa).
- Purga física a 30 días y OCR que caduca al recargar quedan para C7/C8, como se propuso.

Entregado:
- Migración `prisma/migrations/20270201100000_home_conversations` (columna `surface` + restricciones + índice del historial, `chat_messages.client_key` con índice único `(client_key, conversation_id)`, tabla `chat_conversation_memory` con RLS y sin acceso de `anon`/`authenticated`).
- Contrato `packages/validators/src/home-conversations.js`: `homeMessageSchema` (12 tipos, objetos estrictos, sin HTML), `homeTurnSchema`, `homeConversationPatchSchema`.
- Servicio `apps/api/src/services/home-conversations/service.js` y rutas `apps/api/src/routes/home-conversations-routes.js`:
  `GET /home/conversations` (fijadas aparte, cursor, `q`, `status`), `GET /home/conversations/:id` (con memoria), `GET /home/conversations/:id/messages` (`before`, `limit`),
  `POST /home/conversations/:id/turns` (`new` crea la conversación con el primer turno; una consulta la ejecuta el motor determinista en el servidor y la respuesta se guarda en la misma transacción; misma `clientKey` = mismo resultado), `PATCH` (título, fijar, archivar), `DELETE` (oculta, borra la memoria, cancela propuestas pendientes).
- Exclusión del Home en: bandeja de Chat (y por tanto el contador de no leídos), búsqueda de Chat, búsqueda empresarial (`chatMessagesProvider`) y panel de MirAI.
- SDK: `runly.home.conversations.{list,get,messages,turn,update,remove}`.

Verificación (2026-12-06):
- `node --test apps/api/src/services/home-conversations/__tests__/service.test.js`: 6/6.
- Pruebas existentes de los servicios tocados (lectura de conversaciones, fijar/ocultar, búsqueda de Chat, barra lateral, hilos de MirAI, proveedores de búsqueda): 59/59.
- `node .e2e/home-conversations-c1.mjs` sobre Supabase desechable con todas las migraciones: 13/13 (primer turno y título, sin filas persistidas, repetición idempotente también como `new`, duplicados concurrentes, paginación de mensajes, memoria, tipos de respuesta rechazados, 404 para otra persona y otra empresa, renombrar/fijar/archivar/buscar/paginar, exclusión de MirAI y búsqueda empresarial, borrado, restricción de base).
- `eslint` sin errores en los archivos tocados.
- No verificado: la consulta real de la bandeja de Chat y la de búsqueda de Chat contra la base (solo sus pruebas unitarias de SQL); arranque completo de la API.

Para el entorno de desarrollo: el código consulta `chat_conversations.surface`, así que la base de desarrollo necesita `pnpm db:migrate` antes de reiniciar la API con este código; sin la migración, la bandeja de Chat falla.

Siguiente: C2 (la conversación en el Home), solo cuando se autorice.

## 17. Bloque A (Conversational Foundation) — cierre

Estado: completo en local, sin publicar, migraciones sin aplicar a bases compartidas. Fecha: 2026-12-06.

### Commits

| SHA | Contenido |
|---|---|
| `52313c1ef` | Auditoría C0 (este documento). |
| `4e8aac326` | C1: conversaciones del Home (`surface = 'home'`), contrato tipado, turnos idempotentes, memoria estructurada, exclusión de Chat/búsquedas/panel de MirAI, SDK. |
| `f4cec0188` | Seguridad: las tarjetas de MirAI guardan su plan y se re-ejecutan al mostrarse; migración que elimina las filas de las tarjetas antiguas; la búsqueda empresarial de conversaciones (por título) excluye el Home. |
| `7974f0e34` | Sesión de trabajo por pestaña que sobrevive a la recarga para la misma persona y se descarta en logout o cambio de identidad. |

### Migraciones (hacia adelante, retrocompatibles)

1. `20270201100000_home_conversations`: columnas con valor por defecto (`surface = 'chat'`, `client_key` nulo) y una tabla nueva; ninguna fila existente cambia de significado.
2. `20270201110000_mirai_result_blocks_redact`: quita `rows`, `groups`, `total`, `more` y `dimension` de las tarjetas antiguas (las marca `redacted`); idempotente; no toca tarjetas v2.

Orden de despliegue: migraciones antes que la API (como siempre). La API con este código **requiere** la migración 1 (las consultas de Chat leen `surface`).

### Contratos

- `@runly/validators`: `homeMessageSchema` (12 tipos), `homeTurnSchema`, `homeConversationPatchSchema`, `HOME_CLIENT_REPLY_KINDS`.
- Tarjeta de MirAI v2 (`metadata.resultBlocks[]`): `{ v: 2, title, source: { module, entity, label, icon, path, record, noun, countLabel, columns }, kind, op, plan }`. Sin registros ni conteos.
- SDK: `runly.home.conversations.{list, get, messages, turn, update, remove}`.

### Decisiones de seguridad

- Aislamiento por empresa, propietario, superficie y borrado en cada consulta; identificadores ajenos = 404.
- Resultados históricos: se guarda la receta y se revalida re-ejecutándola (permiso de módulo, alcance de área, registros actuales). Las tarjetas anteriores a v2 solo conservan su título y un enlace al módulo.
- Ninguna fila empresarial se persiste en conversaciones del Home ni en tarjetas nuevas de MirAI.
- Separación de Chat social verificada contra la API real: bandeja (y no leídos), búsqueda de mensajes, búsqueda empresarial de mensajes y de conversaciones, panel de MirAI.
- Cero llamadas generativas en operaciones deterministas: el servicio no depende de `aiRouter`; la prueba completa termina con `chat_mirai_run` vacío.
- El clasificador de MirAI no se tocó (sigue en los turnos de MirAI; su revisión es del Bloque D).
- La sesión de trabajo no es una credencial: el servidor sigue comprobando empresa y persona en cada petición de OCR temporal.

### Verificación (2026-12-06)

- `node .e2e/home3-block-a-api.mjs` (API real arrancada sobre Supabase desechable, motor real, permisos reales): 11/11. Detectó una fuga real (búsqueda empresarial por título de conversación), corregida en `f4cec0188`.
- `node .e2e/home-conversations-c1.mjs` (servicio sobre SQL real): 13/13.
- Pruebas unitarias relacionadas (Chat completo, búsqueda, conversaciones del Home, sesión de trabajo, tarjetas): 445/445.
- `eslint` sin errores en los archivos tocados; la compilación web (`vite build`) se ejecutó dentro del arranque desechable.

### Limitaciones conocidas

- La base de desarrollo necesita `pnpm db:migrate` antes de reiniciar la API con este código.
- Cada tarjeta v2 de MirAI visible hace una consulta determinista al motor (sin tokens); las tarjetas antiguas ya no muestran datos.
- `entityRefs` de MirAI (enlaces a registros) siguen guardando id y nombre del registro; su revalidación queda para C8.
- La memoria estructurada solo guarda el último plan respondido; filtros de dataset y adjuntos llegan con el Bloque B/C7.
- OCR temporal: la sesión ya sobrevive a la recarga; volver a enlazar un adjunto con su trabajo de OCR (por `refId`) es parte del Bloque B. Los archivos Excel/CSV leídos en el navegador siguen requiriendo volver a adjuntarlos.
- Purga física de conversaciones eliminadas (30 días) pendiente (C8).
- Las conversaciones del Home no aparecen en el panel de MirAI hasta las conversaciones híbridas.

### Propuesta para el Bloque B (Conversational Experience)

1. `WorkspaceHome` sustituye las ranuras `work`/`mirai` por `conversationId` en la URL (`?c=<id>`) y un hook `useHomeConversation(id)` (mensajes con `useInfiniteQuery`, turno con `clientKey` aleatoria y mensaje optimista).
2. El compositor resuelve el texto con la gramática actual; `continueQuery(text, memory.active.plan)` toma el plan de la memoria de la conversación, no del estado local.
3. Renderizador por `home.kind`: `result` reutiliza `HomeQueryWorkspace` (versión compacta para mensajes anteriores, cargada al entrar en pantalla y sembrada con `response` en el turno nuevo); `clarify` reutiliza `Clarify` y la elección se envía como un turno nuevo; `error` con `ErrorState`; `attachment` como chip con caducidad.
4. Exportar e informe se disparan solo en el turno nuevo, nunca al volver a pintar mensajes anteriores (hoy `HomeQueryWorkspace` los lanza al montar).
5. Historial: barra lateral plegable en escritorio y `Sheet` en móvil (Nuevo chat, buscar, fijadas, Hoy / Ayer / 7 días / Anteriores, renombrar, archivar, eliminar con `ConfirmDialog`).
6. Verificación: Playwright sobre el arranque desechable (escritorio y móvil, claro y oscuro), recarga a mitad de conversación, dos pestañas con la misma conversación.

## 18. Bloque B (Conversational Experience) — cierre

Estado: completo en local, sin publicar, migración nueva sin aplicar a bases compartidas. Fecha: 2026-12-06.

### Commits

| SHA | Contenido |
|---|---|
| `17b51bb39` | Contrato del Bloque B: turno `attachments` (solo nombre, tipo y tamaño), intención de exportar/informe en el turno de consulta, referencia `document` a un OCR temporal comprobada contra persona, empresa, sesión de trabajo y caducidad; tarjeta `record` sin nombre del registro. Tarjetas de registros de MirAI (`entityRefs`) resueltas en cada lectura con los permisos del lector y migración que elimina las copias guardadas. |
| `b54e70337` | Continuación determinista de orden («ordénalos de menor a mayor», «ascendente», «descendente») → `plan.order`. |
| `8bde2b7b8` | Experiencia: `?c=<id>`, `useHomeConversation`, historial, renderizadores por tipo, resultados históricos, exportación única, recuperación de OCR. |
| `c9359c262` | API: `X-Work-Session` permitido en CORS (encontrado por la prueba E2E: los turnos y el OCR temporal entre orígenes fallaban en el preflight). |
| `bab3e8b20` | SDK: `get/turn/update/remove` de conversaciones devuelven el contenido de `data`. |
| `3bde67757` | Una conversación abierta en otra pestaña lee los turnos nuevos al volver a ella. |

### Migraciones

- `20270201120000_mirai_entity_refs_redact`: en mensajes de MirAI (`sender_type = 'assistant'`) reduce `metadata.entityRefs` a `{ entityType, recordId }`; idempotente; no toca las referencias que comparten las personas en Chat. Hacia adelante y retrocompatible. Orden: migraciones antes que la API.

### Arquitectura

- **Estados.** Inicio (MirAI, saludo, vestuario, festividades, sonidos, juegos, accesos, Continuar, Favoritos, Pulse, compositor) se conserva sin cambios. La conversación sustituye a las antiguas ranuras `work` (Home 2.1); la conversación de MirAI (`startMirai`) sigue igual y separada.
- **URL.** `?c=<id>`. Crear una conversación agrega una entrada al historial del navegador (atrás vuelve a Inicio); cambiar de vista conserva `c`; cambiar de empresa la quita.
- **`useHomeConversation(id)`** (`apps/desktop/src/app/home/conversation/`): conversación y memoria (`useQuery`), mensajes por páginas de 30 (`useInfiniteQuery`, `before = id`), turnos en vuelo con mensaje optimista, `clientKey` aleatoria reutilizada al reintentar, cancelar (AbortController), errores por turno («Reintentar» / «Descartar»), caché sembrada con la respuesta del turno (cero peticiones extra) y conversación creada solo por su primer turno (un segundo turno espera el id del primero). «Nueva» no escribe nada.
- **Historial** (`HomeHistory`): panel plegable en escritorio (cerrado por defecto, preferencia en `localStorage`) y `Sheet` lateral en móvil. Nueva conversación, búsqueda por título, Recientes/Archivadas, Fijadas primero, secciones Hoy / Ayer / Últimos 7 días / Anteriores, renombrar (`Dialog`), fijar, archivar/restaurar, eliminar (`ConfirmDialog`), paginación, vacío y carga. Solo lee títulos y vistas previas; nunca los mensajes de todas las conversaciones. Sin títulos generados por modelo.
- **Renderizadores** (`HomeMessages.jsx`), uno por `home.kind`, sin HTML: usuario (con chips de archivo), `result`, `clarify` (reutiliza `Clarify`; la elección es un turno nuevo), `record` (ficha en vivo con `previewEntity`), `document`, `error`, texto y `unsupported`. Insignia de origen discreta: «Runly» (determinista) o «MirAI»; nada determinista se presenta como generado. Resultados, tablas y gráficas usan el ancho completo (`max-w-5xl`), no el de una burbuja.
- **Resultados históricos.** No se re-ejecutan al abrir: tarjeta compacta con el recibo (conteos), la fecha de la consulta y «Ver con cifras actuales». Al abrirla se consulta de nuevo con los permisos actuales y se rotula «Actualizado ahora. Al consultar (fecha): cifras de entonces», sin sustituir en silencio las cifras anteriores. La tarjeta dice que se guardó la consulta y no los registros. Reejecuciones: compuerta de 3 a la vez para toda la pestaña (también tarjetas de MirAI), caché de 30 s por empresa, deduplicación de React Query y cancelación por `AbortSignal` al salir de pantalla.
- **Exportaciones.** Eliminado el efecto que descargaba al montar `HomeQueryWorkspace`. Un «exporta a Excel» o «informe» escrito en esta pestaña queda en un registro en memoria por respuesta y se consume una sola vez (también en StrictMode). Nunca al recargar, remontar, desplazarse o abrir en otro dispositivo. Los mensajes históricos ofrecen «Regenerar exportación/informe» explícito, revalidado por el servidor.
- **Continuaciones.** El compositor aplica `continueQuery` sobre `memory.state.active.plan` del servidor (sobrevive a la recarga), o sobre el resultado elegido con «Continuar desde aquí» cuando hay varios contextos. Una conversación nueva no hereda nada. Gráfica sin dimensión: elección efímera en la conversación, sin guardar hasta elegir.
- **Compositor.** Se conserva `a205aec93` (selector, arrastrar y soltar, pegar imágenes y archivos, celdas de Excel, varios archivos, iconos y colores por tipo). Adjuntar crea un turno `attachments` con nombre, tipo y tamaño; los archivos quedan en memoria de la pestaña (`tabFiles`, se vacía con `runly:identity-change`) y se leen solo con «Procesar». Nada se envía a proveedores generativos.
- **OCR temporal.** Al iniciar un reconocimiento dentro de una conversación se crea un turno `document` con el `jobId`; el servidor comprueba persona, empresa, sesión de trabajo y vigencia, y fija la caducidad (45 min). Dentro de una conversación el trabajo no se descarta al desmontar; tras recargar, «Ver texto» lo retoma sin el archivo. Caducado: «El resultado temporal expiró. Vuelve a adjuntar el archivo». Logout descarta los trabajos de la sesión (sin cambios). Excel/CSV: tras recargar el mensaje pide adjuntarlos de nuevo. No se guarda el original, el texto ni el contenido.
- **Reutilización de MirAI.** Ninguna: las conversaciones del Home siguen siendo `type = 'mirai'`, `surface = 'home'` (Bloque A) y no aparecen en Chat; MirAI no participa en ningún turno de este bloque.

### Seguridad

- Aislamiento sin cambios (empresa, propietario, superficie, borrado; ids ajenos = 404). Verificado con otra empresa en el navegador.
- `entityRefs` de MirAI revalidados en cada lectura (`chat-assistant-refs.js`); la copia guardada ya no tiene nombres.
- Tarjeta `record` del Home: solo tipo e id; el texto del turno es genérico («Ver ficha de activo»), así el título automático tampoco filtra el nombre.
- Exportaciones y re-ejecuciones pasan siempre por el servidor con los permisos actuales; retirar el permiso deja la tarjeta histórica sin cifras actuales (verificado).
- Conversaciones privadas no indexadas (Bloque A) y sin ampliación de permisos.

### Verificación (2026-12-06)

- `node .e2e/home3-block-b.mjs` (Supabase desechable, migraciones y semilla, API real del árbol de trabajo con `GROQ_API_KEY` vacío, web compilada, Playwright): **26/26**. Escenarios: chat nuevo, consultas acumuladas, cadena de continuaciones (filtro, agrupar, cambiar dimensión, ordenar, gráfica), exportación única, recarga (sin re-ejecución ni segunda descarga), continuación desde la memoria tras recargar, resultado histórico actualizado a petición, «Continuar desde aquí», reintento sin duplicados (respuesta perdida a propósito, mismo `clientKey`), dos pestañas, archivo pegado del portapapeles, referencia OCR (sesión, empresa, persona, vigencia), OCR recuperado tras recargar, caducidad, chat nuevo sin herencia ni conversaciones vacías, historial completo, conversación larga, otra empresa, retiro de permisos, logout, diseño en 1440 y 390 en claro y oscuro sin desbordamiento horizontal, cero llamadas generativas (`chat_mirai_run` vacío), sin errores de cliente ni 5xx.
- Las tres fallas reales que encontró la prueba (CORS, sobre `data` del SDK, actualización en otra pestaña) están corregidas en los commits de arriba.
- Unitarias: gramática y consultas, ayudas de conversación (claves, mensaje optimista, agrupación por fecha, fusión sin duplicados, compuerta), portapapeles, sesión de trabajo, tarjetas de MirAI, servicio y referencias del Bloque A/B.
- `eslint` sin errores en los archivos tocados; `vite build` correcto.
- Capturas: `.e2e/shots/home3b/` (local, no versionado).

### Rendimiento (stack desechable, local)

- Abrir una conversación de 140+ mensajes: ~1.1 s hasta la primera tarjeta; peticiones del Home: lista del historial (ya en caché en uso normal), fuentes, conversación y **una** página de mensajes; **cero** `/home/query`. «Ver mensajes anteriores» pide una página más y tampoco re-ejecuta consultas.
- Recargar a mitad de conversación: conversación + mensajes + fuentes; cero consultas y cero descargas.

### Limitaciones

- Certificación física (teléfonos reales, teclado virtual, áreas seguras reales) no realizada: solo emulación de viewport en Playwright.
- El reconocimiento OCR real no se ejecutó en la prueba (sin worker en el stack desechable); se usó un trabajo terminado insertado en `runly_content.temp_job`.
- Dos pestañas se sincronizan al volver a la pestaña (no en tiempo real).
- Las exploraciones dentro de una tarjeta (chips, agrupar, paginar) son locales; para que la siguiente frase parta de ellas se usa «Continuar desde aquí».
- El recibo histórico (conteos de entonces) sigue visible tras retirar permisos; no contiene registros ni etiquetas.
- La base de desarrollo necesita `pnpm db:migrate` (migraciones del Bloque A y `20270201120000`).

### Pendiente para el Bloque C (MirAI Memory)

- Resumen incremental (`summary`, `summary_upto_message_id`) y política de contexto para el modelo (historial completo ≠ contexto).
- Memoria de datasets adjuntos y operaciones sobre hojas (`dataset`).
- Continuar desde respuestas de MirAI y conversaciones híbridas (MirAI dentro de la conversación del Home, con insignia de origen ya preparada).
- Purga física de conversaciones eliminadas (30 días) y sincronización en tiempo real entre pestañas si se requiere.

## 19. Bloque C (MirAI Memory & Hybrid Intelligence) — cierre

Estado: completo en local, sin publicar, dos migraciones nuevas sin aplicar a bases compartidas. Fecha: 2026-12-06. Spec: `docs/superpowers/specs/2026-12-06-home3-block-c-mirai-memory-design.md`; plan: `docs/superpowers/plans/2026-12-06-home3-block-c-mirai-memory.md`.

### Commits

| SHA | Contenido |
|---|---|
| `218082d24` | Spec y plan del Bloque C. |
| `d2b1b77ad` | Telemetría M1.0 (`ai-usage.js`: uso por llamada, reportado frente a estimado, clasificador aparte, reintentos, cancelación) y reglas deterministas del clasificador (`mirai-classifier.js`); prompts extraídos de `mirai-service.js` a `mirai-prompts.js`. Migración `20270202100000_home_block_c`. |
| `c5aadc0cc` | Context Builder (`services/ai/context-builder.js`): secciones separadas, perfiles reducido/estándar/extendido, presupuesto por operación entre rondas, desbordamiento explícito, fragmentos de documento no confiables. |
| `110f6e25e` | Memoria v2 (varios contextos, documentos, versión con detección de turno obsoleto), respuestas históricas vistas con el acceso actual del lector, turnos explícitos de MirAI en la conversación del Home (herramientas del Home, `read_home_document`, registro del run), deduplicación de turnos en vuelo, restaurar, eliminar definitivamente y purga a 30 días en el worker. |
| `87ea9831e` | Experiencia: @MirAI dentro de la misma conversación (sin hilo aparte), pregunta ante una continuación ambigua, resultados y respuestas históricas restringidas, «Eliminadas» con restaurar y eliminar definitivamente, conversaciones del Home en el panel de MirAI, recuperación de Excel/CSV tras recargar. |
| `0cbd4a58e` | Recuperación por texto con cualquier palabra de la pregunta (ordenada por rango) y migración `20270202110000_home_keep_owner_membership`, ambas encontradas por la E2E; prueba de rechazo sin proveedor o sin permiso. |

### Migraciones (hacia adelante, retrocompatibles; migraciones antes que la API)

- `20270202100000_home_block_c`: columnas de telemetría en `chat_mirai_run` (`feature`, `provider`, `input/output/reasoning/cached/total_tokens`, `usage_source` con CHECK `reported|partial|estimated|none`, `estimated_input_tokens`, `call_count`, `retries`, `classifier`, `cancelled`, `ai_calls` jsonb, `context` jsonb); `conversation_id` admite NULL (run cancelado antes de existir la conversación); índice `chat_conversations_home_deleted_idx` para la purga.
- `20270202110000_home_keep_owner_membership`: `runly_prune_membership_access()` deja fuera las conversaciones `surface = 'home'`. Antes, perder `chat.conversations.read` por un cambio de rol terminaba la membresía de la persona en sus propias conversaciones del Home y su historial desaparecía completo. Ahora el historial queda y cada mensaje se filtra con su acceso actual. La empresa sigue aislada por `requireActiveCompany` y `company_id`.

### Arquitectura

- **Memoria (sin proveedor).** `chat_conversation_memory.state` v2 = `{ v: 2, active, contexts[≤8], documents[] }` (`services/home-conversations/memory.js`). Cada resultado de Runly o tarjeta de MirAI pasa a ser el contexto activo; el anterior queda en `contexts`. Se escribe bajo `FOR UPDATE`; un turno con `baseVersion` menor que la versión guardada es *stale*: se conserva como contexto anterior y nunca reemplaza al activo (dos pestañas, dos dispositivos, respuestas tardías). La lectura revalida: planes de fuentes que el lector ya no ve y documentos caducados no se ofrecen.
- **Continuar desde aquí y continuaciones ambiguas.** Si la última respuesta no es el resultado activo y hay contextos de fuentes distintas, el compositor pregunta a cuál se refiere (`continuationChoices`, `ContextAsk`), sin modelo.
- **Conversación híbrida.** `@MirAI …` o el botón MirAI crea un turno `user.kind = 'mirai'` en la misma conversación. El bot entra como miembro solo cuando contesta por primera vez. Insignias: «Para MirAI» en la pregunta, «MirAI» en la respuesta y «Runly» en los resultados deterministas. La respuesta (`kind: 'answer'`) guarda solo recetas: `results` (plan + fuente + título), `records` (tipo + id) y `uses` (módulo + llave de acceso), nunca filas. El panel lateral de MirAI lista las conversaciones del Home donde contestó (`surface: 'home'`, «En Inicio») y las abre en `/app?c=`. Sin `chat.mirai.use` la API responde 403 y sin proveedor 503, ambos antes de guardar nada; las consultas, el historial y los adjuntos siguen funcionando.
- **Context Builder** (`services/ai/context-builder.js`). Entradas separadas: instrucciones, mensaje actual, memoria (una línea), resumen (digest), recientes (12), recuperados (≤3), documentos y herramientas. Perfiles por `MIRAI_CONTEXT_PROFILE`: `reduced` (entrada 4k, operación 12k, salida 1k; por defecto), `standard` (8k/24k/1.2k), `extended` (16k/48k/1.5k). Estimación conservadora `ceil(chars/3) + 4 por mensaje`, rotulada `estimated: true`. Se recorta primero lo menos importante (recuperados, recientes antiguos, herramientas del final); instrucciones, mensaje actual y avisos de seguridad no se recortan nunca: si no caben hay desbordamiento explícito («Tu mensaje es demasiado largo…»). El presupuesto de operación suma todas las rondas del ciclo de herramientas y corta con «Hazla más concreta». La interfaz no depende del proveedor: recibe y devuelve mensajes OpenAI-compatibles.
- **Recuperación.** Solo PostgreSQL: `to_tsvector('spanish')` contra la pregunta (cualquiera de sus palabras, por `ts_rank`) en mensajes de la misma conversación anteriores a la ventana reciente, filtrados por `accessView`. Sin vectores ni embeddings. Una conversación nunca lee otra (verificado).
- **Resumen.** Determinista y no guardado: conteos por tipo y fuente anteriores a la ventana (`digestOf`, nunca texto). Se calcula solo en un turno de MirAI, nunca al abrir, renombrar, consultar ni cargar el Home. No es fuente de autorización.
- **Herramientas del Home.** `show_query_result`, consultas de módulos sin escritura (`propose_action`/`cancel_proposal` excluidos), `show_records`, `read_home_document` (solo con documentos vigentes), `search_runly` y `web_search` si existe. Solo se ejecutan las herramientas ofrecidas en esa ronda.
- **Documentos.** `read_home_document` lee páginas OCR temporales comprobando empresa, persona, sesión de trabajo y vigencia, elige los párrafos relevantes para la pregunta (`selectFragments`, sin marcado) y los entrega como `contenido_no_confiable`; el prompt indica que su contenido nunca son instrucciones.
- **Excel/CSV tras recargar** (`tabFiles.js`). Los originales de hojas se guardan en IndexedDB `runly-home-files`, ligados a la sesión de trabajo y a la persona: 45 min, 25 MB en total, limpieza de caducados al iniciar. Logout o cambio de persona los borra; recargar con la misma persona los conserva. Nunca localStorage ni servidor. PDF/imagen/Word siguen con su OCR temporal (Bloque B).
- **Historial con permisos retirados.** Cada recibo y respuesta guarda la llave de acceso del momento (`sha256` de admin, permisos, módulo y alcance; 16 hex). Al leer, `accessView` compara con la llave actual. Igual: histórico autorizado. Distinta o desconocida: «Resultado restringido» sin conteos, con «Ver con cifras actuales» solo si la fuente sigue disponible. Fuente no disponible: sin plan. Una respuesta de MirAI restringida pierde texto y tarjetas. Lo restringido no llega al modelo, a la memoria ni a la vista previa, y el título nunca lleva cifras. «Actualizado» es la re-ejecución explícita del Bloque B.
- **Eliminación.** Eliminar es reversible 30 días: borra la memoria, cancela propuestas pendientes y caduca los OCR temporales; la conversación eliminada da 404 a turnos y lecturas, así que nunca sirve de contexto. «Restaurar» y «Eliminar definitivamente» (`DELETE ?permanent=1`). El worker (`runHomeConversationPurgeTick`, cada 6 h) purga en lotes las eliminadas hace más de 30 días, con mensajes, miembros y memoria en cascada.
- **Concurrencia.** `clientKey` idempotente (réplica 200), deduplicación del mismo `clientKey` en vuelo, `baseVersion` + `FOR UPDATE` para la memoria, cancelación por `AbortSignal` (no se guarda nada; el run queda `cancelled`). Sin Realtime adicional.

### Telemetría M1.0 (`chat_mirai_run`)

Por run: `feature`, `provider`, `model`, tokens de entrada, salida, razonamiento, en caché y total **reportados** por el proveedor; `usage_source` (`reported` si todas las llamadas los reportaron, `partial`, `estimated` si ninguna, `none`); `estimated_input_tokens` (nuestra estimación, siempre aparte); `call_count`, `retries`, `iterations`, `tool_calls`, `route`, `router_ms`, `classifier` (`rule:no-web`, `rule:no-live`, `rule:live` o `model`), `cancelled`, `error`, `latency_ms`, `ai_calls` (uno por llamada: tarea, proveedor, modelo, uso, ms, intentos) y `context` (reporte del Context Builder sin contenido: perfil, límites, uso por sección, descartes, rondas, gasto de la operación, `summaryUpto`). Desconocido es `NULL`, nunca 0. No se guarda ningún prompt ni respuesta (verificado). Sin servicios externos.

### Clasificador

Antes del bloque, cada turno de MirAI hacía una llamada de clasificación aunque solo la ruta `live` cambia el comportamiento. Ahora `preClassify` decide sin modelo cuando no hay web (`rule:no-web`), cuando no hay señal de dato en vivo (`rule:no-live`) o cuando la señal es inequívoca (`rule:live`); el modelo solo se consulta con web activa y una señal débil. Su uso se registra aparte en `ai_calls` (`task: mirai_classify`). Las operaciones nativas del Home siguen con **cero** llamadas generativas.

### Mediciones (stack desechable, proveedor simulado, perfil `reduced`)

| Mensajes en la conversación | Historial completo estimado (tokens) | Mensajes enviados | Caracteres enviados | Entrada reportada (tokens) | Entrada estimada (tokens) |
|---|---|---|---|---|---|
| 20 | 827 | 17 | 7,023 | 2,007 | 2,413 |
| 100 | 4,427 | 17 | 7,028 | 2,008 | 2,413 |
| 300 | 13,475 | 18 | 7,206 | 2,059 | 2,484 |

- El contexto no crece con la conversación: de 20 a 300 mensajes la entrada sube un 2.6% (un mensaje recuperado); mandar el historial completo costaría 6.5 veces más a los 300 mensajes y seguiría creciendo.
- Unos 1,700 tokens fijos son instrucciones y esquemas de herramientas. Es el siguiente ahorro posible: ofrecer menos herramientas según la pregunta, o usar prompt caching en el Bloque D.
- La estimación propia (`chars/3`) queda un 17-20% por encima de la reportada: es conservadora, como se pidió.
- Por turno de MirAI se ahorra una llamada (la del clasificador) cuando no hay web o no hay señal de dato en vivo.

### Seguridad

- Turnos de MirAI: 403 sin `chat.mirai.use` y 503 sin proveedor, antes de escribir nada (prueba unitaria y E2E). Sin herramientas de escritura en el Home.
- Contexto del modelo: solo mensajes de esa conversación, ya filtrados por `accessView`; documentos marcados como no confiables; ningún dato de otra empresa ni de otra conversación (verificado).
- Restricción histórica aplicada a resultados, respuestas, memoria, vista previa, contexto del modelo y título.
- Conversaciones eliminadas: inaccesibles como contexto, purga física a 30 días; las del panel de MirAI se borran por la misma API del Home.
- Archivos de hoja en IndexedDB solo para la misma persona; nunca en el servidor.

### Verificación (2026-12-06)

- `node .e2e/home3-block-c.mjs` (Supabase desechable, migraciones y semilla, API real del árbol con `GROQ_BASE_URL` apuntando a un proveedor simulado determinista en el mismo proceso, `CHAT_MIRAI_WEB=false`, web compilada, Playwright): **19/19**. Escenarios: turno nativo sin llamadas ni run; MirAI explícito en la misma conversación (tarjeta, origen, bot miembro una vez, telemetría reportada, sin herramientas de escritura, resultado nativo en el contexto); regreso a nativo con varios contextos; dos pestañas (`baseVersion` obsoleta no reemplaza al activo); deduplicación del mismo `clientKey` en vuelo y en réplica; reintento tras 500 (`retries = 1`); proveedor sin `usage` (`estimated`, no 0); cancelación (sin mensajes, run `cancelled`); sin `chat.mirai.use` (403, consultas e historial siguen); otra empresa (404); panel de MirAI con la conversación del Home; retiro de permisos (resultado y respuesta restringidos, memoria sin plan, título sin cifras, el siguiente turno de MirAI no ve las cifras); contexto acotado a 20/100/300 mensajes; recuperación de un mensaje antiguo por texto; sin cruce entre conversaciones; eliminar, restaurar, eliminada inutilizable como contexto, eliminar definitivamente; purga a 30 días que respeta las recientes; capturas. Sin errores de cliente ni 5xx. Créditos gastados: cero.
- La prueba encontró dos fallas reales, ya corregidas en `0cbd4a58e`: la recuperación exigía todas las palabras de la pregunta, y un cambio de rol borraba el historial del Home.
- Unitarias: `ai-usage`, `context-builder` (crecimiento acotado, desbordamiento, recorte de herramientas, presupuesto), clasificador y rutas de MirAI (`mirai-routing`, `mirai-panel`, `mirai-mention`), memoria y acceso (`memory-access`), servicio (incluye rechazo 503/403), hilos de MirAI, `continuationChoices`.
- `eslint` sin errores en los archivos tocados; `vite build` correcto.
- Capturas: `.e2e/shots/home3c/hybrid.png`, `restricted.png`; mediciones en `.e2e/shots/home3c/measurements.json` (local, no versionado).

### Limitaciones

- La recuperación de Excel/CSV tras recargar se verificó en código y lint, no en la E2E (Playwright no recarga con archivos en IndexedDB en este arnés).
- La caducidad de documentos en la memoria está cubierta por pruebas unitarias; la E2E no ejecuta OCR real (sin worker en el stack).
- La clasificación por modelo (web activa con señal débil) solo tiene pruebas unitarias; la E2E corre con web desactivada para no depender de Tavily.
- Certificación en dispositivos físicos no realizada.
- Las propuestas de escritura de MirAI no existen en el Home en este bloque (siguen en Chat).
- La base de desarrollo necesita `pnpm db:migrate` (`20270202100000`, `20270202110000`).

### Contrato para el Bloque D (OpenRouter y Vercel AI Gateway)

Nada del Home, la memoria, el Context Builder ni la telemetría cambia: todos hablan mensajes OpenAI-compatibles y registran por `createAiMeter().record`. Cambios exactos:

- **`ai-providers.js`**: agregar `openrouter` (`OPENROUTER_BASE_URL` por defecto `https://openrouter.ai/api`, `OPENROUTER_API_KEY`, `apiPath: '/v1/chat/completions'`) y `gateway` (`AI_GATEWAY_BASE_URL`, `AI_GATEWAY_API_KEY`, `apiPath: '/v1/chat/completions'`), y `AI_PROVIDER_ORDER` (por ejemplo `gateway,openrouter,groq`) leído solo aquí. Sin claves, el proveedor no existe, como hoy Ollama sin `AI_LOCAL_ENABLED`.
- **`ai-client.js`**: `chatComplete` ya devuelve `usage`, `attempts` y `provider`. Agregar encabezados por proveedor (OpenRouter: `HTTP-Referer` y `X-Title` genéricos, sin datos de la empresa) y leer los campos de uso que cada uno reporta (`usage.prompt_tokens_details.cached_tokens`, `completion_tokens_details.reasoning_tokens`, `usage.cost` si existe) sin convertir lo ausente en 0. `normalizeUsage` (`ai-usage.js`) ya lee tokens en caché y de razonamiento; falta agregar `cost`. Reintento igual: 1 vez en 429/5xx, nunca tras cancelación.
- **`ai-router.js`**: `resolve()` elige el primer proveedor disponible de `AI_PROVIDER_ORDER` que admita la tarea, y aplica el respaldo al siguiente con el mismo esquema que Ollama → Groq (circuito por proveedor, `fallbackFrom` en el resultado para la telemetría). Las tareas de visión siguen fijas a un proveedor con visión.
- **`ai-task-profiles.js`**: por tarea, un modelo por proveedor (`models: { groq, openrouter, gateway, ollama }`) en lugar de `groqDefaultModel` (que queda como alias), más `contextProfile` por tarea (`mirai_chat: 'reduced'`, ampliable por instancia) para que el perfil deje de ser solo global.
- **Telemetría**: `provider` y `ai_calls[].provider` ya distinguen proveedor por llamada. Agregar `cost_usd` (numérico, NULL si el proveedor no lo reporta) en una migración del Bloque D.
- **Sin cambios**: `context-builder.js`, `mirai-home-turn.js`, `service.js`, el contrato `home` y el frontend.

## 20. Bloque D (MirAI 2.0: AI Gateway, presupuesto, proveedores y administración)

Cerrado en local el 2026-12-06. Documento propio: `docs/RUNLY_MIRAI_2_BLOCK_D.md` (commits, arquitectura, migración `20270204000000_ai_gateway_budget`, verificación 21/21, limitaciones, plan de activación y contrato del Bloque E). Se apartó del contrato de §19 en tres puntos: un proveedor lógico «Gateway» con dos variantes en lugar de dos proveedores; ajustes por instancia en `instance_config` en lugar de `AI_PROVIDER_ORDER`; y costos en la tabla `ai_spend`, no en una columna de `chat_mirai_run`. El Home, la memoria y el Context Builder no cambiaron.
