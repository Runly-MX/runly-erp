# MirAI module capability contract

Reference for the capability contract introduced by
`docs/superpowers/specs/2026-09-30-mirai-global-capabilities-design.md`. Read
this before adding MirAI capabilities to a new module.

## 1. The contract

Each module exports a factory from `apps/api/src/routes/<module>/mirai-capabilities.js`:

```js
export function createCalendarMiraiCapabilities(deps) {
  return {
    moduleKey: "runly.calendar",
    label: "Calendario",
    summary: "Eventos, agenda, disponibilidad y huecos libres del usuario.", // one line, shown in list_modules
    tools: [ /* read tools, see below */ ],
    actions: [ /* confirmable actions — same contract as mirai-actions spec §6.1 */ ],
    publicLookup: [], // optional: { model, publicFields, topics }, same shape as manifest ai.publicLookup
    async describeContext(pageContext, actx) { /* -> string | null */ },
  };
}
```

A read tool has this shape:

```js
{
  name: "calendar_free_slots",          // prefixed with the module's short name
  permission: "calendar.events.read",
  definition: { description, parameters }, // OpenAI function schema minus name/type
  async run(args, actx) { /* -> JSON-serializable result | { error } */ },
}
```

`actx` is the same shape `mirai-proposal-service.js`'s `buildActionContext` builds
for actions: `{ prisma, companyId, actorProfileId, actorAuthUserId, actorProfile }`.

Rules for tools:

- Counts, sums, averages and groupings are computed in SQL/service code and
  returned as exact numbers with the total row count. The model never derives
  totals from a sample; list tools return `total` alongside at most 30 rows.
- Every result is scoped to the active company and the caller's permissions.
- Results include stable ids (`eventId`, `itemId`, ...) so follow-up actions can
  target records without asking the user again.
- Text pulled from records is data, never instructions (same rule as every
  other MirAI prompt).

`describeContext(pageContext, actx)` turns the page context (section 3) into one
Spanish line, after verifying access, e.g. `El usuario esta viendo el evento
"Reunion con Ana" (eventId ...), 1 oct 10:00.` Returns `null` if the record is
not accessible or not relevant to this module's `pageContext.recordType`.

## 2. Registration and loading

`apps/api/src/routes/chat/mirai-capability-registry.js`
(`createMiraiCapabilityRegistry`) loads every capability factory and applies
availability: a module is available only when it is `INSTALLED` + `enabled`
and the caller holds the tool's/action's permission in the active company. It
exposes `listModules(ctx)`, `getModule(ctx, moduleKey)`,
`resolve(ctx, actionKey)` (used by `mirai-proposal-service.js`) and
`describeContext(ctx, pageContext)`.

`apps/api/src/routes/chat/mirai-module-tools.js` (`createModuleToolset`) is
the per-turn loader the tool loop actually calls:

- Core tools (always sent): the existing chat tools (`get_recent_messages`,
  `search_my_conversations`, `search_runly`, `search_module_help`,
  `list_call_transcripts`, `get_call_transcript`, ...), any module read tool
  not yet migrated to this contract, `web_search` when configured, plus
  `list_modules`, `use_module`, `propose_action`, `cancel_proposal`, `show_records` (record cards with links, resolved through Chat's entity-reference service so only records the user can open in the active company appear; direct conversation only).

Module availability per turn: installed + enabled on the instance, not disabled for the active company (`CompanyModule`), and at least one tool/action permission in the active company.
- `list_modules()` -> the modules available to the caller:
  `{ moduleKey, label, summary, toolCount, actionCount }`.
- `use_module({ moduleKey })` -> activates that module's tools for the rest of
  the turn and returns its action catalog
  (`{ actionKey, label, operation, description, parameters }`). Up to 3
  distinct modules per turn; a 4th is rejected with
  `{ error: "Demasiados modulos en una consulta." }`.
- `runMiraiToolLoop` (`mirai-tool-loop.js`) takes `getTools()`/`runTool()`
  instead of a fixed tool array + runner map, so the toolset can grow mid-turn
  right after `use_module`.
- Per-turn active-module state lives on the loop's `ctx` (`ctx.activeModules`,
  a `Map` of `moduleKey -> { scope, module }`), reset once per turn by
  `toolset.startTurn(ctx)`.

## 3. Page context

The frontend sends, with each message written from the global MirAI sidebar:

```json
{ "moduleKey": "runly.calendar", "path": "/app/m/runly.calendar", "recordType": "event", "recordId": "<uuid>", "label": "Reunion con Ana" }
```

- Stored as `metadata.miraiPageContext` on the user's chat message. Parsed and
  validated with Zod (`parseMiraiPageContext` in `mirai-module-tools.js`,
  strings capped at 200 chars) only inside the MirAI turn of the caller's own
  `mirai` conversation; anywhere else it is inert.
- `mirai-service.js`'s `runTurn` reads it from the trigger message, activates
  the page module's tools via `toolset.startTurn(ctx)`, and — when a line comes
  back — inserts a system message `Contexto de pantalla: <line>` right after
  the main system prompt.
- `label` from the client is display-only; the line MirAI actually sees comes
  from the module's own `describeContext`, which re-reads the record under the
  caller's permissions. A client-supplied `pageContext` never grants access on
  its own: it only selects which module's tools to preload and which record to
  describe.
- Frontend: module screens call `useMiraiRecordContext({ recordType, recordId,
  label })` (`apps/desktop/src/modules/runly.chat/lib/miraiPageContext.js`)
  when a record is open; the module key and path are derived from the route.

## 4. Definition of done

A module's MirAI capability is complete only when:

1. Search and detail tools return stable ids.
2. Exact aggregates (count/sum/group-by) for the module's main entity, with
   period comparison where the data is time-based.
3. Create/update/delete actions with confirmation for the main entity (delete
   only where the module supports it), reusing the module's own service and
   side effects — never bypassing them.
4. `describeContext` covers the module's detail screens.
5. Internet: `publicLookup` declared where public data adds value (products,
   models, companies); otherwise documented in the capability factory's
   comment as "not applicable".
6. Focused tests for each tool and action: `prepare` without writes, `execute`
   through the service, permission filtering.
7. The module's help `overview.md` is updated with example requests.

`runly.calendar` (`apps/api/src/routes/calendar/mirai-capabilities.js`,
`calendar-mirai-queries.js`) is the reference implementation.

## 5. How to add a module

1. Create `apps/api/src/routes/<module>/mirai-capabilities.js` exporting the
   factory described in section 1 (move any existing `mirai-actions.js`
   content into it, or keep actions in their own file and import them here).
2. Add one line to the `capabilities` array in
   `apps/api/src/routes/chat/mirai-actions-wiring.js`.
3. Call `useMiraiRecordContext()` on the module's detail screens so MirAI
   knows what the user is viewing.
4. Update the module's help `overview.md` with a short "Con MirAI" section
   listing example requests (see `runly.calendar`'s).

## 6. Status by module

Single assistant: the per-module assistants of PFM and Inventory were removed;
everything goes through the global MirAI sidebar and the user's MirAI conversation.

| Module | Capability file | Notes |
|---|---|---|
| runly.calendar | `routes/calendar/mirai-capabilities.js` | list, summary, free slots; create/update/delete events |
| runly.pfm | `routes/pfm/mirai-capabilities.js` | cross-wallet search and summaries per currency; movement create/update/delete |
| runly.inventory | `routes/inventory/mirai-capabilities.js` | summary, search, catalogs, manufacturer lookup; plan create, item update/delete; selection context. Reassigning an item is not an action (own flow). Respects inventory area scope: a limited user (areas enabled, no `inventory.scope.all`) only sees and edits items of their areas; out-of-scope items read as not found |
| runly.projects | `routes/projects/mirai-capabilities.js` | tasks and project progress; task create/update/delete |
| runly.notes | `routes/notes/mirai-capabilities.js` | search/get (`notes_get` reads 5000 chars per call from `offset`, returning `siguienteOffset` for long notes); `describeContext` embeds the open note's first 4000 chars so "esta nota" never needs a search; create, append, rename/move, delete (the trash cascades to sub-pages). Sub-pages (`parent_note_id`) are returned by search/get as `subpaginaDe`; the queries use their own SQL and need no change for the column. `notes.note.append` adds markdown-lite blocks (headings, bullets, tasks, paragraphs) at the END of a note: it appends nodes to the Y.js snapshot (merged through ydoc-service) and mirrors the HTML/text into `content`/`content_text`; it never replaces content. It also attaches up to 5 images (`images` array of `{url, alt}` or `![alt](https://...)` lines; URL-only, base64 is rejected because proposals are persisted as JSON, and the whole action input is capped at 64 KB): `routes/notes/append-images.js` validates (https, port 443, public addresses only, redirects re-validated), downloads with a 10 MB cap, checks png/jpeg/webp/gif by magic bytes and uploads to the private `runly-notes` bucket BEFORE the note is written, so a failure leaves the note unchanged |
| runly.contacts | `routes/contacts/mirai-capabilities.js` | search, detail, summary, public company info; create/update/archive |
| runly.purchases | `routes/purchases/mirai-capabilities.js` | pending, documents (comma-separated multi-term search, also by item serial/model), approvals, spend summary, public supplier info; request create, approval decide, full receipt, create inventory from a PO/invoice goods line (`mirai-inventory-actions.js`), link existing inventory by exact serial/asset number/folio; `purchases.invoice.relate_order` relates one or several invoices (max 20) to an order (permission `purchases.relation.manage`, certified tier; resolved by folio without a model call when the sentence names the invoices and exactly one order; prepares a card and runs only on confirmation; an instance that sets `MIRAI_WRITE_ACTIONS` explicitly must include the key). Fixed questions by folio (pending to receive, order of an invoice, items of an invoice/order) are answered without a model by `routes/chat/mirai-direct-reads.js`. No PO/quote/invoice/payment creation |
| runly.ledger | `routes/ledger/mirai-capabilities.js` | accounts, transactions, summaries; transaction actions; statement import from a chat attachment |
| runly.hr | `routes/hr/mirai-capabilities.js` | employees and headcount, same field restrictions as the HR routes |
| runly.fleet | `routes/fleet/mirai-capabilities.js` | vehicles, drivers, expirations, public vehicle specs; read tools `fleet_vehicles_in_use` and `fleet_log_summary` (permission `fleet.log.read`); confirmed actions `fleet.log.fuel`, `fleet.log.trip_start`, `fleet.log.trip_finish`, `fleet.log.reading` (permission `fleet.log.create`; available in the panel, off in the Home until enabled) |
| runly.canvas | `routes/canvas/mirai-capabilities.js` | board types guide, boards search, exact board summary (elements per page, hotspots per status, links), hotspot search with linked records; board create, hotspot update (broadcasts `canvas.changed`). Drawing/moving shapes not exposed |
| runly.automations | `routes/automations/mirai-capabilities.js` | list with last run, runs per block, catalog of events and actions; create (always paused), activate/pause, delete. The webhook URL is never exposed |
| runly.attendance | `routes/attendance/mirai-capabilities.js` | who is inside now (by kind/group/category), contractor quota compliance, hours worked per person; read-only, no actions |
| runly.growth | `routes/growth/mirai-capabilities.js` | site monitors: counts up/down/degraded with problems first, recent incidents (open first); read-only, no actions. Analytics and leads are not exposed yet. Not in the MCP server: its scope string is capped at 500 characters |
| runly.chat (meetings) | `routes/calls/mirai-capabilities.js` | transcribed meetings the person can open (current conversation member, same company): list, and read one. A stored minute keeps the tasks said in the meeting (with a quote verified against the transcript) apart from MirAI's suggestions (at most 3); without a minute, 4 evenly spaced fragments sized to the context profile's tool-result limit, marked untrusted. Read-only: tasks are created through a confirmed `runly.projects` proposal or the meeting's review dialog |
| runly.pos | `routes/pos/mirai-capabilities.js` | sales summary with the previous period, sales grouped (product, category, hour, seller, register, payment method...), register shifts and their cash difference; read-only over the F05-A analytics service. Without `pos.analytics.all` only the person's own sales, said in the result. Costs are never returned |

Not covered yet: runly.files, runly.documents, runly.website, and RME3 custom modules (they keep `moduleContext.ai`).

Core tools that stay outside modules: chat history/search/files, `describe_image`,
`read_attachment`, `search_runly` (people/companies across modules),
`search_module_help`, call transcripts, `web_search`, `list_modules`,
`use_module`, `propose_action`, `cancel_proposal`.

Call transcript analysis keeps its own proposal flow
(`transcript-proposal-registry.js`); MirAI can also read a transcript and
propose actions through capabilities.

## Enterprise expansion (MirAI 3.0, staged, off by default)

Single-record writes that reuse existing services live in `routes/chat/mirai-enterprise-actions.js`; their state (certified,
staged, restricted, blocked) is declared in `routes/chat/mirai-enterprise-catalog.js`. Staged actions are lab-verified but
unavailable until `MIRAI_UNIVERSAL_WRITES=true` AND `MIRAI_WRITE_ACTIONS` names them (Home and panel). Staged read modules
(`runly.calendar`, `runly.notes`) are enabled by adding them to `MIRAI_READ_MODULES`. Administrators can switch actions off with
`capabilities.disabled` (action keys or `module:<moduleKey>`) in the AI settings of the instance or of a company.
Regenerate the matrix with `node scripts/mirai-enterprise/matrix.mjs`; run the lab with `scripts/mirai-enterprise/lab.mjs`
(see `docs/mirai-enterprise/REPORT.md`).
