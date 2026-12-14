# MirAI: administracion de capacidades, informe consolidado

Candidato local: ver el SHA de HEAD al cierre (seccion 12). Sin push, sin imagenes, sin despliegue, sin llamadas comerciales de IA.

## 1. Capacidades y clasificacion real
Generado por `node scripts/mirai-enterprise/matrix.mjs` (`--check` verifica que no este obsoleto), identificadores exactos en `matrix.json`.
- Registro universal: 331 capacidades, 99 de modificacion. Acciones de escritura de MirAI: 58 (43 previas + 15 nuevas).
- **Administrables desde el panel: 39** = 31 escrituras (6 certificadas + 25 implementadas sin habilitar) + 8 unidades de lectura (una por modulo: 6 certificados, Calendario y Notas sin habilitar).
- Solo visibles, no activables (restringidas o bloqueadas): 58 filas, entre ellas `inventory.items.bulk_update`, eliminaciones, aprobaciones, publicacion y permisos. No hay interruptor para ellas.
- El resto de las 331 aparece como "registradas, no ejecutables desde MirAI" (conteo por modulo), nunca como ejecutables.
- Estados que el panel distingue: certificada, implementada sin habilitar, restringida, bloqueada, bloqueada por infraestructura, por instancia o por empresa.

## 2. Operaciones nuevas administrables
Seccion "Capacidades" dentro de Configuracion > IA (alcance instancia y alcance empresa). Resumen, buscador, filtro lectura/escritura, grupos por modulo desplegables, interruptor individual, activar/quitar por modulo y tipo, perfiles rapidos (Desactivado 0, Solo lectura 8, Operativo basico 12, Operativo ampliado 39, Personalizado), barra de cambios pendientes y `ConfirmDialog` antes de guardar. El catalogo y cada estado vienen del servidor.
API: `GET/PUT /ai/admin/capabilities` y `GET/PUT /ai/company/capabilities` (SDK `runly.aiAdmin.capabilities` y `runly.aiAdmin.company.capabilities`). Se guarda en el esquema de ajustes de IA existente (`capabilities.enabled` / `capabilities.disabled`); no hay otro almacen.

## 3. Politica efectiva
Una sola funcion, `decide()` (`mirai-enterprise-catalog.js`), la usan el panel y el runtime: ejecutor/nivel -> infraestructura (env) -> instancia -> empresa -> (modulo, permisos y area los aplica el ejecutor al preparar y al confirmar) -> confirmacion humana siempre.
- Instancia: `enabled` concede solo acciones implementadas sin habilitar (claves exactas); `disabled` quita (tambien certificadas). Las seis certificadas siguen activas por defecto.
- Empresa: hereda; su lista propia solo puede quitar. Un `enabled` enviado por una empresa se descarta. Una empresa no puede superar a la instancia.
- Habilitar una capacidad no otorga permisos: el ejecutor sigue exigiendo los permisos reales del usuario.

## 4. Precedencia de variables de entorno
`MIRAI_UNIVERSAL_WRITES` / `MIRAI_UNIVERSAL_READS` = interruptores maestros (apagados = nada, el panel no lo cambia). `MIRAI_WRITE_ACTIONS` / `MIRAI_READ_MODULES` = techo explicito Y concesion heredada: una instalacion que ya las usa conserva exactamente su comportamiento y el panel no la amplia. Sin lista, el panel manda. `MIRAI_CONTEXT_PROFILE` se respeta como antes. El panel muestra "bloqueada por infraestructura" y el motivo.

## 5. Instalaciones existentes (procedimiento)
1. No se cambia nada al actualizar: con `MIRAI_WRITE_ACTIONS` definida todo sigue igual.
2. Para pasar el control al panel: dejar vacia o quitar `MIRAI_WRITE_ACTIONS` (y `MIRAI_READ_MODULES`) en el entorno del servidor y recrear la API una vez. Las seis certificadas siguen activas; lo demas permanece apagado hasta habilitarlo en el panel.
3. Nada se elimina automaticamente. Las claves de IA y presupuestos no se tocan.

## 6. Evidencia de activacion y desactivacion
`node scripts/mirai-enterprise/lab-admin.mjs` (PostgreSQL real, routers reales, runtime real): 19 comprobaciones, `docs/mirai-enterprise/lab-admin-report.json`.
- Apagada por defecto: Home la rechaza y el panel dice "no habilitada".
- El PUT de instancia en un proceso B hace utilizable la accion en el proceso A en el siguiente turno, sin reiniciar; la propuesta no cambia SQL hasta confirmar; la segunda confirmacion se rechaza.
- Desactivar por empresa: rechazada en X, sigue permitida en Y.
- Claves restringidas, de eliminacion o desconocidas: 400. Revision vieja: 409.

## 7. Seguridad de propuestas pendientes
Al confirmar se vuelve a evaluar la politica (instancia, empresa, maestros, techo) antes de ejecutar, ademas de permisos y estado del registro. Una propuesta preparada antes de deshabilitar queda `failed`, con el mensaje "deshabilitada despues de preparar", sin escrituras (comprobado en SQL). La frescura entre procesos usa las marcas `updated_at` existentes (`ensureFresh`) antes de cada turno y confirmacion.

## 8. Resultados PostgreSQL
- `lab-admin.mjs`: 19/19 (instancia, herencia, empresa propia, intento de superar, techo env, lista heredada, maestro apagado, cambio entre procesos, pendiente deshabilitada, persistencia con runtime nuevo, auditoria).
- `lab.mjs` (recorridos representativos de la entrega anterior, sin cambios de componente): 25/25 recorridos y 19 controles, nuevamente verdes tras el refactor.
- Auditoria: `ai.capabilities.update` y `ai.company.capabilities.update` con actor, ambito y diferencias de claves; sin credenciales, prompts ni datos empresariales.

## 9. Evidencia visual
**Pendiente.** El API (4010) y la web (5173) no estaban en ejecucion y por regla no se arrancan los servidores del propietario. El componente pasa lint y usa solo componentes de `@runly/ui`, pero la validacion en navegador (escritorio/movil, claro/oscuro, herencia, errores de autorizacion) y las capturas siguen sin hacerse.

## 10. Regresiones
Suites relacionadas (chat, ia, mcp, inteligencia) sin fallos; `pnpm lint` limpio; matriz reproducible. Un ajuste: al confirmar con la accion ya deshabilitada ahora se informa "deshabilitada" en lugar de "sin permiso".

## 11. Certificacion con modelo real
**Pendiente de autorizacion de gasto.** Certificado el servicio (PostgreSQL real, proveedor simulado). La fiabilidad del modelo se mide con `scripts/mirai-mi02a1/cert-live.mjs`, que ya existe y requiere credito autorizado. Hasta entonces las 25 acciones implementadas siguen sin habilitar por defecto.

## 12. Candidato y publicacion
SHA: el commit local mas reciente de esta serie (`git log -3 --oneline`; contiene `feat(mirai): capability administration`). Hay cambios ajenos sin confirmar de la sesion de Rich Entity Cards (`HomeRecordWorkspace.jsx`, `EntityAttachments.jsx`, `verify-entity-cards.mjs`): no se incluyeron. Publicacion (solo con autorizacion del propietario): push, `pnpm docker:release`, `./update-local.sh`, luego habilitar en Configuracion > IA > Capacidades.
Limitacion conocida: RME3 dinamico queda fuera; depende de `invokeModule`, del contexto de ejecucion y de selecciones ligadas a sesion MCP.

---

# Anexo: expansion empresarial (entrega anterior)

# MirAI 3.0 enterprise capability expansion: consolidated report

Base: published SHA `5430f1095`. Nothing pushed, no images, no deploy, no commercial AI calls, providers/budgets/credentials untouched.
Matrix (generated, exact identifiers): `matrix.json` / `matrix.md` (`node scripts/mirai-enterprise/matrix.mjs`; `--check` fails if stale).
Lab evidence: `lab-report.json` (`scripts/mirai-enterprise/lab.mjs`, real PostgreSQL 17, synthetic fixtures, no provider).

## 1. Registered capabilities (recomputed from code)
- Universal registry: 331 capabilities, 99 modification (same as the historic figures; reproduced by the matrix).
- MirAI write actions in code: 58 (43 before + 15 new). Certified Home set: still the six; `inventory.items.bulk_update` stays out.

## 2. Reused
All 15 new actions call existing services (inventory, comments, files/folders, native Purchases/Fleet provider,
projects, calendar, notes). 3 are in-process bridges over the MCP adapter action itself (`projects.project.create|update`,
`calendar.event.attendees.add`: same guard/prepare/revision/execute, same fingerprint revalidation, same advisory lock and
transaction as MCP commit). 2 reuse the MCP native provider validate/execute (`purchases.order.create|update`, `fleet.*` reports).
17 of the 31 integrated writes are also MCP catalog entries. No second registry, validator, agent or HTTP self-call.

## 3. New reads
10 reads (`runly.calendar`, `runly.notes`) through the existing universal runner (same redaction/compaction), STAGED:
enabled only by adding the modules to `MIRAI_READ_MODULES`. Pilot reads unchanged (40 runnable in the six pilot modules).

## 4. New writes (all STAGED = verified, OFF until `MIRAI_UNIVERSAL_WRITES=true` and named in `MIRAI_WRITE_ACTIONS`)
New (15, invisible on every surface including the panel by default): inventory custom field value, assign, return, comment,
attach file as evidence; purchase order create/update (draft only); vehicle mileage, maintenance; project create/update;
task comment; calendar attendees add; file rename; folder create.
Existing, verified so the Home may opt in (10): calendar event create/update, notes create/append/rename-move, vehicle
create/update, insurance policy create/update, time log.

## 5. Coverage by module (integrated writes, staged+certified)
inventory 7, fleet 6, projects 6, calendar 3, notes 3, contacts 2, purchases 2, files 2 (see `matrix.json` byModule).

## 6. Executed in the lab
25 end-to-end journeys (propose, SQL shows no change, confirm, SQL shows effect, duplicate confirm refused) and 19 controls:
authorization, company isolation (item and file), area scope (viewer), revocation between propose and confirm, stale record,
cancel, interrupted execution (unconfirmed, never retried), ambiguity (two employees), default-off on Home and panel,
bulk off, instance/company administrative disable, empty lists neutral, audit rows, calendar/notes reads isolated by company.
Unit tests: 6 focused tests in `mirai-enterprise-policy.test.js`; related suites 856 tests, 0 failures; `pnpm lint` clean.

## 7. Needs new enterprise development (not integrated)
- Contact observations (the contact update has no notes field), contact relations.
- RME3 custom modules: reads and declarative actions exist in MCP (`module_records`, `module_action_run`) but need `invokeModule`
  and grant-bound record sets, which the MirAI stack does not have. Needs a wiring decision before any exposure.
- Purchases invoices, receipts, line appends and inventory-linked documents: only through the selection/receipt engine bound to an MCP grant.
- Task priority/date/assignee/status already covered by the certified `projects.task.update`; calendar reminders only at create.
- Files relation to records other than inventory; vehicle documents upload; note tags/relations.

## 8. Restricted or blocked
Restricted (need their own certification): `inventory.items.bulk_update`, bulk create, inventory selection actions (attach,
relate, comment, assign, return in bulk), `purchases/fleet records.*`, document imports. Blocked: deletes, deactivations,
approvals/payments, publish/rollback, permissions, automations, statement import, finance movements, budgets.

## 9. MCP services reused
`mcp/access` (live permissions), `mcp/domain-runtime` fingerprint, `mcp/state` transaction client, MCP project and calendar
adapter actions, native-domain provider, `mcp/contracts` parameter schema.

## 10. Security and authorization
Every action: unambiguous record, schema validation, live permission re-read in prepare and execute, module check, area scope,
company-scoped queries, persistent proposal, human confirmation (the model cannot confirm), atomic claim, record version guard,
audit row, no deletes, no money approval, no permission or configuration changes. Ambiguous names stop with a question.

## 11. Context
Initial prompt: +0 tokens (no new top-level tools; discovery unchanged). Staged actions appear only in the `use_module`
answer of an activated module and only when enabled; with every staged action on, all modules together would add about 12.6k
characters (about 3.6k tokens) in the worst case, at most 3 modules per turn. Default: no growth.

## 12. Administration readiness
`capabilities.disabled` (action keys or `module:<key>`) added to the existing AI settings schema (instance and company copy,
union in the effective custom config, same persistence/audit/invalidation as `ai.settings`). `capabilityState()` answers
implemented / available / certified / restricted / disabledByInstance / disabledByCompany / unauthorized / incompatible per action.
`MIRAI_UNIVERSAL_READS`, `MIRAI_UNIVERSAL_WRITES`, `MIRAI_CONTEXT_PROFILE`, `MIRAI_WRITE_ACTIONS` still work as master controls.
No panel was built.

## Enabling after review
`MIRAI_UNIVERSAL_WRITES=true`, `MIRAI_WRITE_ACTIONS=<comma separated keys from matrix.md with status integrated-staged>`;
for reads add `runly.calendar,runly.notes` to `MIRAI_READ_MODULES`. Remove a key to turn it off.
