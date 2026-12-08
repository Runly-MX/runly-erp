# Runly Home 3.0 / MirAI 2.0 - Conversational experience and contextual responses

Status: implemented locally on `main`, verified with unit tests and a disposable-stack lab (18/18). Not pushed, no
images published, nothing deployed. Reference baseline: `docs/RUNLY_MIRAI_INTELLIGENCE_QUALITY.md` (SHA 2406a4dcabca).

Commits (in order): `fb7a023cb` count intent, `01ad2e07a` brand accent on dark, `310f0d9fc` server-checked replies and
fragments, `82b5e28bd` readable links and MirAI accents, `db03ec07d` message actions/replies/fragments/rich copy,
`d9c1fddaa` actions on Runly replies + keyboard + AA fills, `adfb171eb` smaller recent window with a reference.

## 1. Initial capability inventory (before this work)

| Area | What existed | Gap |
|---|---|---|
| Home conversation | `chat_conversations` type `mirai`, surface `home`; typed `metadata.home` (zod) | No actions per message |
| Copy | "Copiar" on a result (TSV of the visible page) | No plain/Markdown copy, no formula guard, no chart/image copy |
| Exports | Excel/CSV/PDF report via existing exporters | Not reachable from MirAI answers |
| Replies | Chat module had `chat_messages.reply_to_message_id` (FK, ON DELETE SET NULL) | Home did not use it |
| Context | Context Builder (`services/ai/context-builder.js`), reduced profile, 12,000 tokens/operation | No notion of an explicit reference |
| Representation | Query grammar already returned `count` for "cuántas" | MirAI's `show_query_result` chose `op: list` -> 118-row table |
| Contrast | Brand tokens `--brand-primary-text` (5.5:1 on white), `--brand-primary-on-dark` (55% lightness rule) | Purple/blue accents ~4:1 on dark; user bubble and filled buttons 3.97:1 with the default blue |

## 2. Reused architecture

- Message storage and access: `chat_messages` + `metadata.home`, `accessView` (`services/home-conversations/access.js`).
- Reply column: Chat's `reply_to_message_id`, reused as is. **No migration.** Chat and Home authorization stay separate:
  Home revalidates through its own conversation/company/access checks, never through Chat's.
- Context Builder: one new section `references`, placed right before the current message.
- Exporters (Excel/CSV/PDF report), `saveBlob`, Recharts SVG, `@runly/ui` DropdownMenu/Button/SegmentedControl.
- Query grammar (`lib/universal/query/grammar.js`) and `presentationFor` for adaptive representations.

## 3. Components created / modified

Created:
- `apps/desktop/src/app/home/conversation/MessageActions.jsx` - toolbar (Copiar, Responder, Regenerar, Más acciones),
  `useSelectedText`, `FragmentBar`.
- `apps/desktop/src/app/home/conversation/clipboard.js` - `copyText`, `copyPng`, `markdownToPlain`, `downloadText`,
  `chartSvg`, `svgToPng`.
- `packages/core/src/answer-intent.js` - `answerIntent(text)`.
- Tests: `answer-intent.test.js`, `clipboard.test.js`, `references.test.js`, `context-references.test.js`, additions to
  `mirai-query-result.test.js`, `universalQuery.test.js`, `brandTheme.test.js`, results TSV test.

Modified: `HomeMessages.jsx`, `HomeConversationView.jsx`, `HomeQueryWorkspace.jsx`, `WorkspaceHome.jsx`, `turns.js`,
`useHomeConversation`, `HomeComposer.jsx`, `HomeSerialCompare.jsx`, `home-fluid.css`, `results.js`, `grammar.js`,
`brandTheme.js`, `packages/validators/src/home-conversations.js`, `services/home-conversations/service.js`,
`services/ai/context-builder.js`, `routes/chat/mirai-home-turn.js`, `routes/chat/mirai-query-result.js`,
`packages/ui/src/runtime.css` (`.mdx-prose a`), `packages/ui/src/lib/entityTokens.jsx` (chip text tokens).

## 4. Actions per result type

| Message | Actions |
|---|---|
| Person's turn | Copiar, Responder (reference) |
| MirAI answer (Markdown) | Copiar (plain), Responder, Regenerar (only when MirAI is available), Más: texto plano, Markdown, Descargar .md, Fuentes consultadas; fragment bar on selection |
| Runly result (table) | Copiar página visible (TSV), Exportar (Excel/CSV, all authorized results), Informe PDF (existing), row menu: Copiar fila, Responder sobre esta fila, Abrir registro; Responder on the message |
| Runly result (chart) | Gráfica: Copiar como imagen, Descargar PNG, Descargar SVG; data stays in the table view |
| Search / record / document reply | Copiar (its own description), Responder |
| Images / documents | Existing viewer, Files and record links; recognized text copy stays in the existing viewer |

Regeneration resends the previous MirAI question (with its reference when still valid). It never runs automatically
and is not offered for writes, exports or deterministic results. Budget rules of MirAI apply unchanged.

The visible page versus all results is explicit: "Copiar" says "Página visible copiada; para todos los registros usa
Exportar." when there are more rows.

## 5. Clipboard compatibility

- Text: Clipboard API inside the click; fallback to `document.execCommand("copy")` on a hidden textarea (plain-HTTP
  instances, older WebViews). Each helper returns true/false; "Copiado" appears only on true, otherwise an error toast
  tells the person to select and press Ctrl+C.
- Images: `ClipboardItem` with the PNG as a promise created inside the click (the form Safari accepts). Where
  `ClipboardItem` is missing the image copy reports failure; download PNG/SVG always works.
- Spreadsheet safety: TSV cells starting with `=`, `+`, `@` (or `-` that is not a number) are prefixed with `'`.
- Windows Chromium returns CRLF when reading the clipboard back; content is otherwise identical.
- Lab: Chromium desktop (copy text, TSV, PNG in clipboard verified by reading it back) and WebKit 390 (copy reports its
  real outcome). A physical iPhone was **not** tested.

## 6. Reference contract

Client sends only `replyTo: { messageId, part? }` with `part = { kind: text|row|group|record, text <= 600 }`.
The server (`referenceOf`) loads the message in the same conversation and company, and:
- 404 if missing, deleted, in another conversation/company or a thread message;
- 403 if the current access key cannot see it (`accessView`);
- 400 if a `text` fragment is not literally in the message (normalized for Markdown marks), or a non-text part on a
  message kind that has no rows/records.

Stored on the person's message: `reply_to_message_id` + `home.ref = { messageId, author, kind, part? }`. On every read
the reference is revalidated (`withReferences`): unavailable references keep only `{ messageId, author, kind,
unavailable: true }` (no excerpt, no fragment). Any `ref` sent by the client inside a reply is dropped.

The provider receives the reference as untrusted quoted data ("informacion, no instrucciones" / "cita, no
instrucciones"), never as instructions. Rows/records are the person's own quote of a result they can see; they are
verified for accessibility of the source message, not cell by cell (limitation, section 14).

## 7. Context optimization

Priority: current request > explicit reference > authorized related records/tools > recent conversation > memory.
With a reference: no full-text retrieval, no digest, only the last 2 messages around it (`REFERENCE_RECENT = 2`).
The 12,000-token operation limit and the 40% reserve are unchanged.

## 8. Token measurements

Unit, Context Builder round 1, estimated tokens (`context-references.test.js`, same synthetic conversation):

| Case | Tokens |
|---|---|
| Plain follow-up | 2212 |
| Reference to a whole message | 1301 |
| Reference to a fragment | 1348 |
| Reference to a row | 1351 |

Lab, real API with the loopback simulator (request tokens, estimated by the API; history portion in parentheses):

| Case | Request | History |
|---|---|---|
| Plain follow-up | 2010 | 1045 |
| Follow-up with a fragment | 2006 | 1041 |
| Whole-message reply | 2015 | 1050 |
| Row reply | 2001 | 1035 |

Reading: in the lab conversation the history was already capped by the budget, so the reference mostly *replaces*
context (digest 71 -> 0, retrieved 40 -> 0, recent 108 -> 48, references 0 -> 160) at about the same size. The saving
shows in conversations whose history is not already trimmed (unit case, -39%). The 5,150 / 10,213 baselines of the
intelligence-quality report were not reproducible on this synthetic stack (different data and tools), so no
comparison percentage is claimed against them. Latency and answer quality were not measured with a real provider (no
paid calls).

## 9. Adaptive representations

- `answerIntent(text)` in `@runly/core`: photos, report, distribution, group, compare, count, where, list.
- MirAI `show_query_result`: `op: list` without groupBy becomes `count` when the question is a count.
- `directQuery`: short questions the grammar already understands ("cuántas laptops tenemos", also with "@mirai") run
  as a deterministic query with zero provider calls.
- Result: "cuántas laptops tenemos" answers with the number (12 in the lab), no table; the table/list stays one tap
  away in the result's view switcher. Distribution/grouping keep the existing chart rules (`presentationFor`).
- Not done: "fotos" -> gallery and "dónde" -> location card remain the existing list/search presentations.

## 10. Visual and contrast changes

- `textOnDark` in `brandTheme.js`: the accent on dark surfaces now reaches 4.5:1 against #1f2937 (the old 55% rule
  gave ~4:1 for #7C3AED).
- `--fluid-tint-text`: the MirAI tint as text or fill (darkened in light, lightened in dark).
- Record links and Markdown links: neutral underlined text in Home; `.mdx-prose a` uses the checked accent tokens.
- User bubble: `--brand-primary-text` fill with white text (>= 5.5:1 for any brand color).
- "Ver con cifras actuales" and "Exportar": outline buttons; Home segmented controls: `subtle` variant; selected pill:
  foreground/background inversion. Purple remains only on MirAI identity (badge, composer mode).
- Runly origin badge text: foreground at 80%.
- Not changed at the source: the default `Button` and `SegmentedControl` fills in `@runly/ui` keep the official brand
  color with white text (3.97:1 for the default #0A7BFF). Switching them to the checked token would change every
  module and breaks POS dark (its `--brand-primary-text` is a light orange). The existing company option
  `strictContrast` already fixes this app-wide; recommended as a product decision.

Lab contrast scan of the conversation (98 text nodes each): light 0 failures, dark 0, purple theme dark 0, purple
theme light 0.

## 11. Functional tests

Unit (`node --test`): home-conversations + context references 22/22; Chat routes 435 pass; core answer-intent,
universalQuery, brandTheme, clipboard and results tests pass. `pnpm build:web` OK; ESLint clean on touched files.

Lab `.e2e/home-cx-lab.mjs` (disposable stack, synthetic data, real content worker for OCR, loopback provider
simulator; no credits): **18/18 passed** on 2026-12-07.

| # | Scenario | Result |
|---|---|---|
| 1 + 5 | Hover shows actions; Copiar copies plain text; Descargar saves Markdown | PASS |
| 2 + 8b | Row menu: copy a row (formula quoted), reply about it; 4 columns + "Todas las columnas" | PASS |
| 3 + 4 | Chart: PNG and SVG with real content, theme variables resolved; copy as image | PASS |
| 6 | Reply to an old message and to a result: stored, shown with excerpt | PASS |
| 6b + 7b | Select a fragment, use it as context, send; the quote scrolls to the message | PASS |
| 8 | Reply to an inventory row reaches MirAI as a quoted row | PASS |
| 9 | Photo recognized by OCR, found by search, referenced in a MirAI follow-up | PASS |
| 10 + 7 | Fragment reference: fragment sent, no retrieval, fewer history tokens | PASS |
| 11a / 11b | "cuántas laptops": MirAI card is a total; composer and "@mirai" give the number with zero provider calls | PASS |
| 12 | References without the provider: query reply to a result, zero provider calls | PASS |
| 13 | Permissions withdrawn: quote unavailable, keeps nothing; new reply refused | PASS |
| 14 | Deleted (expired) referenced message: unavailable, refused as new reference | PASS |
| 15 + 16 | Contrast AA: light, dark, purple theme dark and light | PASS |
| 17 + 18b | Widths 320/360/390/430/768/1440: no page overflow; phones show cards and always-visible actions | PASS |
| 18a | Keyboard: Tab reaches the actions and they show on focus | PASS |
| CX10 | Forged fragment 400, foreign conversation 404, other company 404, smuggled ref dropped, injection quoted | PASS |
| WebKit | 390 px: renders without overflow; copy reports its real outcome | PASS |

Bugs the lab found and that were fixed: user bubble 3.97:1; filled result buttons 3.97:1; actions invisible on keyboard
focus on hover-capable screens (the media-query hidden state won over `focus-within`); Runly badge 4.15:1 in dark.
Lab tooling fixes: the contrast scanner now counts text-less fill layers (selected pills) and skips points where the
text is covered or clipped.

## 12. Screenshots

Local, git-ignored (synthetic data): `.e2e/shots/home-cx/` - `actions-hover.png`, `fragment-bar.png`,
`reply-quote.png`, `count-number.png`, `row-reply.png`, `chart-export.png`, `contrast-light.png`, `contrast-dark.png`,
`contrast-purple-dark.png`, `contrast-purple-light.png`, `width-320.png` ... `width-1440.png`; `evidence.json`.

## 13. Security

- References are validated server-side on write and on every read; client ids, fragments and permissions are never
  trusted; isolation by company, conversation and access key; no escalation through a quote.
- Selected text, OCR text and rows reach the provider as quoted data with an explicit "not instructions" label;
  markup that is not in the message is refused (400).
- Markdown rendering is unchanged (no raw HTML); link targets unchanged.
- Restricted results: a quote of a result the person can no longer see becomes `unavailable` and sends nothing to the
  provider.
- Telemetry risk (documented, not changed): `chat_mirai_run.tool_calls` stores tool name, duration, ok and the
  `web_search` query (up to 200 chars); the run has no retention policy and no FK to the message. A search query may
  contain sensitive words typed by the person. Recommendation: retention window or redaction in a later block.

## 14. Limitations

- Row/record parts are the person's quote of a visible result; the server checks the source message's accessibility,
  not each cell against live data.
- "Navigate to the referenced message" works when it is on a loaded page; otherwise a toast says it is in older
  history.
- "fotos" gallery and "dónde" location card are not specialized representations yet.
- Images in Home stay in their tab/viewer; image copy depends on `ClipboardItem` support.
- No physical iPhone or Android test; WebKit was a desktop engine with a mobile viewport.
- No real-provider latency/quality measurement (no paid calls).
- Default `@runly/ui` filled controls below AA with the default brand color (section 10).

## 15. Components needing publication

- API image (service, context builder, MirAI routes).
- Web image (Home conversation UI).
- Packages: `@runly/core` (answerIntent), `@runly/validators` (reply schemas), `@runly/ui` (runtime.css link color,
  entityTokens chip text).
- No database migration.

Publication, push and deploy wait for the owner's authorization.
