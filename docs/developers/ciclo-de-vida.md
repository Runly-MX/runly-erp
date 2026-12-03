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
| Versión publicada | `publishedDefinition` y su hash de paquete: la última revisión publicada, no una prueba de que el módulo siga instalado. | Al publicar |
| Versión instalada | El módulo instalado en la empresa (tablas, vistas, código). Su fuente es el registro de módulos: `GET /module-builder/projects/:id` devuelve `installation` (`state` `installed`, `disabled` o `not_installed`, `version`, `hasBundle`). | Al publicar, actualizar o desinstalar |
| Ejecución de actualización | Registro de un intento de publicar (`update-runs`): fases, resultado y reversibilidad. | Una vez |

## Revisiones

`POST /module-builder/projects/:id/revisions` `{ name, description?, expectedDraftVersion? }` guarda una revisión **inmutable** (`kind` `NAMED`; `PUBLISH` al publicar; `RESTORE` al restaurar). Cada una lleva identificador, número, autor, fecha, hash SHA-256 canónico de la definición, revisión de origen (`sourceRevisionId`), versión del contrato (`contractVersion`) y las capacidades que exige (`requiredFeatures`, la misma tabla que `features`). La base rechaza modificar o borrar una revisión suelta (`MODULE_BUILDER_REVISION_IMMUTABLE`); solo desaparecen con su proyecto.

Si desinstalas el módulo, la revisión publicada se conserva pero `installation.state` pasa a `not_installed`; volver a publicar (incluso la misma definición) lo reinstala.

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

## Artefactos inmutables y confianza (Fase 6)

Cada publicación registra un **artefacto**: el código exacto instalado, archivo por archivo (SHA-256 de sus bytes), su huella de directorio (la misma que aprueba Module Trust), la revisión de la que salió (`revisionId`, `definitionHash`, `packageHash`), la versión del motor y de los contratos y las capacidades que exige (`requiredFeatures`). La fila no cambia nunca (la base lo impide); solo su estado: `CANDIDATE → ACTIVE → SUPERSEDED`, o `REVOKED` (definitivo). Solo puede haber uno `ACTIVE` por módulo. Una copia de solo lectura vive en `modules/.artifacts/<módulo>/<huella>`.

- **Integridad desde los bytes.** Ejecutar código (todo `import()` del API y del worker) exige una huella calculada leyendo los archivos; los metadatos (tamaño, fechas, inodo) ya no deciden nada. El resultado se reutiliza como máximo 2 s.
- **Antes y después de activar.** Se verifica el código instalado contra el manifiesto, se marca `ACTIVE` y se verifica otra vez; si algo no coincide no se activa y se restaura el código verificado anterior.
- **Revocación efectiva.** Revocar un artefacto (`POST /module-builder/projects/:id/artifacts/:artifactId/revoke`) pone el módulo en cuarentena en el API y en los workers a la vez: la compuerta consulta la base en cada ejecución. Las esperas de automatización de ese módulo fallan con un mensaje claro y se reintentan; republicar el mismo código revocado no lo reactiva.
- **Restaurar código.** `POST .../artifacts/:artifactId/restore-code` reinstala los bytes de un artefacto verificado desde el almacén. Solo código: el esquema y los datos no cambian, y se rechaza si el esquema instalado ya cambió de forma destructiva respecto de ese artefacto.
- **Riesgo residual.** Con permisos de escritura en el disco del servidor, un proceso podría reemplazar un archivo entre la lectura de verificación y la lectura del `import()`. Se redujo a esa ventana de milisegundos (ya no depende de metadatos falsificables) y el código se puede reparar desde el almacén; eliminarla exige un usuario o contenedor sin escritura sobre el código, que es despliegue y no producto.

## Activación por empresa

El código y el esquema se instalan una vez por instancia. La **activación por empresa** (`module_company_activation`) registra qué artefacto verificado corre cada empresa. `POST .../publish` acepta `rollout: { stages: [[empresaId...], ...] }` (canario primero). Cada empresa se verifica (código = artefacto, tablas presentes, empresa activa): si pasa queda `ACTIVE`; si no, `HELD` y la etapa se detiene, y las siguientes quedan `PENDING`. Una empresa `HELD`/`PENDING` no ejecuta el módulo (`423 MODULE_ACTIVATION_HELD`), así que nunca corre una combinación sin verificar. `POST .../activations/rollout` continúa el reparto cuando se corrige el motivo. Conservar versiones anteriores significa conservar sus artefactos; no hay dos versiones del mismo módulo en ejecución a la vez.

## Recálculos por lotes (backfills)

Los campos calculados nuevos o cambiados se recalculan con un **trabajo persistente** (`module_backfill_job`): lotes de 500 registros, el cursor se guarda en la misma transacción corta que el lote, solo se escriben los valores que cambian, y la base permite un solo trabajo abierto por tabla. Un proceso caído deja el trabajo `RUNNING` sin latido: se reanuda desde su cursor al arrancar el API o con `POST .../backfills/resume` (concesión de 60 s, dos reanudaciones simultáneas no se pisan; repetir es idempotente). Los datos solo se calculan; nunca se borran.

## Qué se recupera y qué no

| Situación | Recuperación |
|---|---|
| Código alterado en disco | Automática: se detecta por bytes y se restaura el artefacto verificado |
| Artefacto malo | Revocarlo corta la ejecución; restaurar el anterior si el esquema es compatible |
| Actualización interrumpida | Se marca interrumpida; el recálculo se reanuda; la migración es atómica |
| Datos perdidos por una conversión destructiva | Solo con el respaldo del módulo que la actualización crea; restaurar código o definición no los devuelve |
| Efectos externos ya ejecutados | No se revierten |

## Secure Runtime

Sigue **experimental y deshabilitado** (`RUNLY_SECURE_RUNTIME=experimental` para activarlo; solo paquetes declarativos con bytes confiables, capacidades concedidas por el propietario). Sus pruebas de compuerta y pasarela pasan (23/23). El Constructor declarativo no depende de él y no ejecuta código arbitrario.
