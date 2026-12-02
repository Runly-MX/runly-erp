---
title: Ciclo de vida de aplicaciones
summary: Revisiones inmutables, restaurar como borrador, comparación semántica con clasificación de impacto, control de concurrencia del borrador, plan y registro de actualizaciones, protección de automatizaciones en espera y garantías de recuperación de los módulos del Constructor.
order: 2.6
---
El Constructor distingue estas cosas, que no son equivalentes:

| Concepto | Qué es | Cambia |
|---|---|---|
| Borrador | La definición que se edita (`definition`) y su `draftVersion`. | Con cada guardado |
| Revisión | Copia inmutable del borrador (nombrada), de una publicación o de una restauración. | Nunca |
| Versión publicada | `publishedDefinition` y su hash de paquete. | Al publicar |
| Versión instalada | El módulo instalado en la empresa (tablas, vistas, código). | Al publicar/actualizar |
| Ejecución de actualización | Registro de un intento de publicar (`update-runs`): fases, resultado y reversibilidad. | Una vez |

## Revisiones

`POST /module-builder/projects/:id/revisions` `{ name, description?, expectedDraftVersion? }` guarda una revisión **inmutable** (`kind` `NAMED`; `PUBLISH` al publicar; `RESTORE` al restaurar). Cada una lleva identificador, número, autor, fecha, hash SHA-256 canónico de la definición, revisión de origen (`sourceRevisionId`), versión del contrato (`contractVersion`) y las capacidades que exige (`requiredFeatures`, la misma tabla que `features`). La base rechaza modificar o borrar una revisión suelta (`MODULE_BUILDER_REVISION_IMMUTABLE`); solo desaparecen con su proyecto.

`POST .../revisions/:revisionId/restore` `{ expectedDraftVersion? }` reemplaza el **borrador** por esa revisión y agrega una revisión `RESTORE`; no publica ni instala nada.

## Concurrencia del borrador

Cada guardado envía `expectedDraftVersion`. Si el borrador cambió, la API responde `409 BUILDER_DRAFT_CONFLICT` con `details.currentDraftVersion` y `details.serverDefinition`; nada se sobrescribe. La comparación y la escritura son una sola sentencia: dos guardados de la misma versión no pueden ganar los dos. Sin `expectedDraftVersion` el guardado se acepta (compatibilidad con clientes anteriores). El Constructor muestra las diferencias y ofrece usar el servidor, conservar lo propio o descargarlo.

## Comparación semántica

`GET .../diff?from=<published|draft|revisionId>&to=...` y `diffDefinitions(antes, despues)` (`@runly/module-compiler`) comparan por identidad estable (entidad, `fieldId`, clave de acción/automatización/evento, `id` de nodo de página) y clasifican el impacto: `visual`, `compatible`, `backfill` (recalcular/rellenar), `migration`, `destructive`, `incompatible`. Detecta altas, bajas, modificaciones, **renombrados** de campos (misma `fieldId`) y movimientos de componentes. `preflight: true` marca los cambios que deben revisarse contra los datos existentes (tipo, obligatorio nuevo, único o regla nueva, opciones quitadas).

## Plan y actualización

`POST .../update-plan` (sin aplicar nada) devuelve el diff, la **reversibilidad** (`FULLY_REVERSIBLE`, `DEFINITION_ONLY`, `DATA_PROTECTION_REQUIRED`), el informe verificado de migración (bloqueos, cambios, decisiones pendientes) y `canApply`. Publicar:

- registra una ejecución (`update-runs`) con fases `PLANNED → MIGRATED → INSTALLED → VERIFIED`; la base permite **una sola** ejecución `RUNNING` por módulo;
- una ejecución sin señal de vida durante 10 minutos se marca `INTERRUMPIDA` y deja de bloquear; no se reanuda sola;
- la migración de esquema, el respaldo previo y los datos se aplican en una transacción: un fallo no deja el módulo a medias y los datos no se tocan.

Rollback: restaurar una revisión solo restaura el **borrador**. Publicar una revisión anterior restaura la definición y el código (las columnas añadidas se archivan, no se borran). Los datos eliminados o convertidos con pérdida solo se recuperan con el respaldo del módulo que la actualización crea; por eso un cambio `DATA_PROTECTION_REQUIRED` lo indica antes de aplicar. Los efectos externos ya ejecutados (notificaciones, llamadas) no se revierten.

## Automatizaciones en espera

Una espera o aprobación guarda el hash de la definición con la que empezó (`defHash`). Si el módulo se actualiza y la definición cambió, al reanudar se detiene con `AUTOMATION_DEFINITION_CHANGED` y la ejecución queda `cancelled` con ese motivo; nunca se mezclan dos revisiones. Las comprobaciones de permisos de la persona se siguen haciendo al reanudar.

## Para IA (Runly Developer)

`runly_revision_diff` compara dos revisiones guardadas y devuelve el impacto; `runly_revision_patch` aplica de 1 a 50 operaciones `set`/`add`/`remove` direccionadas por identidad (`{key}`, `{id}`, `{fieldId}`, `{name}`) y guarda una revisión nueva validada, con `expectedRevision` para detectar conflictos. No hay otro formato: la definición es la misma que edita el Constructor.
