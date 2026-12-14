---
title: Acciones
summary: "Botones declarativos de los módulos de Runly (aprobar, rechazar con motivo, asignar, cambiar estado, operaciones masivas): contrato, contexto, permisos, idempotencia y auditoría."
order: 5.6
---
Una **acción** es un botón que el autor del módulo define como datos, sin código: aparece en el menú de cada fila, en el encabezado del registro o en la barra de selección múltiple, puede pedir datos y confirmación, y ejecuta pasos en el servidor. Requiere `engine.features.actions` (`RME3_CAPABILITIES.engine.features`); un manifiesto con acciones declara `requires.engineFeatures.actions` y un ERP anterior rechaza el módulo (`MODULE_REQUIRES_NEWER_RUNTIME`).

```json
{ "key": "rechazar", "label": "Rechazar", "icon": "X", "variant": "destructive",
  "placements": ["row", "detail"], "visibleWhen": "estado == \"pendiente\"",
  "params": [{ "key": "motivo", "label": "Motivo del rechazo", "type": "textarea", "required": true }],
  "confirm": { "title": "Rechazar solicitud", "message": "¿Rechazar la solicitud {{folio}}?", "destructive": true },
  "steps": [
    { "op": "transition", "field": "estado", "from": ["pendiente"], "to": "rechazada" },
    { "op": "update", "set": { "motivo": "param_motivo" } }
  ],
  "success": "Solicitud {{folio}} rechazada." }
```

Va en `entities[].actions[]` (máximo 12 por entidad, 8 pasos, 6 parámetros).

## Campos de una acción

| Campo | Significado |
|---|---|
| `key`, `label`, `description`, `icon`, `variant` | Identidad y apariencia. `variant`: `primary`, `secondary`, `outline`, `destructive`, `ghost`. `icon` es un nombre de la lista de iconos de acciones |
| `placements` | `row` (menú de la fila), `detail` (encabezado del registro), `bulk` (barra de selección múltiple), `toolbar` (acciones que solo crean registros) |
| `permission` | Permiso adicional del módulo que se exige además de los de las operaciones |
| `visibleWhen`, `enabledWhen`, `disabledReason` | Expresiones booleanas (ver abajo). Si `enabledWhen` no se cumple el botón aparece desactivado con la razón |
| `params` | Datos que se piden antes: `text`, `textarea`, `number`, `decimal`, `boolean`, `select`, `date`; `required`, `options`, `default` (expresión). Se leen como `param_<clave>` |
| `confirm` | `{ title?, message?, destructive? }`; los mensajes son plantillas con `{{expresión}}` |
| `steps` | Operaciones en orden |
| `success`, `failure`, `after` | Mensajes y comportamiento posterior: `refresh`, `list` o `close` |
| `bulk` | `{ mode: "partial" \| "atomic", max }` (máximo 100) |

Una acción es **de negocio** (cambia datos, la ejecuta el servidor) o **de presentación** (solo navega o avisa, la ejecuta la pantalla): no se mezclan.

## Pasos

De negocio: `update` (`set`: campo -> expresión), `transition` (`field`, `from?`, `to`), `setEnabled`, `delete` (desactiva; nunca borra definitivamente), `create` (`entity`, `set`; deben venir los campos obligatorios) y `automation` (`key` de una automatización de registro de la misma entidad). Cada paso admite `when`.

De presentación: `openForm` (`create` o `edit`), `openRecord`, `openView`, `navigate` (solo rutas del propio módulo, `/app/m/<módulo>/...`), `message` (`text`, `tone`) y `refresh`.

No hay JavaScript, ni `eval`, ni acceso a Prisma o SQL: los pasos son datos. No se pueden asignar campos calculados (`formula`, `rollup`), de archivo, JSON ni relaciones a módulos del sistema.

## Contexto de las expresiones

Las del lenguaje de [Datos inteligentes](/documentacion/desarrolladores/datos-inteligentes), sobre: los campos del registro (una relación se lee como el id), `record_id`, `user_id`, `user_name`, `user_is_admin`, `company_id`, `today` (fecha del servidor al ejecutar), `selected_count` y `param_<clave>` (solo en pasos, mensajes de éxito/error y valores por defecto). No hay secretos, tokens, variables de entorno ni otros objetos del servidor. Los valores derivados de otra entidad (rollups y fórmulas que los leen) que el usuario no puede ver se leen como `null`, y una condición no puede leerlos (`ACTION_READS_RESTRICTED`).

## Seguridad

- **Un botón no concede permisos.** Para ejecutarla se necesitan los permisos de **todas** las operaciones: `update` y `transition` -> `<entidad>.update`; `setEnabled` y `delete` -> `<entidad>.delete`; `create` -> `<destino>.create`; `automation` -> `<entidad>.update`; más `permission` si se declara. `GET <entidad>/actions` devuelve solo las acciones que el usuario puede ejecutar.
- Se verifica **en el servidor** en cada ejecución: permisos, empresa activa, que el registro exista en esa empresa, `visibleWhen` y `enabledWhen` sobre el registro bloqueado y los parámetros. Las condiciones del botón en pantalla solo evitan intentos inútiles.
- Todo pasa por los servicios de la entidad: fórmulas, rollups, valores únicos, reglas `check`, integridad de relaciones y automatizaciones de registro se aplican igual que al guardar a mano. Una acción no es una ruta alternativa.
- Los eventos no se duplican: las automatizaciones de registro que dispara un guardado se ejecutan una vez, y un paso `automation` no vuelve a iniciar la que ese guardado ya inició.

## API

```
GET  /<módulo>/<entidades>/actions                  acciones disponibles para el usuario
POST /<módulo>/<entidades>/actions/<clave>          { ids: [...], params: {...}, idempotencyKey?: "..." }
```

Respuesta (`200`, o `422` con el mismo cuerpo si no se completó ningún registro):

```json
{ "data": { "executionId": "…", "action": "aprobar", "mode": "partial", "total": 3, "succeeded": 2, "failed": 1,
  "message": "2 de 3 registros completados; 1 con error.",
  "results": [{ "id": "…", "ok": true, "steps": [{ "op": "transition" }], "record": {} }, { "id": "…", "ok": false, "code": "NOT_AVAILABLE", "message": "…" }] } }
```

Errores: `400` `INVALID_IDS`, `INVALID_PARAMS` (con `details` por parámetro), `BULK_LIMIT`, `BULK_NOT_ALLOWED`; `403` `FORBIDDEN`; `404` `ACTION_NOT_FOUND`; `409` `ACTION_IN_PROGRESS`. Códigos por registro: `NOT_FOUND`, `NOT_AVAILABLE`, `INVALID_STATE`, `INVALID_VALUE`, `REJECTED` (lo rechazó una regla del modelo, con su mensaje), `ROLLED_BACK`.

## Operaciones masivas

Hasta `bulk.max` registros distintos (tope 100); los ids repetidos se descartan y los de otra empresa fallan como `NOT_FOUND`. **`partial`**: cada registro se aplica en su propia transacción y el resultado informa éxito o error de cada uno; nada se oculta. **`atomic`**: todo o nada; si uno falla ninguno se aplica y los demás aparecen como `ROLLED_BACK`. Un solo registro siempre es atómico. Para trabajos mayores usa una automatización programada; las acciones no crean otra cola.

## Idempotencia y auditoría

Con `idempotencyKey` (o el encabezado `Idempotency-Key`, de 8 a 100 caracteres), un reintento devuelve el resultado guardado con `replayed: true` y no ejecuta de nuevo; reintentos simultáneos ejecutan una sola vez (`409 ACTION_IN_PROGRESS` mientras el primero sigue). La pantalla genera una clave nueva por cada apertura del diálogo.

Cada ejecución escribe una fila de auditoría (`entityType: "ActionExecution"`, `entityId` = `executionId`, `action: "<entidad>.action.<clave>"`) con usuario, empresa, resultado y los ids afectados. Los **valores** de los parámetros no se guardan, solo sus claves.

## Compatibilidad

`features.actions` = 1. El Developer Hub con un toolchain sin esa capacidad rechaza la definición con `TOOLCHAIN_FEATURE_MISSING` y la ruta (`entities[0].actions`).

## Fase 3

Los pasos `automation` y `emit` conectan una acción con flujos y eventos propios (ver Automatizaciones y Servicios y eventos). `placements: ['toolbar']` dibuja el botón en el encabezado de la lista; `openRecord` con un campo de relación abre el registro relacionado (requiere permiso de lectura). Desde código: `client.moduleActions.list(token, base)` y `client.moduleActions.run(token, base, clave, { ids, params, idempotencyKey })`. Las acciones no se exponen aún por MCP: necesitarían el mismo flujo de confirmación y el límite de 100 registros.

## Acciones desde el MCP del ERP (Fase 4)

Los clientes de IA conectados al MCP de Runly (no el de Developer) descubren y ejecutan las acciones declarativas de los módulos propios de la empresa con el dominio `runly_core_*` (alcance `core:read` / `core:write`):

- `module_actions_list`: acciones que la identidad puede ejecutar hoy (entidad, parámetros, ubicaciones, límite, confirmación, si es destructiva).
- `module_action_eligible`: registros recientes (máx. 100) sobre los que la identidad puede ejecutarla ahora, con las condiciones reales.
- `module_action_run`: propuesta → aprobación humana en Runly → ejecución. La aprobación queda ligada al contenido exacto: módulo, entidad, acción, registros (con su versión), parámetros, identidad y empresa. Si algo cambia, la aprobación se invalida y hay que preparar otra. Antes de ejecutar se revalidan permisos y condiciones.

La ejecución pasa por la ruta del propio módulo con la identidad que aprobó: el ejecutor de acciones vuelve a comprobar permisos, condiciones, el máximo de 100 registros, la idempotencia (clave derivada del contenido, por lo que un reintento no duplica) y la bitácora. No existe una ruta privilegiada alterna: el MCP no puede hacer lo que esa persona no podría hacer desde la interfaz.
