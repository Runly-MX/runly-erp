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
