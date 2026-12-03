# Runly Home 2.0 — H6 Extensibilidad declarativa con RME3

Fecha: 2026-12-03. Rama `main`, commit `3625743c2` local, sin push, sin publicar paquetes.

## 1. Auditoría del contrato existente

| Pieza | Hallazgo | Decisión |
| --- | --- | --- |
| Manifiestos | `defineRunlyModule` valida el manifiesto (`validateManifest`); ya hay bloques declarativos con validadores propios (`homeWidgets`, `documentKinds`, `notificationEvents`, `schedules`, `consumes`, `ai.publicLookup`) en `packages/module-engine` | Un bloque nuevo `homeSearch` con el mismo patrón; no se tocó el formato de los demás |
| Capas | El Constructor y el ZIP pasan por `packages/module-compiler` (`definition.js` → `templates/manifest.js`) | El compilador acepta `homeSearch` y `homeWidgets[].pulse` y los valida con el mismo validador del motor |
| Frontend | `/runtime/modules` en modo `slim` solo omite `blueprints, permissions, acl, views, models, connections`; `module.manifest` llega completo al cliente. `availableModules` ya está filtrado por instalación, activación y permisos | La contribución se lee de `module.manifest.homeSearch` de los módulos disponibles |
| Registro de intenciones | 14 intenciones cerradas y comandos fijos en `lib/universal` (H2) con la nota de extensión de H6 | Se fusionan con las del módulo; no se reconstruyó el motor |
| Búsqueda federada | Los modelos de módulos del Constructor ya tienen proveedor (`custom-module-providers.js`): permiso `<modelo>.read`, empresa, módulos activos, caché de 1 min | Sin segundo motor. Se añadió una lista negra de nombres de credenciales a los campos buscables |
| Pulse | Tarjetas calculadas por `lib/pulse.js` a partir de cachés compartidas (H5); los widgets `count` de módulos ya tienen endpoint con permiso (`GET /home-widgets/...`) | Un widget `count` puede declarar `pulse`; reutiliza ese endpoint y su caché |
| Developer Hub / MCP / plugins | Leen `docs/developers/*.md` (copia generada) | Documentación actualizada y `developer-docs.json` regenerado. **Sin cambios en otros repositorios** (ver §7) |

## 2. Contrato `homeSearch`

Definido en `packages/module-engine/src/manifest-home-search.js` (exportado por `@runly/module-engine/browser`):

```
homeSearch: {
  intents:  [{ id, title, subtitle?, icon?, create?, verbs?, terms, action: { type: 'open'|'scope', path? } }],
  commands: [{ name, aliases?, category: 'Crear'|'Ir a', intentId, hint? }],
}
```

Límites: 8 intenciones, 6 comandos, 8 términos, 8 verbos, 4 alias, 60 caracteres de título, 80 de pista. Cualquier otra clave se rechaza. `action` solo admite `type` y `path`.

Lo que **no** existe por diseño: JavaScript, SQL, HTTP, URL, rutas libres, acciones de otro módulo, acciones `quick`, `draft-*`, `message-user` ni `mirai`. Ejecutar una intención solo abre el módulo (o una ruta de su propia navegación) o limita la búsqueda a él.

Dos validaciones del mismo código:

1. **Instalación** (`validateManifest`): errores explícitos; el manifiesto no se instala. En el Constructor, el compilador devuelve `HOME_SEARCH_INVALID`.
2. **Ejecución** (`sanitizeHomeSearch`, en el navegador): descarta lo inválido, descarta rutas `open` que no estén en la navegación real del módulo y retira comandos con nombres ya ocupados. Un manifiesto desactualizado o alterado no amplía lo que el input puede hacer.

### Comandos: espacios de nombres y colisiones

- Reservados: comandos de la plataforma (`nota`, `tarea`, `reunion`, `activo`, `chat`, `archivo`, `calendario`), MirAI (`mirai`, `mira`, `ia`, `ai`, `asistente`) y áreas del sistema (`ayuda`, `ajustes`, `admin`, `usuarios`, `permisos`, `empresa`, `login`...).
- Una colisión entre módulos la gana el de clave menor; el otro pierde ese comando (y sus alias) en silencio, nunca lo sustituye. Los identificadores de intención quedan con espacio de nombres `<moduleKey>:<id>`.
- Localización: los textos son los del módulo (español); no hay traducción automática.
- Compatibilidad de versiones: el bloque es opcional y aditivo; un módulo sin él no cambia. Un cliente anterior lo ignora.

## 3. Búsqueda federada

- Sin cambios de motor. Las intenciones `scope` hacen que el plan de búsqueda del Home y de Ctrl+K limite la consulta (`moduleKey`) al módulo; los resultados siguen viniendo de `GET /search`, con el permiso y la empresa que ya valida el servidor.
- Nuevo: `searchableColumns` descarta campos de texto cuyo nombre sugiere credenciales (`password`, `token`, `secret`, `api_key`, `pin`, `cvv`, `clabe`, `iban`...), aunque el módulo los marque como buscables. Prueba en `search-work-providers.test.js`.
- Cancelación, agrupación, ranking y cachés no se modificaron.

## 4. Pulse declarativo

```json
{ "key": "abiertas", "label": "Órdenes abiertas", "kind": "count", "pulse": { "priority": "high", "reason": "Esperan tu revisión" } }
```

- Solo `count`; solo `reason` (60 caracteres) y `priority` (`normal`/`high`). Sin plantillas ni componentes.
- La tarjeta sale con total > 0. Misma consulta, caché y permiso que el widget de Mi espacio; aplazada hasta que el Home esté en pantalla; sin sondeo propio.
- Límite: 3 contadores de módulos en total. Prioridad 65 o 50, por debajo de aprobaciones, tareas vencidas y eventos próximos. Máximo 5 tarjetas.
- Pendiente (necesita contrato nuevo): listas, progreso, recordatorios, próximo evento, expiración y acciones propias. No se simularon.

## 5. Ciclo de vida

| Situación | Comportamiento | Evidencia |
| --- | --- | --- |
| Instalar | Aparece al estar el módulo en `availableModules` | `moduleContributions.test.js` |
| Desinstalar / desactivar / sin permiso | Desaparece de frases, comandos y Pulse (los módulos no disponibles no aportan nada) | prueba unitaria; las consultas de Pulse se destruyen con el módulo |
| Actualizar | Se lee el manifiesto vigente (`runtime/modules`, `staleTime` 60 s) | por diseño; sin prueba con una actualización real |
| Cambio de empresa | La caché se vacía (`clearCompanyQueryCache`) y las consultas de Pulse llevan el token | `home-validate.mjs` |
| Recompilar el frontend | No hace falta: el contrato viaja en el manifiesto | — |

Una limitación conocida: en el cliente, `mergeRuntimeModules` prefiere el manifiesto empaquetado en la compilación (`modules/custom/*/module.manifest.js`) sobre el de la API cuando ambos existen; con módulos instalados desde el Constructor o un ZIP, vale el de la API.

## 6. Seguridad

Probado en `manifest-home-search.test.js` y `home-widgets.test.js`: acción desconocida (`run`) con código, ruta con URL, ruta con `..`, claves extra en la acción, comando `mirai`, alias `nota`, intención inexistente, clave de primer nivel desconocida, lista de 9 intenciones, `pulse` con clave extra, `pulse` en una lista y prioridad inválida: todos rechazados. En ejecución: ruta fuera de la navegación descartada, nombres reservados y colisiones retirados.

No se probó contra un módulo malicioso instalado realmente por el flujo del Hub (ver §7).

## 7. Otros repositorios y pasos pendientes

- `../runly-web`: ejecutar `node scripts/sync-help-content.mjs` y, después, `node scripts/sync-mcp-docs.mjs ../runly-web` en `../runly-developer-hub` (sus pruebas de MCP fijan la lista de páginas; esta fase añadió secciones a una página existente, no páginas). **No se ejecutó ni se desplegó.**
- Developer Hub y el plugin de Claude/OpenAI: si su esquema de definición del Constructor o sus herramientas de validación enumeran las claves permitidas de `ModuleDefinition`, hay que añadir `homeSearch` y `homeWidgets[].pulse`; el compilador del ERP ya los acepta. No se verificó en ese repositorio.
- El `@runly/module-engine` y `@runly/module-compiler` publicados o empaquetados en el Hub necesitan una nueva versión para validar el bloque. **No se publicó ningún paquete.**

## 8. Pruebas

| Prueba | Resultado |
| --- | --- |
| `manifest-home-search.test.js` (contrato, hostiles, `pulse`) | 4/4 |
| `moduleContributions.test.js` (frases, comandos, reservados, módulo ausente, ruta fuera de navegación) | 4/4 |
| `pulse.test.js` | pasa (incluye tarjeta de módulo) |
| `home-widgets.test.js` del compilador (flujo completo y hostil) | 3/3 |
| `search-work-providers.test.js` | 5/5 |
| `developer-docs.test.js` | pasa tras regenerar |
| Conjunto `module-engine` + `module-compiler` + `desktop/lib` | 568/568 |
| Con un módulo real instalado y navegador | **No hecho** (ver §9) |

## 9. Límites

- La validación es con fixtures; no se instaló un módulo con `homeSearch` en la instancia ni se probó con un navegador.
- Sin intención `create` hacia un formulario de módulo (haría falta una acción nueva del lado del módulo).
- Las frases dependen de la calidad de `terms` y `verbs` del autor; el motor las puntúa como las propias.
