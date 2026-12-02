# Module Builder Next: capability inventory, target architecture and roadmap

Status: proposal for approval (spec). No Builder rewrite is started by this document.
Date: 2026-11-27. Scope: RME3, Module Builder, Runly Developer, lifecycle.

## 0. Module Trust finding (closed)

Defect: `revisionOf()` in `apps/api/src/lib/module-trust.js` was the cache key of
`currentModuleHash()` and was `count:bytes:max(mtime)`. A same-size rewrite that kept (or
lowered, relative to the newest file) its mtime reused the previous hash, so the trust record
kept authorizing changed bytes.

Where it is used: only `currentModuleHash()` -> `moduleTrustStatus()` -> `assertModuleCodeTrusted()`
(every `import()` through `importModuleFile`, discovery, route loader, automation worker, domain-event
dispatcher), `isQuarantinedCustomModule()` (browser bundles), `trustModulePackage()` (the hash that
gets trusted) and the Secure Runtime integration (experimental, disabled). No other independent
check existed between disk and import. Requires write access to the modules directory (a
compromised host, a bad restore, a mis-scoped upload), so it was integrity hardening, not remote.

Fix (commit 52882ac7d): each file contributes path, size, mtime, **ctime** and inode to the
signature (ctime cannot be set from user space, so restoring a timestamp does not hide a
rewrite), and a cached hash is re-verified from the bytes after 60 s so a forged signature
cannot outlive that window. Ordinary requests still do `stat` only; the full hash runs on change
or once a minute per module, at import time, not per render.

Tests (`module-trust.test.js`): same-size edit with restored mtime; same-size edit older than the
newest file; timestamp-only change keeps trust; dependency added under `node_modules`; owner
revocation and re-approval apply immediately. The first test failed before the fix.

Residual, documented, not fixed here: a window between `assertModuleCodeTrusted()` and the real
`import()` read remains (attacker with disk write inside the same instant). The structural fix is an
immutable, content-addressed artifact directory that is hashed once and imported from a path
nobody can write to (the Secure Runtime direction); it belongs to Phase 6 below. Revocation in a
second process (worker) lags up to the 30 s record TTL.

RC1-r2: reference `148a236f7` is untouched. The fix is one self-contained commit touching only
`module-trust.js` and its test, so it can be cherry-picked as an r2 patch (`r2.1`) if the owner wants
it in the candidate; no image rebuild is implied by this document.

## 1. Integration state

`main` == `origin/main` (f5cf7f228) before this work; the r2 fixes exist in main as equivalent
commits (4 r2-only commits are CI/installer/rehearsal changes with no overlap with module-trust).
Other sessions have uncommitted work (`docs/audits/content-intelligence-*`,
`scripts/content-certification/vertical-postgrest.mjs`); it was not touched, staged or published.
Nothing was pushed. Extra worktrees under `D:/RacoonDevs/_f1c/*` and three feature worktrees are
other sessions'; left alone.

## 2. Capability matrix (what exists today)

Legend: F functional, P partial, C code-only (ZIP / MCP / developer mode), V visual editor,
E experimental, A absent.

### A. Data model (`defineModel`, Runly ORM, `schema-diff`, `module-schema-migration-service`)

| Capability | State | Notes |
|---|---|---|
| 17 field types (text..richtext, select, multiselect, relation, file, json, color) | F, V | `field-types.js`, FieldSheet |
| Relations in-module and to system modules (contact, hr_employee, inventory_item, vehicle...) | F, V | restrict / cascade / set-null on delete, labels, search; external targets are a closed catalog (`EXTERNAL_RELATION_TARGETS`) |
| Required, searchable, conditional visibility (select/boolean only) | F, V | |
| Unique / composite constraints, indexes, check constraints | P | no first-class declarative support; `unique` only where the generator emits it |
| Formulas / computed / rollup fields | **A** in RME3 | only the Secure Runtime declarative schema has an expression engine (E) |
| Validations beyond type/required (ranges, regex, cross-field) | P | Zod in `validators/` (C) |
| Migrations | F | additive auto; destructive blocked; archived fields panel; backup + restore (`module-backup-service`) |
| Data-level versioning / rollback of schema | P | backup-before-update and restore; no down-migrations |

### B. Visual design

| Capability | State |
|---|---|
| View kinds: ENTITY FORM TABLE DETAIL PAGE DASHBOARD KANBAN CARDS CALENDAR TIMELINE REPORT CUSTOM | F (C for CUSTOM) |
| Layout designer (tabs, sections, conditions) for forms and detail | F, V (LayoutDesignerSheet) |
| Dashboard schema (queries via `module-dashboard-query-service`) | F, V partial |
| Navigation, icons, colors, PWA metadata, home widgets | F, V |
| CUSTOM React screens compiled at install, with `@runly/ui` | F, C only |
| Preview (Builder preview service, `preview-runtime`) | F; Hub preview parity is per toolchain (see docs/developers/index.md) |
| Design review hints (`design-review.js`) | P |
| Per-role view variants, saved filters as view config | A |

### C. Actions

| Capability | State |
|---|---|
| Generated CRUD, soft delete/restore, disable | F |
| ACTION blueprint kind | P: declared in the engine, no visual designer, no standard execution contract |
| Record buttons (custom action on a row) | A as declarative; C via CUSTOM screens + `api/index.js` |
| Bulk actions | A (list selection exists in `RunlyTable`; no action contract) |
| Conditions / confirmations | P (`ConfirmDialog` in code; no declarative `confirm`/`enabledWhen`) |

### D. Events and automations (`runly.automations`, Builder tab, `automation-*` services)

| Capability | State |
|---|---|
| Triggers: record saved, system event (49 catalog events across 15 modules), schedule, per-record schedule, date sources, webhook | F, V (canvas + form) |
| Conditions (5, AND), templates `{{}}`, loops, waits (to 30 d), retries, run history, test dialog, console | F, V |
| Approvals (notification, widget, chat card) | F, V |
| HTTP / webhook steps with connections | F, V (`automation-http-service`, Connections dialog) |
| Cross-module steps through service contracts | F, V |
| Step results feeding later steps | P: "data of a step only from the trigger", no step outputs (documented limit) |
| Branching (if/else) | P |
| Company automations vs module-bundled automations | F, both |

### E. Shared capabilities

| Capability | State |
|---|---|
| Service contracts (`service-contracts.js`, `module-services/*`): calendar, files, notifications, contacts, inventory, projects, ledger, fleet, pfm, chat, calls, documents, work | F, closed catalog, admin-authorized, idempotent, audited |
| Connections (add fields/records to Inventory, Contacts, HR, Projects cards) | F, V |
| Events consumed / emitted by modules | F |
| Capability grants per company with admin authorization | F |
| Official capability catalog queryable from Hub MCP | P (docs yes; machine-readable contract partial) |
| Public links / public pages | F, V |
| Home widgets, document kinds, notification preferences | F |

### F. AI-assisted development (Runly Developer MCP, `builder-ai-draft-service`, `ia.md`)

| Capability | State |
|---|---|
| ZIP with AGENTS.md + docs, external AI prompt dialog | F |
| Hub MCP: docs search/get, validate, build, version, release request, review request, project CRUD | F (sensitive ops need owner approval) |
| `runly_custom_compile` job (CUSTOM screens) | F, separate from declarative `runly_build` |
| Machine-readable **ModuleDefinition JSON Schema** with per-feature capability flags | P (compiler contracts exist; no single published schema + diff of what the connected toolchain supports) |
| Preview artifact the model can inspect (screenshots/DOM) | P (Hub playground; not wired to the model loop) |
| Structured validation errors with fix hints | P |

### G. Lifecycle

| Capability | State |
|---|---|
| Builder project: draft `definition` column, DRAFT/PUBLISHED, unpublished-changes diff | F |
| Publish with preflight, update report, review-before-apply for ZIP | F |
| Backup before update, restore, uninstall dry-run, reset, cleanup registry | F |
| Signed catalog + marketplace (catalog v2, resource catalog, marketplace import gate, Hub marketplace services, reviews) | F |
| Module trust and quarantine | F (this intervention hardened it) |
| Named revisions of a draft, compare any two, restore a draft revision | **A** (single draft; Hub has revisions/versions per project, ERP Builder does not) |
| Staged rollout (company canary), rollback of code+schema as one unit | A |
| Secure Runtime (isolated execution, gateway, declarative v1) | E, disabled; keep disabled |

## 3. Target architecture

Principle: one runtime (RME3), one definition format (ModuleDefinition), one UI library
(`@runly/ui`). The Builder is a *producer* of ModuleDefinition; the engine is the only *consumer*.
Nothing below adds a second runtime.

1. **ModuleDefinition v2 as the single contract.** Extend, do not replace. A versioned JSON Schema
   (generated from the compiler's contracts) is published with a `features` map
   (`{ formulas: 1, actions: 1, bulk: 1, ... }`). The Builder, the compiler, the Hub and MCP all read
   the same map, so "does my toolchain support X" is answered by data, not by prose.
2. **Declarative expressions.** Promote `secure-runtime/declarative/expressions.js` (pure JSON trees,
   bounded nodes/depth/steps, no eval) into `module-engine` as the shared expression language. Used by
   formulas, validations, visibility/enabledWhen, action conditions and automation conditions. One
   evaluator on the API (authority) and the same one in `@runly/ui` for instant feedback.
3. **Computed data.** `formula` fields (stored, recomputed on write, indexed) and `rollup` fields
   (count/sum/min/max over a relation, recomputed transactionally on child write). Stored columns keep
   lists, search and reports cheap; no per-read evaluation.
4. **Constraints.** Declarative `unique` (single and composite, per company, soft-delete aware),
   `check` (expression), and index hints. Generated by `sql-generator.js`, diffed by `schema-diff.js`;
   adding a constraint over existing data runs a preflight that lists violating rows.
5. **Actions as first-class declarations.** `actions[]` on a model: `{ key, label, icon, scope:
   record | selection | list, visibleWhen, enabledWhen, confirm, permission, run }` where `run` is a
   sequence of existing primitives: update fields, call a service contract, start an automation,
   open a view/URL. Executed by one generic route (`POST /<model>/:id/actions/:key`, bulk variant with
   per-row result), always under the caller's RBAC and idempotency key, always audited. Buttons render
   in `RunlyTable`, `RunlyDetail` and `RunlyCrudView` from the declaration.
6. **Automations reuse, extended.** Keep the current editor and runtime. Add step outputs
   (`{{steps.key.field}}`), if/else branching, and an "action" trigger so a button can start an
   automation. Approvals stay as they are.
7. **Capability layer.** A single registry `capability -> contract -> grant`, built from the existing
   service catalog and event catalog, exposed read-only to Builder UI, MCP and compiler (so the
   Builder only offers what the instance and company allow). New official capabilities are added by
   the owning module publishing a contract; consumers never import its internals.
8. **Visual layer separated from execution.** Builder UI state lives in the draft definition only;
   the runtime never imports Builder code. The Builder gets a *design-time* data service (preview with
   sample or real read-only data) and nothing else.
9. **AI development loop.** Contract tools in MCP: `definition_schema`, `capabilities`, `validate`
   (structured errors with JSON pointers and fix suggestions), `preview` (returns rendered
   screenshots and the resolved definition), `diff` (against the installed revision), `prepare_release`.
   The model edits a definition document, not files, for everything declarative; CUSTOM stays the
   escape hatch behind the existing compile job.
10. **Lifecycle.** Draft -> named **revisions** (immutable, content-hashed, stored per project) ->
    published release (signed, goes through trust) -> installed. Update = migration plan (schema diff +
    data steps) + preflight + backup; rollback = restore backup + reinstall previous revision as one
    operation with a report. Immutable content-addressed artifacts also close the validation/use race
    left in Module Trust.
11. **Multi-company and audit.** Every new route resolves tenant context exactly like generated CRUD;
    actions, formula recomputes and automation steps write to the audit trail with revision id.

## 4. Roadmap

Each phase ships usable, verifiable capability. Schema changes are listed. Phases 1-2 deliver the
largest functional jump and have no external dependencies.

**Phase 1 - Data that computes and protects itself (recommended first).**
Deliver: shared expression language in `module-engine`; `formula` and `rollup` fields; declarative
`unique`/`check`; Builder UI (field sheet: expression editor with field picker and live preview,
constraints panel); preflight listing violating rows; docs (`campos.md`, `api-modulos.md`).
Contracts: `features.formulas`, `features.constraints` in the definition schema. Schema: new
`RunlyField` attributes (JSON column additions through forward migration); generated columns per
model through the existing ORM sync. Verify: engine unit tests, schema-diff tests, one disposable
E2E that builds a module with formulas + unique, breaks constraints, and checks API errors and UI.
Why first: every other phase (actions, automations conditions, reports) consumes expressions, and
it is the most requested gap for "real business apps".

**Phase 2 - Actions and bulk operations.**
Deliver: `actions[]` declaration, generic action route (record, selection), per-row bulk result,
confirm/visibleWhen/enabledWhen, buttons in table/detail/kanban/cards, Builder "Acciones" tab,
permission per action. Depends on Phase 1 expressions. Schema: none (definition only) plus an
`action` audit entry type. Verify: contract tests, RBAC matrix test, E2E bulk run with partial failure.

**Phase 3 - Automation graph v2 and capability registry.**
Deliver: step outputs, if/else, action trigger, capability registry endpoint feeding the Builder and
MCP (only allowed services/events offered), date and approval improvements already present are kept.
Depends on 1 and 2. Schema: automation definition version bump with a reader for v1.

**Phase 4 - Design surface.**
Deliver: dashboard widget designer (counts, sums, charts over declared models), saved filters as view
config, per-role view variants, page composition from blocks, navigation grouping; preview with real
read-only data. Mostly UI over existing `DASHBOARD`/`PAGE`/`CARDS` schemas. No schema change.

**Phase 5 - AI development loop.**
Deliver: published JSON Schema + `features` map, MCP tools `definition_schema`, `capabilities`,
structured `validate`, `preview`, `diff`, `prepare_release`; Runly Developer plugin updated to author
definitions instead of files for declarative work. Depends on 1-3 for the features to describe.
Coordination: Hub repo needs the compiler/doc sync steps already in CLAUDE.md.

**Phase 6 - Lifecycle v2.**
Deliver: named immutable revisions of a draft with compare/restore, content-addressed installed
artifacts (closes the Module Trust import race), migration plan + preflight + one-click rollback,
canary installs per company. Schema: `ModuleRevision` table (forward migration), artifact store
layout change. Secure Runtime stays experimental and disabled until this phase makes its artifact
model the default.

## 5. Recommended first phase

Phase 1. Concretely, as the first spec to approve: (a) move the expression evaluator into
`module-engine` with its limits and tests, (b) `formula` field type end to end (definition, SQL
generation, recompute on write, API, table/detail rendering, Builder editor), (c) declarative
`unique`. Rollup and `check` follow in the same phase once (a) and (b) are green.

## 6. Not done / not verified

Capability states come from reading source and docs, not from running every editor flow in a
browser. The Hub repo (`runly-developer-hub`) and marketplace were inventoried by structure and
docs only. Service and event counts are from the catalogs at this commit.

## 7. Phase 1 delivered (2026-12-01): intelligent data models

Status: implemented and verified locally, **not pushed, not published, not deployed**. RC1-r2 and the
(disabled, experimental) Secure Runtime are untouched.

### 7.1 Capabilities

| Capability | Where it lives | Notes |
|---|---|---|
| Shared expression language | `packages/module-engine/src/expressions.js` | one parser, analyzer and evaluator; Secure Runtime (`secure-runtime/declarative/expressions.js`) now delegates to it with its original subset, arities and limits |
| `formula` field | engine `FIELD_TYPES`, compiler, generated service, Builder | stored column recomputed on every write; clients cannot write it |
| `rollup` field | same | count/sum/avg/min/max over a same-module relation, refreshed in the related write's transaction |
| `uniques` | model `uniques` -> partial/composite UNIQUE INDEX | company scoped, soft-delete aware, NULL-safe, DB-enforced |
| `checks` | entity `checks` -> generated `<entity>-computed.js` | boolean expression evaluated on every write (422 + configured message) |
| Feature map | `RME3_FEATURES` / `RME3_ENGINE_CONTRACT.features` and `expressionLanguage` | `{ expressions, formulas, rollups, uniqueConstraints, checks }`, all `1`; also in `GET /module-builder/capabilities` |
| Backfill | `module-computed-refresh-service.js`, called by both publish wirings | recomputes rollups (set-based) and formulas (batched) after an update, only writing changed rows |

### 7.2 Expression language architecture

Two representations on purpose. **Source** is what a person writes (`cantidad * precio * (1 - descuento / 100)`,
function names English, messages Spanish). **Tree** is the stored, serializable, versioned form
(`{ field } | { value } | { op, args }`, `formula: { version: 1, tree }`). `parseExpression` turns source into
a tree, `printExpression` back; only trees are evaluated. The definition stores the source (`expression`) and
the compiler derives the tree, so the two cannot disagree. Layers: `parse` -> `analyzeExpression` (shape, ops,
arity, limits, field references, static types, dependencies) -> `evaluateExpression` (allowlisted ops, step
budget, no `eval`/`Function`, no property access). Types: number, text, boolean, date. Limits: 1000 chars,
200 nodes, depth 32, 1000 steps. Errors are `ExpressionError { code, message, position | path }`. Evaluation is
deterministic (no clock). Money: arithmetic in IEEE doubles normalized to 8 decimals, rounded half away from
zero to 4 on store (`NUMERIC(18,4)`); exact for values below 1e15.

Formula sets (`analyzeFormulaFields`) validate every formula against its siblings, order them stably and detect
direct and indirect cycles; rollups are numeric leaves, and a rollup cannot read a value derived from another
rollup, so formula/rollup cycles cannot be built.

Derived (computed at read) values were rejected: stored columns keep sort, filter, search, pagination and
reports in plain SQL. The cost is the recompute on write and the backfill on update.

### 7.3 Schema changes

No Prisma migration. Model-level additions through the existing ORM sync: `formula`/`rollup` columns
(`NUMERIC(18,4)` / `VARCHAR` / `BOOLEAN` / `DATE` / `INTEGER`), unique indexes `<table>_uq_<name>` (partial
`WHERE "enabled"`, `company_id` first), index inspection and diff now understand partial indexes. A unique index
over existing duplicates is `NEEDS_CHECK`: the plan lists the conflicting groups (`conflicts`: values, count, first
ids) and nothing is modified.

### 7.4 Builder experience

Field type "Calculado (formula)": result type, presentation, expression text area with field / function /
operator pickers inserting at the caret, live status from the same engine, sample inputs and live result.
"Resumen de relacionados": related entity (by relation), calculation, numeric source. Entity "Reglas de datos"
panel: unique values (1-4 fields, message, ignore-disabled) and validation rules with a live "se cumple / no se
cumple" test. Renaming a field rewrites formulas, rules, constraints and rollups; deleting lists what uses it.
The preview computes real formula values from its sample rows. Verified in a browser harness (light, dark, 390 px
phone, no console errors); see 7.8.

### 7.5 Demonstration modules (disposable fixtures, not the official modules)

`packages/module-compiler/src/__tests__/fixtures/{compras,inventario,proyectos}-demo.js`: purchases (subtotal,
total), inventory (unique serial, unique code per branch, stock value, quantity rule), projects (hours rollup, task
count, largest task, progress formula that reads a rollup).

### 7.6 Tests

Engine 10 + 1 (language, limits, hostile trees, cycles, contract); compiler 5 + 5 disposable PostgreSQL 18
(`RUNLY_COMPUTED_TEST_DATABASE_URL`): server-only formulas, concurrent updates, 10 simultaneous inserts with one
winner, tenant isolation, NULLs, disable/re-enable, 20 concurrent rollup writes with no lost update, rollup moves
between parents, permission masking, backfill, duplicate diagnosis and partial-index round trip; desktop helpers 7;
preview 1. Existing suites: compiler/engine 326 (7 skipped without PostgreSQL), module services and Secure Runtime 188, all passing.

### 7.7 Compatibility

Definitions without computed data compile to the same files except: `setXEnabled` of every generated service no
longer 404s when re-enabling a soft-deleted record (it read the row through the enabled-only getter); every other
generated file is unchanged, so existing modules keep working and only differ in package hash when re-published.
Eight definitions found in `modules/custom` still validate and compile (one was already invalid for unrelated reasons).
Secure Runtime declarative schemas behave as before (21 tests).

### 7.8 Pending and limits

- **Developer Hub / MCP**: the Hub compiles against a pinned published toolchain, which rejects `formula`/`rollup`
  (`INVALID_FIELD_TYPE`) until packages are republished and the pin is bumped. `toolchain-compat` should compare
  `engine.features`. After publishing: `node scripts/sync-help-content.mjs` in `runly-web`, then
  `node scripts/sync-mcp-docs.mjs ../runly-web` in the Hub (docs `datos-inteligentes.md` is new). Nothing was published.
- Not exercised against the full ERP stack (API + Supabase + login): the PostgreSQL tests run the generated
  routers and migration planner against a disposable server, the UI ran in a harness.
- Rollups: same module, one level, active records only, no filters, numeric sources. No date min/max.
- Unique constraints cannot include formula/rollup/file/json/multiselect/long text. Checks are not re-run when a
  record is re-enabled (the unique index is).
- A dashboard widget that sums a rollup uses the widget's own permission, not the related entity's.
- Backfill runs after every publish of a module with computed fields (full scan, idempotent); fine at current sizes,
  needs a changed-definition guard for very large tables.
- Public link forms never show computed fields. No visual designer yet for `activeOnly` conflicts beyond the update
  report listing them.

### 7.9 Recommendation for Phase 2

Actions and bulk operations (section 4, Phase 2) now have everything they need: `visibleWhen`/`enabledWhen`/
`confirm` are expressions over the same tree, validated and typed by `analyzeExpression`, and bulk results can
reuse the per-row error shape of `checks`. Do the `features` comparison in the Hub toolchain-compat document
first so authors learn what the pinned toolchain lacks.

## 8. Phase 2 delivered (2026-12-01): actions and business logic

Status: implemented and verified locally (unit, disposable PostgreSQL and a real authenticated run on a disposable
Supabase + API + web stack), **not pushed, not published, not deployed**. RC1-r2 and the disabled Secure Runtime are untouched.

### 8.1 Phase 1 corrections (done before depending on them)

| Point | Result |
|---|---|
| Derived-value security | A rollup, and every formula that reads one (transitively), is restricted to callers who can read the related entity. Generated routes mask it (lists, details, create/update responses, action results) and refuse to sort by it; dashboards, reports and kanban refuse any widget/view that mentions a restricted field in a measure, filter, group or order (`module-derived-access.js`, `FORBIDDEN_DERIVED_FIELD`, 403); validation rules and action conditions cannot read them (`CHECK_READS_RESTRICTED`, `ACTION_READS_RESTRICTED`), because a rejection message would reveal the value. Server side only; tests for permissions and company isolation |
| Decimal semantics | The doubles claim was wrong (`0.1 + 0.2` is only the visible case). Numbers are now exact 8-decimal fixed point in BigInt: exact `+ -`, `* /` rounded half away from zero to 8 places, `ROUND(x, n)` explicit, overflow beyond ±99,999,999,999 and division by zero yield `null`, stored decimals are read as text (never through a double), storage rounds to 4 (`NUMERIC(18,4)`). No decimal library existed in Runly's own code (only transitive `decimal.js` through Prisma, not a dependency of the engine); BigInt keeps the engine dependency-free and browser-safe. Use `decimal` for money, `number` for integers |
| Targeted backfill | After a publish, only computed fields whose definition changed are recomputed: new or edited formulas, formulas reading them, new or edited rollups, rollups over a changed child formula. Visual-only changes recompute nothing. Previous definitions are read before the metadata sync overwrites them; rollups are set-based, formulas are batched (500, id cursor, resumable), only changed values are written, progress is logged every 5,000 rows. Records are never deleted or edited outside computed columns |
| Hub / MCP compatibility | `featureGaps()` / `requiredFeatures()` (compiler) and a Hub copy (`packages/contracts/engine-features.js`) compare the definition against `engine.features`: `TOOLCHAIN_FEATURE_MISSING` with feature, path and remedy replaces the generic type error; the toolchain-compat document gets a features table. The compiled manifest declares `requires.engineFeatures` and `validateManifest` refuses it on an older runtime (`MODULE_REQUIRES_NEWER_RUNTIME`). Hub changes are committed locally in `runly-developer-hub` |

### 8.2 Action contract (`entity.actions[]`, `features.actions` = 1)

One declarative, serializable format reused from the existing `ACTION` blueprint kind (which had no consumers); no second system.
Per action: `key`, `label`, `description`, `icon`, `variant`, `placements` (`row`, `detail`, `bulk`, `toolbar`), `permission`,
`visibleWhen`, `enabledWhen`, `disabledReason`, `params`, `confirm`, `steps`, `success`, `failure`, `after`, `bulk { mode, max }`.
Business steps: `update`, `transition`, `setEnabled`, `delete` (soft), `create`, `automation`. Presentation steps: `openForm`,
`openRecord`, `openView`, `navigate` (module routes only), `message`, `refresh`. Business and presentation never mix. Expressions use the
shared language with a closed context: record fields, `record_id`, `user_id`, `user_name`, `user_is_admin`, `company_id`, `today`,
`selected_count`, `param_<key>`. The definition keeps the text; the compiler parses it into trees (`compileAction`), so text and tree cannot disagree.
Developer reference: `docs/developers/acciones.md`.

### 8.3 Execution

`createActionRunner` (module-engine, ~250 lines, data-driven) is wired by a generated `api/<entity>-actions.js` and mounted at
`GET/POST <entity>/actions[/<key>]` next to the CRUD routes. It never touches Prisma models: every mutation calls the generated entity services
(`updateX`, `createX`, `setXEnabled` with `inTransaction`), so formulas, rollups (refreshed in the same transaction), uniques, checks,
relation integrity, and the record automations of a normal save all run. Authorization: the caller needs the permission of every operation
(`update`/`transition` -> update, `setEnabled`/`delete` -> delete, `create` -> target create, plus `permission`); verified server-side per request, then per
record under a row lock (`FOR UPDATE`), re-evaluating `visibleWhen`/`enabledWhen`. Bulk: at most `bulk.max` (hard cap 100) distinct ids, `partial` (one
transaction per record, per-record result) or `atomic` (all or nothing, others reported `ROLLED_BACK`). Idempotency: `idempotencyKey` claimed under
`pg_advisory_xact_lock`, stored result replayed (`replayed: true`), concurrent duplicates execute once. Audit: one `AuditLog` row per execution (`ActionExecution`,
execution id UUID v7, actor, company, ids, outcome; parameter keys, never values). Automations: writes trigger the module's record automations once; an explicit
`automation` step does not run again an automation that write already started. Execution ids and structured results are the hook for Phase 3 step outputs.
No new queue: work above the cap is not accepted; schedule an automation instead.

### 8.4 Interface and Builder

Runtime: `useEntityActions` (desktop shell) loads the actions the caller may run and adds row-menu items, selection-bar buttons and record-header buttons through
three optional `RunlyTable`/`RunlyCrudView` props; confirmation + parameter dialog (shared `@runly/ui` fields, same validator as the server) and a result dialog that lists every failure.
Presentation actions run in the browser (`openForm` / `openRecord` through the CRUD view's imperative API, `navigate` / `openView` through the router).
Builder: an "Acciones" panel per entity and a visual designer (appearance, placements, conditions with the Phase 1 expression editor, parameters, steps, confirmation,
messages, bulk mode) with live validation by the compiler's own `validateEntityActions`, a button preview and a plain-language summary of what it does and which permissions it needs.
Renaming a field rewrites actions. Verified in a browser harness (light, dark, 390 px) and in the real run below.

### 8.5 Demonstration modules (disposable, in `__tests__/fixtures/acciones-demo.js`)

Purchase requests (approve, reject with reason, cancel atomically, edit, formula amount, notification automation), inventory (activate/deactivate, assign, move, adjust,
unique serial, quantity check), projects (complete/reopen with a single automation run, assign, log hours with rollups, duplicate with a create step).

### 8.6 Tests and real-flow evidence

Engine/compiler/hub-contract unit tests; 4 PostgreSQL suites (actions: permissions, conditions, parameters, audit, partial/atomic bulk, limits, tenant scope, idempotency incl. 6 simultaneous retries,
inventory and project demos); desktop helpers; 610 targeted tests passing (2 pre-existing skips); Hub `toolchain-compat`/MCP suites 27 passing.
**Real authenticated run** (`.e2e/mbn-stack.mjs` + `.e2e/mbn-real.mjs`, Docker Supabase + API + built web on private ports, synthetic company, nothing touching 4010/5173):
28/28 checks: login, Builder project created, validated and **published/installed**, formula/rollup/unique/check through the API, row action, action with a required parameter and confirmation,
bulk approval from the selection bar, partial and all-or-nothing results, idempotent retries, a read-only user (no actions offered, 403, rollup masked, no sorting by it, dashboard widget
refused while the rest of the dashboard answers), an editor user (can update, cannot create), audit rows with user/company/action/result and no parameter values, no page errors.
The run found two real defects that the PostgreSQL tests could not: `pg_advisory_xact_lock` returns `void`, which the Prisma driver adapter cannot deserialize (idempotent actions answered 500;
fixed by casting), and dashboards rejected `SUM` over a rollup/formula (fixed). Not covered in the browser: the Builder screens inside the real shell (they ran in the harness) and phone layout of the generated module.

### 8.7 Schema changes

None in Prisma. New: `module.manifest.js` `requires.engineFeatures`; generated `api/<entity>-actions.js`; `actions` in `ModuleDefinition`. Audit reuses `AuditLog`.

### 8.8 Limitations

- `emit event`: module-declared events are not preserved by ModuleDefinition v1 (`events` is rejected), so actions emit only through automations and the services they call.
- `openRecord` opens the current record; opening a related record, and a toolbar placement button, are validated and accepted by the contract but the generic screen renders row, detail and selection placements only.
- Actions cannot assign computed, file, JSON, multi-select or system-module relation fields (use the form).
- A re-enable action loads disabled records by id, but the list never shows disabled records; use the Desactivados view or the API.
- Hard cap 100 records per call; the explicit limit is the answer to "large jobs" (no new queue). Idempotency claims older than 5 minutes are treated as abandoned.
- No generic export endpoint exists for module records; nothing to mask there. Search uses text fields only, never derived values. SDK and the ERP's own MCP do not expose actions yet.
- The Hub copy of the features table is a manual mirror until the pinned toolchain exports `featureGaps`.

### 8.9 Package publication plan (not executed)

1. Publish `@runly-mx/module-engine`, `module-compiler` (and `core` if its pin changes) with the same source revision; the manifest `requires.engineFeatures` makes older ERPs refuse new modules instead of half-installing them.
2. In `runly-developer-hub`: bump the three pins and `shared-packages.lock.json`, delete the local detection in `packages/contracts/engine-features.js` in favor of the compiler export, run `node scripts/sync-mcp-docs.mjs ../runly-web` (pages `datos-inteligentes` and `acciones` are new).
3. In `runly-web`: `node scripts/sync-help-content.mjs`.
4. Deploy the ERP first (so installs accept `requires`), then the Hub.

### 8.10 Recommendation for Phase 3

Automation graph v2 on top of what now exists: step outputs (`{{steps.key.field}}`) fed by the structured action results and execution ids, if/else branching using the same condition language, and an `action` trigger so a button can start a multi-step flow with its parameters. Do the capability registry (what the Builder may offer per company) next, since the action designer currently lists only the module's own automations.

## 9. Phase 3 delivered (2026-12-01): connected automations and shared capabilities

Phases 1-2 were published as shared packages (`0.1.0-source.5391826cbeab946d8bef7da9d29c02173c35d93d`, 8 packages, workflow run 46783462580). Hub adoption of that pin is **blocked**: the registry read token available here is rejected (401); the published tarballs were verified functionally instead.

**Delivered** (engine features `automationRefs`, `capabilityRegistry`, `customEvents` = 1, in `RME3_FEATURES` and manifest `requires.engineFeatures`):
- Step results `steps.<id>.<key>` (typed, lane-scoped, validated at compile time: missing, future, other-lane references rejected; a reference missing at run time fails the step).
- Conditional branches with the shared expression language (decimal text read as numbers when used numerically).
- Action trigger: the button starts an automation with only declared context; services run as the person before waits; the worker re-checks permissions on resume (`PERMISSION_REVOKED`).
- Persistence of results/identity/guard in the pending job; idempotency scoped to company + person + entity + action + key, request content fingerprinted by SHA-256 (`IDEMPOTENCY_KEY_REUSED`), concurrent retries execute once.
- Side effects: automations start after commit; custom events go through the outbox inside the transaction.
- Capability registry (`GET /module-builder/capability-registry`, SDK `builder.capabilityRegistry`): projection of the existing service contracts with per-company state; provider availability revalidated per call.
- Custom events (`customEvents`, `emit` step, namespaced `<moduleKey>:<key>`).
- Designer: action trigger, step ids, expression branches, reference errors before save, registry-driven service picker. Phase 2 leftovers closed: toolbar placement, `openRecord` for relations, SDK `moduleActions`.

**Verified** with a real authenticated run on a disposable stack (35/35 checks): Builder create/validate/publish, registry states, branch taken/skipped, typed reference reaching a real service, worker killed and restarted mid-wait, permission revoked during a wait, idempotent replay/reuse/4 concurrent retries, outbox events, partial bulk, tenant isolation, reader without action, SDK, audit, Builder and generated module on desktop and emulated phone. The real run found two defects (generated runner dropped action context; numeric text compared as string) fixed in 19a4594d8.

**Limitations**: actions are not exposed through MCP (needs the approval flow and the 100-record limit; no new queue was added); the three demo fixtures with purchases/inventory/projects flows were not added as separate fixtures (the E2E module covers purchases, contacts and notifications); outbox delivery is at-least-once; the execution view shows paths and skipped steps but was not redesigned; custom-event consumers across companies are not covered.

**Phase 4 recommendation**: MCP exposure of actions with the existing approval flow, then the page designer.

## 10. Phase 4 delivered (2026-12-02): visual application designer

**Toolchain in the Hub.** Not adopted from the registry: the read token available here (gh `repo`/`workflow` scopes, `~/.npmrc` entries) gets 401 from GitHub Packages and `gh` lacks `read:packages`; no other legitimate credential exists. The Hub still runs the `fd16dc5` pin. The 8 tarballs of the official run for `f8974f924` were downloaded from the workflow artifact, but installing them also needs the registry for their aliased deps, so only local compatibility is claimed (Hub contracts mirror `pages`; MCP docs synced). Effective adoption needs a reader token for `@runly-mx` and `pnpm shared:adopt --manifest` after the Phase 4 packages are published.

**Contract.** View kind `COMPOSED`, engine feature `pages` = 1 (`requires.engineFeatures.pages`). Serializable node tree (no JS/CSS/SQL), 18 components in one registry (`PAGE_COMPONENTS`, `describePageComponents()`), route parameters (`/:id`), per-device `visible`, responsive `span/order/columns {base,md,lg}`, data via the dashboard source contract, actions via `entities[].actions`. Existing 11 view kinds untouched; no migration. Reference validation in the compiler (entities, fields, actions/placements, target pages, parameters). Doc: `docs/developers/paginas.md`.

**Runtime.** One renderer (`RunlyPage`) for installed module, Builder preview and designer. One authorized request per page (`POST /modules/:key/pages/query`) reusing the dashboard query service (company scope, derived-field guard, bounded limits, server paging); typed params. Pages outside the menu are authorized through manifest `routePermissions` -> `authorizedRoutes`.

**Designer.** Builder tab "Paginas" (lazy chunk ~34 kB): palette, tree, canvas with desktop/tablet/mobile, registry-driven inspector (data, filters, actions, visibility), undo/redo, live validation list. Preview uses synthetic data; no mutations.

**MCP.** ERP MCP domain `runly_core_*` (`core:read|write`): `module_actions_list`, `module_action_eligible`, `module_action_run`. Prepare -> web approval -> commit through the existing flow; the approval fingerprint covers module, entity, action, records (with versions), parameters, identity, company; execution goes through the module's own route (permissions, conditions, 100-record cap, idempotency key derived from content, audit). Runly Developer authors the same `COMPOSED` structure.

**Events.** At-least-once documented; consumers use `<automation>:<eventId>` / `idempotencyKey`.

**Verified** (real authenticated run on a disposable stack, 42/42, `.e2e/mbn-p4.mjs`): import and validate the demo app (assets and maintenance: formulas, rollups, uniques, checks, actions, automation, custom event, 3 pages), unsafe page rejected and unpublishable, publish, unique/check/formula/rollup behaviour, page data in one request, route params, SQL-injection param, paging, tenant isolation, single/replayed/partial-bulk actions, outbox event, components refresh, limited identity (403 / no derived data / no action), definition round trip, Builder designer in the real shell (tablet/mobile canvas, insert+undo, preview), installed pages at 1440/820/390 without horizontal overflow, device-based visibility. Defects found by the run and fixed: pages outside the menu were "Acceso restringido".

**Limitations.** Not run end to end: ERP MCP over OAuth with a real client (unit-tested with a stubbed module route); Hub adoption from the registry; designer drag-and-drop (insertion is by button/selection plus up/down); no multi-select or copy between pages; select values show humanized option values (forms carry no labels); `openForm` buttons navigate to the entity create route; designer does not show the Hub playground; Hub full suite has unrelated failures in 126 MiB Atlas template tests (not investigated).

**Phase 5 recommendation**: revisions/rollback of applications, migrations, Hub toolchain adoption with a reader token, AI-assisted authoring loop over the preview.

**Published**: ERP `e0682c430`; 8 shared packages `0.1.0-source.e0682c4307989e94c6f53087ae68126cd3985a26` through the official workflow (run 46806232133, prepare and publish green; an earlier run on `328e8b1bd` failed in prepare because `@runly/ui` did not declare `@runly/module-engine`, fixed in `e0682c430`). Hub `324bf94`, runly-web `82c1c03` (no deploy workflow in that repo; nothing deployed). Hub adoption of this pin remains blocked by the registry read token (401).

## 11. Phase 5 delivered (2026-12-02): application lifecycle and AI authoring

**Hub toolchain: adopted from the registry.** The local token still gets 401, but the Hub's own `shared-packages-clean.yml` runs in Actions with the native `GITHUB_TOKEN` (`packages: read`). It was dispatched with the published manifest of `0.1.0-source.e0682c430...` (run 46809509102): `pnpm shared:adopt`, frozen install and `shared-packages.test.js`/`shared-registry.test.js`/`toolchain-compat.test.js` passed, the adopted locks were downloaded from its artifact and committed (Hub `ee28c26`), and a second dispatch with empty inputs re-verified the committed pins (run 46809887340, green). The hand-kept feature tables in `packages/contracts/engine-features.js` were removed: detection and the capability table come from the toolchain. Limit: the Hub's wider test suite is not run in that workflow and cannot run on this laptop (no read token for the registry), so Hub test results beyond the two registry workflows were not obtained. The 126 MiB Atlas template failures were not investigated (not in the adopted-pin path).

**Revisions.** `module_builder_revision` extended (name, description, kind NAMED/PUBLISH/RESTORE, source revision, contract version, required features, draft version); database triggers make saved revisions immutable and undeletable (except with their project). Restore creates a new draft and a RESTORE entry. `module_builder_project.draft_version` + one-statement compare-and-write: concurrent saves yield one winner and `409 BUILDER_DRAFT_CONFLICT` with the server draft.

**Semantic diff** (`diffDefinitions`, shared package): entities, fields (rename by `fieldId`), relations, formulas, rollups, uniques, checks, actions, automations, events, capabilities, pages, components (move/add/remove by node id), navigation, permissions; impact visual/compatible/backfill/migration/destructive/incompatible plus `preflight`. API `GET /diff`, SDK `builder.diff`, Builder "Versiones" tab, Hub tool `runly_revision_diff`.

**Updates.** `POST /update-plan` is a dry run (diff, reversibility, verified migration report, blockers). Publishing writes an update run (PLANNED, MIGRATED, INSTALLED, VERIFIED), at most one RUNNING per module (partial unique index), stale runs become INTERRUPTED. Migration, backup and data stay in the existing single transaction: a blocked update leaves data, columns and installed version untouched. Not done: batched backfills for very large tables (formula recalculation still runs inside the update transaction), and automatic resumption of an interrupted run (reported, never resumed).

**Automations.** Parked waits and approvals carry `defHash`; on resume under a changed definition the run stops with `AUTOMATION_DEFINITION_CHANGED` (run status cancelled). Permission re-check on resume unchanged.

**Rollback guarantees** (stated in the plan): restore revision = draft only; publish an older revision = definition and code, added columns archived; data lost by a destructive change is recovered only from the pre-update module backup; external effects are not reverted. No full multi-company database restore is used.

**Designer.** Drag and drop (palette -> tree, reorder, move between containers) with @dnd-kit, multi-select (Ctrl/Shift), copy/paste across pages (localStorage), duplicate, group into section, Delete; all with button/keyboard alternatives and undo/redo. Drops only produce (parent, index); the pure operations enforce child rules and no cycles. Select values show humanized option values (forms carry no declared labels).

**MCP.** Real OAuth (register, PKCE, consent, token) and the official SDK client against the real API: discovery, eligible records, prepare, web approval, commit, rejection, changed parameters (new proposal), record changed after approval (void), expired approval, idempotent retry, audit, 100-record cap, invalid parameters, other company, a person without permissions (cannot discover or propose), permissions revoked between approval and commit, grant revocation (only the owner can revoke). A third-party client (ChatGPT/Claude app) was not used: that acceptance remains with the owner. Hub tools `runly_revision_diff` and `runly_revision_patch` (set/add/remove addressed by stable identity, 50 operations, same validation and revision history) were added with unit tests of the patch engine only; they were not exercised against a live Hub because the Hub's integration suite needs the registry toolchain.

**Verified** (real authenticated run on a disposable stack with the ERP MCP enabled, 75/75, `.e2e/mbn-p5.mjs`): import, named revision, publish v1 with run log, immutability and undeletability in PostgreSQL, simultaneous saves, additive v2 (diff, plan, apply, records kept identical, formula recalculated, new action and page), parked automation stopped, incompatible v3 (diff destructive, plan blocked, publish rejected, data/columns/version unchanged, run FAILED), interrupted and concurrent updates, restore (stale version rejected, RESTORE entry, installed version unchanged, restored draft diff = none), tenant isolation, limited identity, MCP scenarios above, Builder UI (Versiones tab, plan, diff, conflict dialog, drag and drop, copy/paste, group, undo, dark mode, phone without overflow). Defects found by the run and fixed: revisions could be deleted one by one; the update plan exposed no blockers; the semantic diff did not normalize both sides.

**Limitations.** Hub live tools untested (see above); no batched backfill; interrupted runs are not auto-resumed; copy/paste uses localStorage (same browser); "revert update" restores definition and code, not data, unless the pre-update backup is restored by an administrator; drag and drop works in the tree (the canvas selects, it does not drag).

**Phase 6 recommendation**: immutable compiled artifacts per revision (the hashes, `contractVersion` and `requiredFeatures` are already stored), staged rollout per company, batched backfills with checkpoints, and the custom-code execution contract.

## 12. Phase 6 delivered (2026-12-02): trusted application runtime and closure

Module Builder Next is closed as a functional, secure and maintainable product. Phases 1-6 are implemented, published and verified; the declarative builder does not depend on arbitrary code execution.

### Final capabilities
Smart data models (formulas, rollups, uniques, checks) - declarative actions with bulk operations - connected automations, custom events and a capability registry - composed pages with 18 components, responsive layout, data binding and a visual designer (drag and drop, multi-select, copy/paste across pages) - immutable named revisions, restore as draft, semantic diff with impact, optimistic draft concurrency - update plan, update run log, one update at a time per module - **immutable content-addressed artifacts**, staged per-company activation, persistent checkpointed backfills - ERP MCP actions with approval bound to the exact content - Runly Developer authoring tools.

### What Phase 6 added
- **Artifacts** (`module_builder_artifact`): every file with its SHA-256, the directory hash Module Trust approves, the revision it came from (hashes, engine version/features, contract), status CANDIDATE/ACTIVE/SUPERSEDED/REVOKED. The database makes the row immutable and undeletable (except with its project), allows one ACTIVE per module, and makes a revocation final. A read-only copy lives in `modules/.artifacts/<module>/<hash>`.
- **Module Trust residual closed to its irreducible core.** The execution gate (`assertModuleCodeTrusted`, used by every API and worker `import()`) now computes the hash from the bytes and reuses it for at most 2 s; metadata (size, mtime, ctime, inode) is only an optimization for per-request bundle checks. Revocation is read from the database at every gate (no 30 s lag between API and workers). What remains: a process with write access to the code directory can swap a file between the verification read and the `import()` read; the code is then detectable and repairable from the store, and removing the window needs a code directory the API process cannot write (deployment, not product).
- **Activation before and after**: the installed code is verified against the artifact, marked ACTIVE, verified again; a failure restores the previously verified code instead of leaving unverified code installed.
- **Per-company activation** (`module_company_activation`, staged `rollout: { stages }`): each company is verified (code = artifact, tables present, company enabled) and ends ACTIVE, HELD or PENDING; a failed stage halts the rest; HELD/PENDING companies get `423 MODULE_ACTIVATION_HELD` and also lose the module in their menu. Because code and schema are installed once per instance, "independent versions per company" means independent activation of one verified combination, not two versions running side by side. Previous versions are kept as artifacts (restorable code, refused when the schema moved on destructively).
- **Backfills** (`module_backfill_job`): batched (500), cursor checkpointed in the same short transaction as each batch, one open job per table (partial unique index), 60 s lease, resume at API boot or on demand, idempotent. Rollups are now per batch instead of one statement over the table.
- **Worker fix found by acceptance**: a quarantined or revoked module made `runJob` throw before its try block, leaving parked runs `running` forever; it now fails the job (retry with backoff) with the quarantine message.
- **Secure Runtime**: left experimental and disabled by default (`RUNLY_SECURE_RUNTIME=experimental`); its gate and gateway tests pass (23/23). It does not meet the bar for running arbitrary custom code (declarative packages only, owner-granted capabilities, no per-company resource accounting in the product); it is not enabled and nothing in this program needs it.

### Recovery guarantees (explicit)
| Situation | Recovery |
|---|---|
| Installed code altered | Automatic detection from bytes; restore the verified artifact (code only) |
| Bad artifact | Revoke (immediate for API and workers); restore a previous artifact if the schema is compatible |
| Interrupted update | Marked interrupted; backfill resumes from its checkpoint; migration is atomic |
| Data lost by a destructive conversion | Only from the pre-update module backup; restoring code or definition does not bring it back |
| External effects already executed | Not reverted |

### Developer Hub and MCP
- Toolchain: adopted from the registry through the Hub's own Actions workflow (`GITHUB_TOKEN`), twice (`e0682c430`, `5c850d95d`); locks committed (Hub `ee28c26`, `ed1c1bd`).
- New verification-only workflow `hub-tests-registry.yml` runs the Hub suite against the registry toolchain (the laptop cannot). Full suite result: **819 tests, 763 pass, 37 fail, 19 skipped** (57 failures at the first run). Classification of the 37:
  - **16 CI environment** (marketplace validator image absent, `git` and file permissions in the runner, Atlas block validator unavailable): not product defects.
  - **12 missing dependencies or checkout** (`sharp`, `esbuild`, `vite`, sibling ERP checkout absent in the job). The **126 MiB audio/video template test fails with `Cannot find module 'sharp'`**: a missing optional dependency in that job, not a memory limit and not a defect of the template path.
  - **4 test files reported as failed** only because they contain the subtests above.
  - **5 Hub compatibility gaps (real, not critical)**: the Hub capability matrix, Playground projection and Studio editors do not know the Phase 1 field types `formula` and `rollup`, nor the Phase 4 view kind `COMPOSED`. They affect the Hub Playground/Studio previews, not installation or the ERP. Not fixed (product work, deliberately outside this closure).
- The two authoring tools (`runly_revision_diff`, `runly_revision_patch`) are **optional** (`MCP_LIFECYCLE_TOOLS=true`), like the Marketplace resource tools, so the submitted connector inventory (21 tools) is unchanged. They are verified over the real MCP protocol with the in-memory transport (absent when off, present with exact scopes, scope check before access, patch saves one validated revision and reports the impact, a failing batch saves nothing, diff classifies a destructive change). A live authenticated Hub project and a ChatGPT/Claude client were not exercised: that acceptance stays with the owner.
- The ERP MCP (actions) was accepted over real OAuth in Phase 5 and re-run on the final code.

### Final acceptance (one disposable stack, real PostgreSQL, authenticated, final code)
Scripts `.e2e/mbn-p6.mjs`, `mbn-p4.mjs`, `mbn-p5.mjs` on the same stack with the ERP MCP enabled: **27/27, 42/42 and 74/75**. The one p5 miss is an outdated expectation: publishing now adds the `ARTIFACT` and `ROLLED_OUT` checkpoints (the stored run is `PLANNED,MIGRATED,INSTALLED,ARTIFACT,ROLLED_OUT`, status SUCCEEDED, phase VERIFIED); the expectation was updated and the script not re-run. Phase 6 checks: artifact linked to its revision with provenance; manifest equal byte for byte to the installed code; the database rejects tampering with, deleting, a second active and reactivating a revoked artifact; read-only store; a same-size rewrite with restored timestamps detected; restore from the verified store; revocation stops a parked automation in the worker; staged rollout halts on a failed first stage and a held company cannot run the module; resuming activates both; 1,250 records of two companies recalculated in batches with correct values and conserved data; an interrupted job resumed from its checkpoint (earlier rows untouched, later rows fixed); two simultaneous resumes take the lease once; repeating is idempotent; cross-company isolation; the Versiones tab shows artifacts and activations. The phase 4 and 5 scripts re-ran the pages, designer, lifecycle, conflicts, migrations and MCP scenarios on the same code.

### Production blockers
None identified in the product. Operational prerequisites outside this program: physical device tests, legal review and an update rehearsal from a production copy (deferred by decision); and a code directory not writable by the API process if the residual verify/import window must be eliminated.

### Defects versus experience improvements
- **Critical defects open:** none known.
- **Compatibility gap (non-critical):** Hub Playground/Studio lack `formula`, `rollup` and `COMPOSED`.
- **Experience improvements (optional, future):** drag and drop inside the canvas (today the tree), select option labels (forms carry no declared labels), backfill progress in the UI, a visible resume button for held activations, a live Hub tool exercise with a third-party client, an unwritable artifact directory at OS level.
