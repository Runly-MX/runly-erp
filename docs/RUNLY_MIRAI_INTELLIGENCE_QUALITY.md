# Runly Home 3.0 / MirAI 2.0: intelligence quality (diagnosis and closure)

Date: 2026-12-07. Scope: why MirAI answered "Esta pregunta necesita mas contexto del que puedo usar en una sola
respuesta" to "Hay una laptop que termina en 52NT al final", and what makes the existing pieces (deterministic search,
federated search, Content Intelligence, Context Builder, tool loop) work together. No new provider, index, service or
framework was added. All work is local and unpushed; nothing was published or deployed. No paid call was made: every
generative step ran against a loopback simulator.

## 1. Root cause of the production error

The text is `BUDGET_TEXT` in `apps/api/src/routes/chat/mirai-home-turn.js`, returned when the tool loop's operation
budget (`createOperationBudget`, `services/ai/context-builder.js`) refuses a round. It was not the provider, the
Economy profile's model, OpenRouter, the classifier or an API error. Three faults combined:

1. **Round 1 filled the whole window.** The Context Builder budgets one request: in the default context profile
   (`reduced`, 4000 input tokens per round, 12000 per operation; the AI profile "Económico" does not change it) the
   history took everything the instructions and tools left. Later rounds re-send all of it plus tool results.
2. **use_module was expensive and useless in the Home.** Activating Inventario adds its five read tools (1365 tokens)
   and the result listed every action with its parameter schema (1060 tokens). That result was over the tool-result
   clamp (2400 chars), so it was replaced by "Resultado demasiado grande": the model did not even learn the names of
   the queries. The Home cannot write, so the actions were pure cost.
3. **The tool that could answer was described as people-only.** `search_runly` already ran every global-search
   provider (inventory included), but its description and the prompts said it only finds people or companies, so the
   model took the `use_module` path. It also never searched the Content Intelligence index.

And the question itself never needed a model: the deterministic Home search existed, but its parser only knew
"busca X" and would have searched every word of the sentence.

Measured with the real tool definitions (`estimateRequestTokens`, a 12-message history, the turn
"use_module -> inventory_search -> answer"):

| | Round 1 | Round 2 | Round 3 | Operation | Outcome |
|---|---|---|---|---|---|
| Before | 3668 | 5114 | 5336 (refused) | 14118 > 12000 | BUDGET_TEXT |
| After | 2054 | 3511 | 3733 | 9298 | answered |

Fixed parts: Home prompt 715 tokens, module line about 193, base Home tools 1127, inventory read tools 1365.

## 2. Capability inventory (what existed, what was disconnected)

| Capability | State before | Now |
|---|---|---|
| Deterministic Home search (records + content index, recipe only) | Existed; only "busca X" phrasing | Understands informal identifier sentences |
| Global search providers (inventory, purchases, contacts, HR, files, work, custom RME3) | Existed; MirAI used the static list, told it was people-only | MirAI uses all permitted ones plus custom modules |
| Content Intelligence index (OCR + text) | Existed; Home search used it, MirAI did not | MirAI reaches it through `search_runly` |
| Suffix/contains of a code inside recognized text | Missing: full-text prefixes never reach a suffix | Substring match for codes with a digit, trigram index |
| Temporary OCR of Home attachments | Existed; two manual clicks | Automatic on attach |
| Module capabilities (`use_module`) | Connected; action schemas wasted budget in the Home | Read tools only in the Home |
| MCP servers (Runly MCP, Developer Hub) | External connectors; not MirAI tools | Unchanged: not copied into MirAI's context |
| Record cards (`show_records`) | Model had to call it in an extra round | Hits of `search_runly` become cards automatically |
| Markdown renderer (`MiraiRichBody`) | Used by Chat and the panel, not the Home | Home answers use it |

## 3. Changes (commits on main, unpushed)

| Commit | Change |
|---|---|
| fix(mirai): Home turns no longer hit the operation budget | Context Builder `reserve` (40% of the window kept for later rounds); `use_module` without actions in the Home; `search_runly` first; hits become cards; honest budget text that keeps what was found; Markdown allowed in Home answers |
| feat(home): informal identifier searches without a model | `parseIdentifierQuery` in `@runly/core` (composer and API): identifier, position (prefix/suffix/contains), equipment word. A MirAI turn phrased that way becomes a deterministic search turn (0 tokens). Recipe gains optional `match` |
| feat(mirai): search_runly searches every permitted source | `routes/chat/mirai-federated-search.js`; content index substring match; migration `20270207000000_content_page_trigram`; inventory ranks prefix/suffix after exact |
| feat(search): inventory hits say where the equipment is | Location in the inventory hit subtitle |
| fix(mirai): follow-ups keep what "it" refers to | A message that does not fit is clipped instead of hiding all older ones; the memory line names the last search recipe |
| fix(files): a found file opens its own record | `fileRecordLink` (entityType + sourceEntityId -> exact record route) for equipment, custody, contact, employee, vehicle, driver, board, project, task, purchase order/invoice, course; Home file hits and the viewer get "Ver en Archivos" and the record link (new `AdvancedFileViewer` prop `fileLinks`) for every file kind |
| fix(ui): SegmentedControl | Grid sized from its labels: one row, 2x2 or one column below 640px; labels wrap instead of overflowing |
| fix(home): Markdown in Home answers | `MiraiRichBody` in the Home answer bubble |
| feat(home): attachments read and recognized without clicks | Instance readers run on attach; images and scanned PDFs start the local temporary recognition; once per file and tab |

## 4. Search strategy

1. **Understand** (`parseIdentifierQuery`, no model): keyword position ("termina en", "empieza por", "contiene",
   "tiene ... al final"), the identifier right after it (needs a digit, or an uppercase code), or one mixed code of 5+
   characters next to an equipment word or a serial hint. Years, quantities and ordinary words never qualify.
2. **Select sources by permission first**: only providers whose permission the reader holds run; the content index
   only with `files.assets.read`, and it checks each file's current ACL before returning text. Totals and hits are
   computed after authorization; nothing restricted is sent to the model to filter.
3. **Match**: exact, prefix, suffix, contains. Serials are never rewritten; `identifierMatch` ignores case and
   separators only to place the identifier. The content index keeps its existing one-character confusable variants
   (o/0, i/1, b/8) for long codes and marks them "Aproximada"; substring hits are "Parcial".
4. **Rank and cap**: exact, then the requested position, then other positions, then related data; 8 records and 5
   files to the model, paginated in the UI.
5. **Report**: sources consulted, whether the content index was off, forbidden or unavailable (never "no matches"
   when it could not be read), files still being recognized.

Correlation: hits are linked only through verifiable keys (the attachment's record id, the serial shown on both). The
lab photo is attached to the equipment record and links to it; the remision mentions the serial and is reported as an
independent document with a partial match, never as a confirmed relation.

## 5. Tool selection

The Home toolset is ordered by importance and trimmed by the Context Builder: `search_runly`, `show_query_result`,
`list_modules`/`use_module` (+ the read tools of modules activated this turn), `show_records`, `read_home_document`
when documents exist, `look_at_image` when photos are attached, `web_search` only when enabled. Never offered in the
Home: write tools (`propose_action`, `cancel_proposal`), configuration, AI administration, billing, MCP tools.
Bounded loop: 6 iterations, one budget operation per turn, a per-round cap of 1.5x the input window.

## 6. Automatic processing of attachments

Attaching is the request. Sheets and CSV open in Data Workspace, digital PDF and Word are read by the instance's
deterministic readers, images and scanned PDFs start the temporary recognition of the instance's Content worker
(own tables, expires, same person, company and work session). Nothing goes to an AI provider; MirAI reads the
recognized text only if the person asks it (`read_home_document`, untrusted content). States: Adjunto recibido,
Procesando, Datos disponibles, Texto disponible, Reconociendo texto, Formato no compatible, Error. Each file is read
and uploaded once per tab.

## 7. Historical OCR

`GET /content/search` and `search_runly` report `state: disabled` when the company's search is off; the UI and MirAI
say so ("desactivado en esta empresa") instead of reporting no matches; a failing index is "no disponible ahora".
OpenRouter is not needed to query the index. Effective configuration on a given instance is visible in
Configuración, Archivos y OCR; the published instance was not inspected from here.

## 8. Profiles and models

`ai-route-plan.js`: Económico and Personalizado (auto) try local Ollama (if enabled) and Groq first and the Gateway
(OpenRouter) last; Equilibrado sends only `gatewayPreferred` heavy tasks (Builder drafts, imports, transcript
analysis) to the Gateway first; Avanzado sends every heavy task, MirAI included, to the Gateway first. The context
profile is independent of all of them: `settings.advanced.contextProfile` or `MIRAI_CONTEXT_PROFILE`, default
`reduced`. Connecting OpenRouter does not widen MirAI's context or its access to company data; the fixes above are in
tools and routing, so they apply to every profile. Telemetry (`chat_mirai_run`): route, tool names and timings,
context report (sections, kept/dropped counts, reserve, rounds, operation spent), no content. Deterministic search
turns call no provider and record no run.

## 9. Functional lab

`node .e2e/mirai-intelligence-lab.mjs` (local, git-ignored like the other labs): disposable Supabase stack, API and
web of the working tree, the real `runly-u6:content-worker` container (ONNX OCR) recognizing a synthetic label photo
and PDFs uploaded through the Files API, and a loopback simulator for the provider. Synthetic companies A and B.

| Check | Result |
|---|---|
| A1 Content Intelligence on, real worker connected | PASS |
| I1 Worker recognizes photo and PDFs on its own (2.5 s) | PASS |
| S1 Suffix "52NT" found inside the photo (OCR) and the remision (text), partial; restricted file hidden from Bob | PASS |
| S2 Records: suffix and prefix hits, other company and non-matching items excluded, location shown | PASS |
| Q1 Exact production question asked to MirAI: deterministic search, 0 provider calls | PASS |
| C1 "¿Dónde está?" after long history: `search_runly` first, no write tools, location verified, equipment card | PASS (5150 tokens) |
| C2 "¿Cuándo la compramos?": 3 rounds within 12000 tokens, no action schemas | PASS (10213 tokens) |
| N1 No match (99ZZ) and prefix search stay deterministic | PASS |
| U1 Desktop: search row first, "Termina así", OCR + "Parcial", "Abrir el equipo" on the photo, viewer buttons, navigation to the record | PASS |
| U2 Phone 390: same search, no horizontal overflow | PASS |
| U3 Attaching a photo shows its recognized serial with nothing to press, 0 provider calls | PASS |
| U4 Segmented controls at 320/360/390/430 px: no overflowing option, no page overflow | PASS |
| P1 Inventory access withdrawn: no inventory source, no equipment card, the earlier answer is not sent | PASS |
| Z1 Search sentences never reach the provider | PASS |

Second-run findings fixed in this work: the first run passed C1 only because the simulator fell back to "52NT"; it
showed the history at 0 tokens (one long answer hid every older turn). After the continuity fix the simulator never
guesses: it must read the identifier from the history or the memory line. P1's first assertion was wrong: after the
inventory permission is withdrawn, the provider still receives the remision PDF's text, which Bob may read through
Files (shared with the company); no inventory record and no earlier answer is sent. Final run: 15/15; after the
withdrawal the only file returned is Remision-4471.pdf and Inventario is absent from the sources consulted.

Measured (`chat_mirai_run.context`, simulator usage): "¿Dónde está?" 2 rounds (1976 and 2383 estimated tokens,
5150 for the operation, recent history 234); "¿Cuándo la compramos?" 3 rounds (1981, 3224, 3435; 10213 of
12000, recent history 245). 11 provider calls in the whole lab, all on explicit MirAI follow-ups. API latency of those
turns with the simulator: 82 to 169 ms (provider time excluded). Full API unit suite: 4179 tests, 0 failures.

Evidence: `.e2e/shots/mirai-intelligence/` (composer-row, search-desktop, viewer-links, search-phone,
attachment-auto-ocr, segmented-320/360/390/430, evidence.json) and `.e2e/mirai-intelligence-lab.log`.

## 10. Requires publication

- API image: federated `search_runly`, Context Builder, Home turn, memory line, content substring search, inventory
  hit location.
- Database migration `20270207000000_content_page_trigram` (pg_trgm GIN index on `runly_content.page.normalized`;
  builds in place, size proportional to recognized text).
- Web image: composer, search card, viewer links, attachments, Markdown in Home, SegmentedControl.
- Shared packages `@runly/core`, `@runly/validators`, `@runly/ui` (Developer Hub adopts `@runly/ui` on its next
  refresh: `fileLinks` and the SegmentedControl layout are documented in `docs/developers/componentes.md`; the
  runly-web help sync is pending).

## 11. Limitations

- The identifier parser covers Spanish phrasings with a code; "un switch Cisco que compramos hace poco" and "fotos del
  equipo" still go to MirAI (generative), which now reaches `search_runly` and module queries within budget.
- The lab measures behavior with a scripted simulator, not a real model's choices; a real model may take other tool
  paths. No paid call was made by design.
- Substring OCR search applies to codes with a digit; a pure-letter suffix uses full-text prefixes only.
- A file attached to a record stays visible by the Files rules (for example shared with the company) after the
  reader loses the module's permission; that policy is unchanged here.
- `fileRecordLink` covers the attachment types found on the instances; other types fall back to the module origin.
- SegmentedControl breakpoints use the viewport (640px), not the container; a narrow desktop panel with long labels
  keeps a single row that wraps inside each option.
- The published instance's effective Content Intelligence configuration was not checked from here.

## 12. Release Gate (2026-12-07)

Targeted checks only; heavy suites were not repeated beyond the API unit suite.

| Gate | Result | Evidence |
|---|---|---|
| RG1 Context budget | PASS | `createOperationBudget` unchanged (12000 per operation, 1.5x input per round). Reserve and clipping covered by `context-builder.test.js` (10 tests). Oversized tool results still become `{ truncated: true }` (`clampToolResultFor`). Budget overrun with hits keeps the cards and says it is a usage limit. Deterministic search (Q1, N1, Z1) makes 0 provider calls. |
| RG2 Tools and RME3 | PASS | Home never offered `propose_action`/`cancel_proposal` (pre-existing `WRITE_TOOLS` filter). The only removal is the action list with parameter schemas inside the `use_module` result on the Home surface. `list_modules`, `use_module`, every module read tool (official and RME3 via the capability registry), `show_records`, `show_query_result`, `read_home_document` and `look_at_image` stay. `search_runly` includes the custom RME3 search providers (`createCustomProviders`). Chat and panel surfaces keep the action list. |
| RG3 Security and correlation | PASS, one fix | Fix `110d6555e`: when `search_runly` returns more than one hit it adds `correlacion`, telling the model that only the full identifier or a link of the record itself confirms two hits are the same; a partial hit is only possible. Unchanged: company scope from the scoped resolver, provider permissions, Files rules on content hits, OCR text as `fragmento_no_confiable` + `aviso`, history revalidation (lab P1), temp OCR checks (person, company, work session, expiry), no provider transfer on attach (U3). |
| RG4 Migration | PASS | See below. |
| RG5 SegmentedControl | PASS | Fix lives in `packages/ui` (`SegmentedControl.jsx` + `lib/segmented-layout.js`), so all 77 consumers and RME3 modules get it. The old default was already `w-full` with `flex-1` options, so widths do not change; `w-auto`/`w-max` overrides still win through tailwind-merge. Same radiogroup, native buttons (Tab/Enter/Space), CSS variables for light and dark. Lab U4 at 320/360/390/430 px. |
| RG6 Test status | Clarified | See below. |

Fixes found by the gate (not behavior of this work, but blocking CI on main): the installer devkit snapshot was stale
after the `rme3-runtime-capabilities.md` change (`454e88300`, regenerated with `scripts/export-rme3-devkit.mjs`), and
the repository privacy check read the X.509 OIDs quoted in `RUNLY_HOME_3_MIRAI_2_RELEASE_CANDIDATE.md` as IPv4
(`42566ffb5`, written as arc lists). `node scripts/ci/run-gates.mjs fast` is green locally except ESLint parse errors
in the git-ignored `apps/local-runtime/src-tauri/target-pos-lab/` build output of the POS lab, which CI does not have.

### RG4 migration `20270207000000_content_page_trigram`

- Name: the repository already uses forward dates to keep migration order (61 migrations dated 2027, the previous one
  is `20270206000000_mirai_history_sources`). Intentional; it has not been applied to any shared database.
- `pg_trgm`: created by `20260902000000_chat_message_search`, applied on every instance long ago, with
  `gin_trgm_ops` indexes on `chat_messages` and `user_profile` (the dev database has it in `public`). Here
  `CREATE EXTENSION IF NOT EXISTS` is a no-op, so an instance without the extension could not have reached this point.
  Supabase allows `pg_trgm`.
- Idempotent: `IF NOT EXISTS` on both statements. No data change, no column change.
- `runly_content.page` exists on every instance (created by `20270115000000_content_intelligence`), so the index is
  built even with Content Intelligence off; it is then empty or small and costs nothing. With CI off, the search path
  is not used and `search_runly` reports "desactivado en esta empresa".
- Cost: GIN trigram indexes are typically 1-3x the indexed text. The table holds recognized text only (on the dev
  database: 0 pages). Build takes a SHARE lock: reads continue, content-worker writes to `page` wait until the index
  is built (seconds for tens of MB of text). Very large installs can run
  `CREATE INDEX CONCURRENTLY IF NOT EXISTS content_page_normalized_trgm ON runly_content.page USING gin (normalized gin_trgm_ops);`
  before updating; the migration then does nothing.
- Not applied to any production or shared database from here.

### RG6 test counts

The earlier "4179 tests, 4149 pass, 0 fail" counted 30 tests that were neither passed nor failed: they are skipped
by design (`# SKIP`) because they need a disposable PostgreSQL (`DATABASE_URL`) or Linux symlinks (installer
container). They were not run and are not counted as passed. Gate rerun (`node --test "apps/api/src/**/__tests__/*.test.js"`,
a narrower glob): 4044 top-level tests, 4038 pass, 0 fail, 6 skipped; 40 skip markers in total including subtests
(33 PostgreSQL/real-stack suites without an explicit reason, 4 `no DATABASE_URL`, 3 Linux symlinks). Targeted:
47/47 (context builder, federated search, tools, content search query, home conversations, search providers), 8/8
(identifier parser, segmented layout, Home search parser).

## 13. Production acceptance protocol (OpenRouter, Economy profile)

No paid call was made during development or this gate. The owner runs this on their instance.

1. Administration > IA: provider OpenRouter, profile Económico, monthly limit 5 USD unchanged. Content Intelligence on
   for the test company, the worker connected (Administration shows it).
2. In Home, with a test company and non-sensitive equipment:
   - «Hay una laptop que termina en <4 caracteres de una serie real>» → search card, no MirAI call (deterministic).
   - «@mirai ¿Dónde está?» and «@mirai ¿Cuándo la compramos?» → answers with sources and cards.
   - Attach a label photo → "Texto disponible" without pressing anything.
   - A suffix that does not exist → "sin coincidencias" with the sources consulted.
3. Read the runs (no message content is stored in this table; `tool_calls` holds tool names and arguments):

```sql
SELECT created_at, surface, route, provider, model, iterations, latency_ms, error,
       input_tokens, output_tokens, estimated_input_tokens, call_count, retries, usage_source,
       jsonb_path_query_array(tool_calls, '$[*].name') AS tools,
       jsonb_path_query_array(ai_calls, '$[*] ? (@.task != "mirai_classify")') AS calls,
       context->'sections' AS context_sections, context->'used' AS context_used
FROM chat_mirai_run
WHERE company_id = '<company id>' AND created_at > now() - interval '1 hour'
ORDER BY created_at DESC LIMIT 20;
```

   - Effective provider and model: `provider`, `model`, and per call `effectiveProvider`, `gateway`, `generationId`.
   - Cost: per call `costReportedMicro` (OpenRouter) or `costEstimatedMicro`; monthly total in Administration > IA
     (`GET /ai/admin/usage`).
   - Fallback: per call `fallbackFrom` and `failure`.
   - Budget errors: `error` = `operation-budget` / `context-overflow`.
   - Sources consulted: shown in the answer card ("Fuentes consultadas"); `search_runly` arguments in `tools`.
   - OCR state: the answer says "contenido de archivos: consultado / desactivado / sin permiso / no disponible".
4. Accept when: the deterministic search makes no call, follow-ups stay under 12000 estimated tokens, no
   `operation-budget`, cost per follow-up is visible, and nothing from another company or a withdrawn permission
   appears. Do not paste the results with real equipment data into tickets or docs.

Not certified here: a physical iPhone (only Playwright at phone widths) and a real provider's tool choices.

## 14. Publication (2026-12-07)

- Source: `2406a4dcabca914cae31d382842f54bbe8353241` on `origin/main` (fast-forward from `a021a8527`). CI on that
  SHA: Quality Gates, Security Gates, UUID Policy, Supabase Schema Ownership Policy all green.
- Images (`infra/docker/release-selective.mjs`, built from `git archive` of the SHA, linux/amd64), promoted to latest:
  - `raulbellosom/runlyerp:api-2406a4dcabca` `sha256:e4c43258dd5fb599592f0716dd7c7c84c596a63d064156dff7670bf272941f42`
  - `raulbellosom/runlyerp:web-2406a4dcabca` `sha256:195732b9dbde7b249d81c66e28140971b7bf450d1ca9e1e633f41d11fc14aa6d`
- Not rebuilt: Worker (only reaches the changed Home service through the purge job, behavior unchanged), content
  worker (Python, untouched), DWG, transcriber, TTS, backup. `worker-latest` stays at `dabc96250add`.
- Shared packages: run 47935323752 published the 8 packages as `0.1.0-source.2406a4dcabca914cae31d382842f54bbe8353241`.
  Developer Hub adoption of that version is not done.
- Installer: no new version. The devkit snapshot is not part of the installer release files; `2026.12.07.1` stays.
- Migration on update: `20270207000000_content_page_trigram` (applied by the API entrypoint, `migrate deploy`).
  Instances not yet on `dabc96250add` also get the Home 3 / MirAI 2 migrations listed in
  `RUNLY_HOME_3_MIRAI_2_RELEASE_CANDIDATE.md`.
- Rollback (previous latest digests recorded in `.artifacts/releases/2406a4dcabca.json`):
  `docker buildx imagetools create -t raulbellosom/runlyerp:api-latest raulbellosom/runlyerp@sha256:152792a0476ae91a43a0c5b570761ec8190bf2a78998dfbba0a2eb0cd2b7750a`
  and `docker buildx imagetools create -t raulbellosom/runlyerp:web-latest raulbellosom/runlyerp@sha256:7f7a53535c76aec730ed90b48e19ff060af0116920659563ff7cc2e5d563b994`,
  then update the instance again. The trigram index can stay (the previous API ignores it) or be dropped with
  `DROP INDEX IF EXISTS runly_content.content_page_normalized_trgm;`.
- Nothing was deployed to any server.
