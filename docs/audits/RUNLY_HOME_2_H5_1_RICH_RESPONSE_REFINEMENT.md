# Runly Home 2.0 — H5.1 Respuestas enriquecidas de MirAI y refinamiento

Fecha: 2026-12-03. Rama `main`, commits locales, sin push ni despliegue.

## 1. Qué se hizo

| Tema | Resultado |
| --- | --- |
| Tablas y encabezados en respuestas de MirAI | **Hecho.** Un solo renderizador para el Home, el panel lateral y el chat completo |
| Seguridad del contenido del modelo | **Hecho** en el renderizador (ver §3); pruebas de contenido hostil en navegador |
| Solape del botón de Chat con la × de Pulse a 320 px | **Hecho** con una regla de capas, sin subir z-index (§4) |
| Cambio de empresa con una conversación MirAI abierta en el Home | **Hecho**: la conversación se cierra (§6) |
| Contrato de respuestas estructuradas | **Documentado, no implementado** (§5) |
| Eventos de ejecución y streaming | **Documentado, no implementado** (§7) |
| Controles de conversación | **Auditados**; no se añadió ninguno sin implementación real (§8) |
| `mirai-service.js` | **Sin cambios** (1000 líneas; no se le añadió ninguna responsabilidad) |
| Refinamiento visual de cristal, dock y carruseles | **No se repitió una pasada visual completa** (§9) |

## 2. Renderizador compartido

Auditoría: el chat usa `renderRichText` (listas, citas, código, enlaces, `*negritas*` estilo WhatsApp y chips de registro `#[tipo:id:Nombre]`) pero no tablas ni encabezados. El repositorio ya tenía `MarkdownViewer` (`react-markdown` + `remark-gfm`, Ayuda, LMS, Contactos), que sí soporta tablas con desplazamiento horizontal.

No se creó un tercer renderizador. `MiraiRichBody` (`runly.chat/components`) reparte el texto:

- Tablas GFM (con fila separadora) y líneas `#`/`##`: `MarkdownViewer` en modo `untrusted`.
- Todo lo demás: `renderRichText`, de modo que los chips de registro, las listas, el código y el resto se ven exactamente como antes.
- Una tabla dentro de un bloque de código sigue siendo código. Una línea con barras sin fila separadora es texto.
- Un chip de registro dentro de una celda de tabla se muestra como el mismo chip del chat.

Se usa en `MiraiSidebarThread` (Home y panel), `MirAIPanel` y la burbuja recibida de MirAI en `ChatMessageBubble`. Los mensajes de la persona no cambian.

Lo que no se soporta todavía en prosa fuera de tablas: negritas con `**`, enlaces `[texto](url)` y separadores `---` siguen el comportamiento previo del chat (las URL sueltas sí son enlaces). Es una decisión consciente para no perder los chips de registro; cambiarla exige un pase único de todo el texto por Markdown con extensión para chips.

## 3. Seguridad del contenido generado

`MarkdownViewer` en modo `untrusted`:

- No interpreta HTML (no hay `rehype-raw`): `<script>`, `<img onerror>` o iframes quedan como texto.
- Las imágenes Markdown no se cargan (se muestra su texto alternativo): no hay píxeles de rastreo ni exfiltración por URL.
- Solo son enlaces `http(s)://` y `mailto:`, con `rel="noopener noreferrer nofollow ugc"` y pestaña nueva. `javascript:`, `data:` y rutas relativas se muestran como texto.
- Un enlace del modelo nunca es una acción autorizada: no navega dentro de Runly. Los registros solo se abren con los chips existentes, cuya resolución (`useEntityUrl`) y permisos los comprueba el servidor al hacer clic.
- No hay CSS ni componentes generados por el modelo.

Prueba en navegador (390 px, mensajes simulados, sin gastar Groq): tabla de 3 columnas con desplazamiento propio y sin desbordamiento de la página; `window.__xss` sin definir; cero `<script>`; cero imágenes externas; cero enlaces `javascript:`; el enlace `https://example.com` sí es enlace. Prueba unitaria del reparto en `miraiRichBody.test.js` (3/3).

Pendiente: una prueba unitaria del `MarkdownViewer` con `react-dom/server` (el empaquetador de la sesión no pudo ejecutarse); la comprobación es en navegador.

## 4. Capas y solapes

Regla: ningún control de pantalla se esconde bajo un lanzador flotante, y los lanzadores se apartan con el contrato de `shellLayout` (no con z-index):

- `bottomReserve` (ya existía): el dock del Home eleva el borde inferior de los lanzadores.
- `floatingSuspended` (ya existía): resultados de pantalla completa en teléfono.
- **Nuevo `floatingEdge`**: el lado donde está acoplada la burbuja de Chat. Pulse, en anchos de teléfono (`max-sm`), coloca la × de descartar en el lado opuesto.

Verificado a 320 × 640: la × está a la izquierda y es el elemento superior en su punto central (`elementFromPoint`). El botón de MirAI lateral ya cede en el Home (`miraiInScreen`).

Sin auditar con dispositivo: teclado virtual real y safe areas de un iPhone.

## 5. Respuestas estructuradas (diseño; no implementado)

Hallazgo: el bucle de herramientas (`mirai-tool-loop.js`) entrega los resultados de las herramientas **al modelo**, que redacta el texto final; el mensaje guardado solo contiene texto, el id de propuesta (`metadata.miraiProposalId`) y tokens de registro. No hay un canal de datos estructurados hacia el cliente, por eso no se simuló una tabla o un indicador.

Contrato propuesto (v1, para una fase propia de MirAI):

```json
{ "version": 1, "blocks": [
  { "type": "text", "text": "..." },
  { "type": "table", "columns": [{ "key": "a", "label": "Activo" }], "rows": [{ "a": { "entity": "inventory_item", "id": "uuid", "name": "LAP-01" } }] },
  { "type": "record", "entity": "inventory_item", "id": "uuid", "name": "LAP-01" },
  { "type": "metric", "label": "Activos en baja", "value": 12, "source": "tool:inventory.count" },
  { "type": "proposal", "proposalId": "uuid" }
] }
```

Reglas: guardado en `metadata.blocks` del mensaje por el servidor a partir de resultados reales de herramientas (no por el modelo); validado con Zod al guardar y de nuevo al pintar; tipos cerrados y componentes de Runly; referencias solo `entity + id` (la ruta la resuelve `useEntityUrl`); las acciones siguen siendo propuestas con la confirmación existente; sin llamadas extra a Groq. Las gráficas y tarjetas quedan para una versión 2 del contrato.

## 6. Cambio de empresa y cierre de sesión

- Cambio de empresa con una conversación MirAI en el Home: la conversación se cierra de inmediato y no se pinta nada de la anterior (`WorkspaceHome`). Verificado de forma indirecta: `home-validate.mjs` (13/13) cubre el cambio de empresa con una búsqueda en curso; no hay prueba automática con una conversación abierta.
- Limitación: el turno de MirAI que ya estaba en curso en la empresa anterior **no se cancela** al cambiar (la petición `/cancel` viaja con la empresa activa nueva y devolvería 404). Termina y queda guardado en el hilo de la empresa anterior. Cancelarlo requiere que el SDK admita fijar la empresa de la petición.
- Cierre de sesión: la pantalla se desmonta y ya no hay token para cancelar. El turno termina en el servidor.

## 7. Eventos de ejecución y streaming

Auditoría repetida: no hay SSE en `ai-client`; el bucle hace hasta 6 rondas con peticiones completas; el cliente recibe mensajes enteros por realtime. Los eventos `request.started`, `tool.started`, `tool.completed`, `response.started`, `proposal.created`, `request.completed/cancelled/failed` se pueden emitir **sin streaming** de texto desde el bucle (hay un punto natural antes y después de cada herramienta) por el canal de realtime, con etiquetas fijas ("Consultando inventario...") derivadas del nombre de la herramienta. No se implementó en esta fase porque exige: un tipo de mensaje efímero en realtime, su limpieza al terminar o cancelar, y evitar que un evento de otra empresa o conversación se pinte; es una unidad independiente (spec propia) que no bloquea el Home. `response.delta` exige SSE en el cliente de proveedores, incluido el respaldo de Ollama.

Se conserva la cancelación real de H4.

## 8. Controles de conversación

| Control | Estado |
| --- | --- |
| Detener respuesta | Existe (H4), con cancelación hasta el proveedor |
| Nueva conversación / continuar | Existen (hilos de MirAI; «Inicio» deja el hilo en el historial) |
| Abrir en el panel lateral | Existe; es el mismo hilo |
| Copiar respuesta | Existe en el menú del mensaje del chat completo (`messageActions.jsx`); no hay botón en la burbuja del Home y del panel |
| Reintentar | **No existe**; no se añadió |
| Recuperar texto tras un error | **Hecho**: si el envío falla, el texto vuelve al campo (sin pisar lo escrito después). Sin prueba automática |

## 9. Visual

No se hizo una nueva pasada de cristal, desenfoque inferior ni transiciones: el trabajo de H3.1 queda intacto y los cambios de esta fase son locales (tabla dentro de la burbuja, posición de la ×). La evidencia visual nueva es la tabla a 390 px y Pulse a 320 px (`.e2e/shots`, no versionadas).

## 10. Pruebas

| Prueba | Resultado |
| --- | --- |
| `miraiRichBody.test.js` | 3/3 |
| `pulse.test.js` (+ tarjetas de módulo) | pasa |
| Navegador: tabla, chip en celda, XSS, 390 px | pasa (comprobación ad hoc, no versionada) |
| Navegador: Pulse a 320 px, × libre | pasa |

## 11. Commits

`aa6426116` (renderizador), `1aed260c7` (solape), `2b759f478` (chips en tablas y cierre al cambiar de empresa).
