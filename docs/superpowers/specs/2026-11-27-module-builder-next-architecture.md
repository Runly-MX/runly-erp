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
