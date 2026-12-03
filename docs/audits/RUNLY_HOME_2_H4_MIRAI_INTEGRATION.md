# Runly Home 2.0 — H4 MirAI en el compositor

Fecha: 2026-12-03. Rama `main`, commit local sin push ni despliegue.

## 1. Objetivo

Integrar MirAI en el compositor del Home sin crear un segundo asistente. Se reutilizan
las conversaciones, el proveedor, las herramientas, las propuestas con confirmación
y los permisos que ya existen.

## 2. Auditoría previa

| Pieza | Estado encontrado | Decisión |
| --- | --- | --- |
| Conversación | Cada usuario tiene sus «hilos» MirAI (`chat_conversations` de tipo `mirai`, `mirai-threads-service.js`). El panel lateral los lista (`useMiraiThreads`) y pinta uno con `MiraiSidebarThread` | El Home usa los mismos hilos y el mismo componente. No hay historial paralelo |
| Envío | `POST /chat/conversations/:id/messages` guarda el mensaje y lanza `handleUserMessage` en segundo plano. La respuesta llega por realtime como un mensaje más | Sin cambios |
| Proveedor | `ai-router.js` y `ai-client.js`: Groq u Ollama según la tarea, con *fallback* y circuito. `chatComplete` hace una petición **completa**, sin SSE | Sin migración de proveedor |
| Bucle | `runMiraiToolLoop`: hasta 6 rondas de modelo y herramientas por turno, con un clasificador previo (`mirai_classify`) | Sin cambios de comportamiento |
| Streaming | No existe. El modelo solo produce el texto final después de las rondas de herramientas, el *fallback* local de Ollama no comparte formato de *stream* y la respuesta llega por realtime como un mensaje entero | **No se implementa ni se simula** (ver §5) |
| Cancelación | No existía. Cada llamada solo tenía su propio `AbortController` para el *timeout* | **Se implementa** de punta a punta (ver §5) |
| Seguridad | El prompt de sistema ya trata los datos recuperados como «información, no instrucciones» (lo prueba `mirai-service.test.js`). Las escrituras son propuestas que se confirman en una tarjeta (`mirai-proposal-*`). El backend comprueba los permisos en cada herramienta | Se reutiliza tal cual |

## 3. Experiencia

### Activación

Hay tres formas de entrar al modo MirAI:

- el botón MirAI del compositor (en móvil, el icono dentro de la cápsula del dock);
- elegir «MirAI» o «Preguntar a MirAI» en los resultados;
- escribir `@MirAI ` al principio del texto. Esta forma se convierte en un chip que se puede quitar.

La palabra MirAI en otra posición es texto normal (se prueba con «busca mirai en
chat»). Activar el modo no hace ninguna petición: ni al modelo ni para crear un hilo.

### Transformación visual

- La lupa cambia por el icono de MirAI y aparece el chip «MirAI ×».
- La superficie toma el tinte del asistente (`.fluid-composer-mirai`: línea fina y un brillo tenue, estático).
- El placeholder pasa a «Pregunta a MirAI...» y el botón de acción es enviar (flecha).
- El modo se anuncia a lectores de pantalla (`aria-description`).
- La pantalla no se vuelve morada y no hay animaciones en reposo.

### Salir del modo

Escape, Backspace con el campo vacío o la × del chip. El texto escrito se conserva.

### Conversación en el Home

Al enviar:

1. se crea uno de los hilos MirAI del usuario (`POST /chat/mirai/threads`, solo SQL);
2. el saludo y los accesos ceden su lugar a `HomeMiraiConversation`, que contiene el mismo `MiraiSidebarThread` del panel (burbujas, adjuntos, tarjetas de propuesta, referencias a registros);
3. la pregunta se envía por el camino normal del hilo, con la prop `autoSend`.

Para seguir conversando se usa el compositor del propio hilo; en el teléfono, el dock
deja solo el selector de vistas y los botones flotantes se apartan. «Inicio» vuelve al
Home normal y el hilo queda en el historial. «Abrir en el panel» continúa el mismo hilo
desde el panel lateral en cualquier módulo, porque el hilo pasa a ser el activo del
panel (`mirai.sidebar.thread`).

### Sin Groq

Si `GET /chat/mirai/status` da `available:false`, no hay botón MirAI, `@MirAI` sigue
siendo texto y la búsqueda funciona igual (se verificó simulando ese estado).

## 4. Cambios

Backend:

- **`services/ai/ai-client.js`:** nuevo parámetro opcional `signal`. Si se aborta, corta el `fetch` en curso, no reintenta y lanza `AiClientError` 499.
- **`services/ai/ai-router.js`:** pasa `signal` al cliente. Un turno cancelado no cuenta como fallo local: no abre el circuito ni recurre a Groq.
- **`routes/chat/mirai-tool-loop.js`:** comprueba `signal` antes de cada ronda de modelo y antes de cada herramienta.
- **`routes/chat/mirai-service.js`:**
  - cada turno directo pendiente tiene un `AbortController`, guardado en un `Set` por conversación;
  - `cancelTurn(conversationId)` los aborta;
  - el clasificador, la espera en cola, el bucle y la ruta web respetan la señal;
  - un turno cancelado deja la nota «Detuviste la respuesta…», descarta una propuesta preparada a medias y queda auditado con `error = "cancelled"`.
- **`routes/chat/mirai-routes.js`:** `POST /chat/mirai/threads/:id/cancel`, con `chat.mirai.use` y pertenencia a la conversación (404 si no).

SDK: `chat.mirai.cancelTurn(id, token)`.

Frontend:

- **`MiraiSidebarThread.jsx`** (compartido con el panel lateral):
  - botón «Detener respuesta» mientras MirAI piensa;
  - prop `autoSend`;
  - el desplazamiento automático mueve solo la lista; antes, `scrollIntoView` también movía la página contenedora;
  - el indicador «escribiendo» se calcula a partir del mensaje enviado, para que una nota de bienvenida tardía en un hilo nuevo no lo apague, y se muestra desde el primer fotograma de una pregunta traspasada.
- **`HomeComposer.jsx`:** modo MirAI.
- **`HomeMiraiConversation.jsx`:** contenedor de la conversación, cargado de forma diferida.
- **`WorkspaceHome.jsx` y `HomeInicioView.jsx`:** estado de la conversación.

## 5. Streaming y cancelación

**Streaming: no viable sin cambiar la arquitectura, y no se simula.** La respuesta se
genera al final de un bucle de herramientas de varias rondas. El transporte es una
petición completa al proveedor y realtime entrega mensajes enteros. Para un streaming
real harían falta tres cosas: SSE en `ai-client` (y en el *fallback* de Ollama), solo
en la última ronda; un canal de fragmentos (SSE o realtime *broadcast*) desde la API
hasta el cliente; y mensajes provisionales en el hilo. Queda como trabajo futuro
autorizable. En su lugar, el estado «pensando» aparece de inmediato (1,8 s desde
Enviar, el mismo instante en que aparece la conversación).

**Cancelación: real hasta el proveedor.**

1. «Detener» llama a `/cancel`.
2. El `AbortController` del turno aborta el `fetch` HTTP en curso hacia Groq u Ollama.
3. No se ejecutan más rondas ni herramientas, y el *timeout* y los reintentos quedan anulados.

Consumo tras cancelar: abortar la petición deja de esperar la respuesta, pero un
proveedor sin streaming puede seguir generando y facturar los tokens de esa llamada
concreta. Ninguna llamada posterior del turno se hace. Una herramienta que ya está
ejecutándose termina (son lecturas o propuestas sin efecto), pero su resultado se
descarta y la propuesta no se adjunta. El panel privado de mensajes enfocados
(`/chat/mirai/panel/*`, petición síncrona) no tiene «Detener» en esta fase.

## 6. Mediciones (MirAI real, empresa de pruebas, API local contra BD remota)

| Métrica | Valor |
| --- | --- |
| Enviar → conversación visible (crear hilo) | 1827 ms |
| Enviar → estado «pensando» (TTFR visual) | 1833 ms |
| Enviar → mensaje guardado | 3364 ms |
| Enviar → respuesta en pantalla (TTFT = total, sin streaming) | 5410 ms |
| Proveedor: clasificador / turno completo (`chat_mirai_run`) | 450 ms / 1595 ms |
| Detener → confirmación del backend | 762 ms |
| Detener → nota en el hilo | 1582 ms |
| Turno cancelado (auditoría) | `error = "cancelled"`, 0 iteraciones |
| Errores de página | 0 |

La mayor parte del tiempo total es la latencia de la BD remota, de unos 84 ms por
consulta: crear el hilo, cargar mensajes, guardar y la ida y vuelta de realtime. El
proveedor tardó unos 2 s. Durante la espera la UI no se bloquea: los mensajes llegan
por realtime y el compositor del hilo sigue disponible.

Arranque del Home (medianas de 5 ejecuciones, `home-measure.mjs`; perfiles: desktop
y mid con CPU ×4 y red lenta):

| Métrica | desktop | mid |
| --- | --- | --- |
| LCP | 4852 ms | 24528 ms |
| TBT | 1 | 750 |
| CLS | 0 | 0 |
| Solicitudes | 557 | 555 |
| JS | 1688 KB | 1688 KB |
| Llamadas a la API | 26 | 26 |

Frente a H3.1: +5 KB de JS (chunk del Home de 37,7 a 41,0 KB), más unos 5 archivos
estáticos por la división en chunks, y las mismas 26 llamadas a la API. La conversación
se carga en un chunk diferido de 2 KB, porque el hilo ya está en el bundle del panel
lateral.

## 7. Pruebas

| Prueba | Resultado |
| --- | --- |
| `routes/chat/__tests__/mirai-cancel.test.js` (nuevo): aborta el `fetch` en curso, un solo intento, nota y auditoría `cancelled`; `cancelTurn` en reposo no hace nada | 2/2 |
| `routes/chat/__tests__/*` + `services/ai/__tests__/*` | 458/458 |
| `home-mirai.mjs` (nuevo, navegador, MirAI real) | 20/20 |
| `home-intents.mjs` (la comprobación del borrador MirAI acepta el modo del compositor en el Home) | 35/35 |
| `home-validate.mjs` | 13/13 |
| `home-context.mjs` | 17/18 (índice OCR vacío, ver H3.1 §7) |
| lint de los archivos tocados | limpio |

Evidencia en `docs/audits/home2/h4/`: capturas del modo en 1440 y 390 claro/oscuro,
«pensando», respuesta, respuesta en el teléfono y turno detenido, más
`h4-mirai.webm` (1,4 MB) y los informes JSON.

## 8. Seguridad

- No se añadió ninguna herramienta, ruta de datos ni permiso nuevo. Las acciones siguen siendo propuestas con tarjeta (operación, registros, empresa, consecuencias) que el usuario confirma. Nada se ejecuta por texto generado.
- `/cancel` exige `chat.mirai.use`, pertenecer a la conversación y un UUID válido. Solo aborta turnos de esa conversación.
- El Home no manda al proveedor documentos, mensajes ni archivos que no enviaría ya el panel. El contexto de página es el mismo (`buildMiraiPageContext`).

## 9. Riesgos, límites y pendientes

- **Límite:** sin streaming (§5).
- **Límite:** la cancelación vive en memoria del proceso. Con varias réplicas de la API, «Detener» solo alcanza la réplica que ejecuta el turno; hoy hay una.
- **Riesgo de tamaño:** `mirai-service.js` llega a 1000 líneas, el límite blando. La siguiente extracción natural es el bloque del panel privado.
- **Problema anterior, visible ahora en el Home:** las tablas Markdown de las respuestas se muestran como texto plano (`renderRichText`).
- **Pendiente:** teclado real del teléfono con el compositor del hilo, y lector de pantalla.
- **Datos de prueba:** cada ejecución de `home-mirai.mjs` crea dos hilos MirAI en la empresa de pruebas, como si los creara una persona. Quedan en el historial de ese usuario y se pueden borrar desde el panel.

## 10. Clasificación

**APTO CON CONDICIONES.** El modo y la conversación integrada funcionan con MirAI real
y la cancelación llega hasta el proveedor, sin peticiones al activar y con el Home
intacto sin Groq. Las condiciones: streaming real como trabajo futuro autorizable y QA
en un teléfono físico.

## 11. Commit

`feat(home): H4 MirAI in the composer (mode, integrated conversation, stop)`, en este cambio.
