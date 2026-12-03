# Runly Home 2.0 — H2: motor determinista de intenciones

Fecha: 2026-12-02. Rama: `main` (commit local, sin push ni despliegue).
Alcance: H2 del plan de `RUNLY_HOME_2_F0_AUDIT.md` §7. No incluye H3 (OCR, no leídos con lista, acciones de personas) ni H4-H7.

## 1. Resumen

La Home y Ctrl+K comparten un solo motor (`useCommandEngine`). H2 le añade una capa determinista, sin modelos ni embeddings, en `apps/desktop/src/lib/universal/`:

| Pieza | Archivo | Qué hace |
| --- | --- | --- |
| Coincidencia de texto | `textMatch.js` | Normaliza acentos y mayúsculas, quita palabras vacías («mis», «de»...), raíz simétrica de plurales, prefijos parciales y Damerau-Levenshtein acotado (1 error desde 4 letras, 2 desde 8). |
| Intenciones | `intents.js` | Registro cerrado de 14 intenciones, cada una con módulo de origen, verbos, términos y una acción de tipo fijo. `resolveIntents` puntúa por cobertura; `draftActions` y `classifyQuery` (correo, teléfono, placa, folio, serie). |
| Comandos y menciones | `commands.js` | `/nota`, `/tarea`, `/reunion`, `/chat`, `/activo`, `/archivo`, `/calendario` con alias y categoría; `parseModuleMention` y `mentionSuggestions` para `@`. |
| Secciones y plan de búsqueda | `universalItems.js` | Convierte lo anterior en secciones de la paleta y decide qué pide `GET /search` (`text`, `moduleKey`, `sources`, `skip`). |
| Ejecución | `performIntent.js` | Ejecuta solo acciones conocidas: ruta fija de un módulo instalado, acción rápida registrada, editor real prellenado o abrir MirAI sin enviar. |

Ningún texto escrito se convierte en ruta, código, SQL ni petición HTTP arbitraria: las rutas salen de la navegación del manifiesto (`moduleLaunchTarget`) o de una ruta fija declarada en la intención.

## 2. Comportamiento

### 2.1 Frases (sin prefijo)

Las intenciones solo aparecen si su módulo está instalado y autorizado (`availableModules`, ya filtrado por permisos). Siempre muestran el módulo de origen en el subtítulo. Nada navega mientras se escribe: la persona elige con Enter, clic o toque.

| Frase | Primer resultado | Módulo |
| --- | --- | --- |
| Mis mensajes / Mis chats / Mensages / Abrir conversaciones | Abrir mensajes | Chat |
| Mis tareas / Tareas pendientes | Ver mis tareas | Proyectos |
| Crear nota / Nueva nota | Crear nota | Notas |
| Buscar equipo | Buscar en Inventario | Inventario |
| Consultar inventario | Consultar inventario | Inventario |
| Agendar reunión | Programar reunión | Chat |
| Ver calendario | Ver calendario | Calendario |
| mensajes sin leer | Mensajes sin leer (abre el inbox; la lista llega en H3) | Chat |

Reglas: un verbo de creación nunca resuelve a una intención de «abrir» y al revés; las intenciones de búsqueda exigen verbo («buscar equipo cisco» busca «cisco» solo en Inventario).

### 2.2 Comandos `/`

`/` muestra la lista de comandos (categorías «Crear» e «Ir a») y debajo los módulos, como antes. Prefijo parcial («/tar»), alias («/junta», «/mensajes») y un error de tecleo desde 4 letras. Los comandos que aceptan texto lo conservan: `/nota comprar tóner` ofrece «Crear nota «comprar tóner»».

Contrato extensible para H6: cada comando es `{ name, aliases, category, intentId, takesText, hint }` y apunta a una intención; la acción sigue siendo uno de los tipos cerrados.

### 2.3 Menciones `@`

- `@inv` sugiere «Buscar en Inventario». Al elegirlo aparece un chip «Inventario» antes del cursor. La búsqueda viaja con `module=runly.inventory`. El chip se quita con su X, con Retroceso en el campo vacío, con Escape (si el campo está vacío) o con «Buscar en todos los módulos».
- `@Inventario Cisco` busca «Cisco» solo en Inventario sin necesidad de fijar el chip.
- `@ana` pide solo los proveedores de personas (`sources=contacts,users,employees`).
- `@MirAI` está reservado: abre el panel existente de MirAI y no envía nada.

### 2.4 Texto libre a borrador

Una frase de 3 o más palabras sin intención exacta ofrece una sección «Convertir en», con una opción por módulo disponible:

- **Crear nota «...»**: abre el bloc rápido real (`openWithDraft`). La nota se crea con ese título al elegir la opción, que es la acción explícita, nunca mientras se escribe.
- **Crear tarea «...»**: navega a Proyectos con `?open=new-task&title=...`. Abre el `TaskFormModal` real con el título prellenado. No guarda hasta que la persona pulsa Crear. Sin proyectos, muestra un aviso.
- **Preguntar a MirAI**: abre el panel con el texto en el compositor (`openMiraiSidebar(text)`), sin enviarlo.

### 2.5 Optimización de la búsqueda

Antes, cada pulsación de 2 o más caracteres consultaba a todos los proveedores permitidos (más de 20). Ahora:

| Caso | Petición |
| --- | --- |
| Frase de comando exacta de 2 o más palabras («mis mensajes», «crear nota») | ninguna |
| Modo `/` | ninguna (local) |
| «buscar equipo cisco», chip o `@Módulo texto` | `q=cisco&module=runly.inventory` (un módulo) |
| `@persona`, correo o teléfono | `sources=contacts,users,employees` (tres proveedores) |
| Resto | igual que antes |

`GET /search` acepta `sources` (lista separada por comas, validada con `^[a-z0-9._-]{1,60}$` y con un máximo de 20). El parámetro solo estrecha la búsqueda: se intersecta con los permisos y nunca los amplía (`run-search.js`, prueba `search-run-sources.test.js`). Una palabra sola como «notas» sigue consultando registros.

## 3. Archivos tocados

- Nuevos: `apps/desktop/src/lib/universal/{textMatch,intents,commands,universalItems,performIntent}.js`, `apps/desktop/src/components/ScopeChip.jsx`, `apps/desktop/src/lib/__tests__/universalIntents.test.js`, `apps/api/src/services/__tests__/search-run-sources.test.js`, `docs/audits/home2/scripts/home-intents.mjs`, `docs/audits/home2/h2/`.
- Modificados:
  - motor: `useCommandEngine.js` (plan, chip, ejecución), `useCommandSearch.js` (`sources`), `commandQuery.js` (etiquetas «Comandos» y «Menciones»), `commandPalette.js` (exporta `moduleLaunchTarget`);
  - pantallas: `CommandPalette.jsx` y `HomeComposer.jsx` (chip y Retroceso);
  - notas: `quickNoteStore.js` (`openWithDraft`, no persistido) y `useQuickNotes.js` (`createNote(title)`);
  - Proyectos: `ProjectsScreen.jsx` (`?open=new-task&title=`) y `TaskFormModal.jsx` (`defaultTitle`);
  - MirAI: `miraiPageContext.js` (`openMiraiSidebar(draft)` y `takeMiraiDraft`) y `MiraiSidebarThread.jsx` (prellenado);
  - API y SDK: `search-routes.js` y `run-search.js` (`sources`), y en `packages/sdk/src/index.js` solo el hunk de `search.global`.

## 4. Verificación

| Prueba | Resultado |
| --- | --- |
| `node --test apps/desktop/src/lib/__tests__/*.test.js` | 200/200 (incluye 12 de `universalIntents.test.js`) |
| `node --test apps/api/src/services/__tests__/search-run-sources.test.js` | 3/3 |
| `pnpm lint` | limpio |
| p95 de clasificación local (resolver, comandos, clasificación y borradores; 400 iteraciones, Node) | muy por debajo de 50 ms; la prueba falla si lo supera |
| `home-intents.mjs` en navegador real (Chromium, build de producción de este árbol servido en 4185 contra la API local) | 35/35, 0 errores de consola |
| Tecla a fila en pantalla (12 frases) | p50 12 ms, p95 34 ms |
| Peticiones a IA durante toda la ejecución (Groq, OpenAI, Anthropic, Tavily, mensajes a conversaciones, turno del panel MirAI, TTS) | 0 |
| Anchos 320, 390 (oscuro), 768, 1440, 1920 (oscuro) | sin desbordamiento horizontal |

Evidencia en `docs/audits/home2/h2/`:

- `intents-report.json`;
- capturas `intent-phrase`, `slash-commands`, `mention-chip`, `drafts*`, `chip-*`, `task-draft`, `mirai-open`, `mirai-draft` y `ctrlk-intent`;
- grabación `h2-intents.webm`.

Los anchos de teléfono son emulación de Playwright; no hay prueba en un dispositivo físico.

## 5. Observaciones y límites

- **Hilo de MirAI.** Abrir el panel existente (desde `@MirAI`, desde la pestaña lateral o desde cualquier botón) hace que el propio panel se asegure de tener su conversación: `POST /chat/mirai/threads`. Esa llamada es SQL idempotente (`onlyIfNone`) y no llama al modelo. Se vio en la primera corrida, cuando el usuario de prueba aún no tenía hilo, y en la segunda ya no apareció. Lo que sí llega al modelo, enviar un mensaje, no ocurrió.
- **«Mensajes sin leer».** En H2 abre el inbox. La lista de conversaciones con no leídos, que lee la caché de Chat, es parte de H3.
- **Intenciones del núcleo.** Son 14 y cubren Chat, Notas, Proyectos, Inventario, Calendario, Archivos y Contactos. Los módulos personalizados entrarán con el contrato de H6.
- **Servidor de desarrollo.** El Vite de desarrollo (5173) tenía en caché un fallo de resolución de archivos nuevos de `@runly/ui` de otra sesión (`WindowedCollection.jsx`). No se tocaron esos archivos ni se reinició el servidor. La verificación se hizo con un build de producción de este árbol.
