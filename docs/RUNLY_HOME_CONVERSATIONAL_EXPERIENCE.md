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

## CX15 / CX16 consolidation (2026-12-08)

### Correction to the CX13 follow-up
The previous section said the Inicio composer kept its search glide (`layout="position"`). It did not: that attribute was removed together with the shared layout in `0acf6649d`, so the composer had been jumping between its idle and search places. Restored in this round with a localized FLIP (below).

### Repository state
`main` is 24+ commits ahead of `origin/main`, `origin/main` has nothing new. The range contains unrelated sessions' work (Runly Games and Orbit, adaptive controls, SegmentedControl) mixed linearly between the CX commits (`fb7a023cb` ... `4c5236585`, `7ac79c2fe`, `0acf6649d`). Nothing was reset, stashed, rebased or force-pushed; other sessions' dirty files were not staged. Nothing was pushed or published (see "Publication").

### CX16: idle layout and vertical distribution
Reproduced with `.e2e/home-cx16-idle.mjs` (1440x900, 1366x650, 1920x1080, 1280x800, 1440x1400, 390x780; light and dark): typing then deleting (Backspace, select all and delete, Escape, blur, three cycles, and back from a conversation) always returned to the same layout, to the pixel. No stuck search state was found in Chromium. What was wrong is the idle layout itself:

| Cause | Evidence (1440x900) | Fix |
|---|---|---|
| Fixed top padding `13dvh` plus stacked content pushed the set low and left a gap above | greeting at y=419, content 925 px in a 796 px area, the Favoritos row below the fold, footer pressed | the section is `flex-1 justify-center` with small paddings; a short set is centered, a long one just scrolls |
| An empty list container still added `mt-14` | 56 px of blank margin when there are no recents or favorites | `empty:hidden` |
| Search mode used `min-h: 100dvh - 5rem`, a viewport guess | 84-96 px of scroll of its own | `flex-1` through the layout chain (`Inicio` wrappers are flex columns) |
| Conversation footer composer 24 px lower than the search composer | composer jump 24 px on send | footer `md:pb-10`: 2 px |

After: idle overflow 129 px -> 24 px at 1440x900 (the remaining 24 px is the test company's real content: pulse card plus Favoritos row), 0 at 1080 and taller; search state overflow 0. Evidence: `.e2e/shots/home-cx16/` (`a-1440x900-*` before, `n3-*` after: idle, search, cleared, select-all, escape, blur, cycled, back from a conversation).

Transition in both directions: `useGlide` (`apps/desktop/src/lib/useGlide.js`) measures one `offsetTop` when `searchMode` flips and animates a `translateY` with the Web Animations API (compositor only, 280 ms, `EASE.out`); a window resize refreshes the stored position so it never glides from a stale one. Sampled per frame: idle -> search `415, 429, 427, 509, 631, 669, 697, 737, 746, 750, 751, 752`, search -> idle `752, 756, 670, 599, 503, 474, 441, 425, 421, 417, 416, 415`; with reduced motion it jumps. No `layoutId`, no Motion layout.

### CX15 performance (first frame with limited CPU)
Build, CPU 4x, 4 s response latency, three runs: first long task 202-211 ms (was 240-480 ms after `0acf6649d`, 725 ms before it). The later answer-render long task no longer appears. CPU 1x: no long tasks, worst frame 33 ms, shell with the message at 8 ms. The target of 100-150 ms at 4x was not reached; the rest is style recalculation of the Inicio and the new tree in one commit. The next step would be splitting that commit, which was left out of this bounded cycle.

### WebKit (blocked, not certified)
Playwright WebKit on Windows loads the login page and the app, but the page freezes about 5-10 s after login on every authenticated route, including `/app/m/runly.projects` (so it is not Home-specific), with no console error and no repeated network traffic. Not caused by ResizeObserver, IntersectionObserver, `backdrop-filter` or CSS animations (each disabled in turn). It could not be determined whether it predates this work or is a lab limitation, so the WebKit checklist (first query, focus, clipboard, downloads, safe areas, long conversations) is NOT verified, and no iPhone or Android device was tested.

### Capability matrix (from the code, no browser run on WebKit)
| Content | Supported today |
|---|---|
| MirAI / Runly message | copy (plain), copy Markdown, download .md/.txt, reply, reply to a fragment, regenerate (MirAI) |
| Result table | copy visible page as table, copy a row, reply about a row, export Excel / report (existing mechanisms) |
| Chart | copy as image (when the browser allows it), download PNG, download SVG |
| Search result file | open in Archivos (menu "Ver en Archivos") |
| Photos, galleries, location cards | not connected to the representation selector in this round; documented as next evolution |
Actions the browser or the content cannot do are not shown (no placeholder buttons). Quantity questions use the numeric answer without a provider (`fb7a023cb`, covered by the lab). Structured references keep server checks (company isolation, permissions, expiry), as covered by lab 18/18 and the CX3 tests.

### Shared contrast decision
`strictContrast` stays opt-in (`AA_FOREGROUND_MODULES`: catalog and POS). A filled control with a mid blue falls at about 3.7-4.0:1 with white text because the foreground rule (`l < 65` means white) trades AA for the established look; making dark text or a darker fill the default would change every module and POS, so it was not changed. Proposal for a separate task: derive a `--brand-primary-fill` (lightness reduced until white reaches 4.5:1, as `strictFill` already does) and use it only for filled controls, with a per-company switch first, then default. Home keeps its own accessible fills (CX8).

### MirAI telemetry privacy
`chat_mirai_run` (written per run, read only through aggregate admin and company usage reports and Studio; no endpoint returns `tool_calls`) stored the text of every `web_search` query, up to 200 characters, with no specific retention. The text can carry names, folios or other private words typed by the person. The audit now stores only `queryChars` (the size): `mirai-tool-loop.js`, test `mirai-tool-loop-privacy.test.js`. Historical rows were not touched; no purge job exists for them (a retention policy is a follow-up, reusing the existing company data-retention mechanism rather than a new audit subsystem). Metrics (tool name, latency, ok, tokens) are kept.

### Publication
Not performed. Reasons: (1) the unpublished range includes other sessions' work that is not covered by this authorization; (2) the WebKit gate above is open; (3) the full integrated lab and CI were not re-run in this round. Pending the owner's decision on those points; the selective release script (`infra/docker/release-selective.mjs`, modes `--plan/--build/--push/--promote`, `--confirm=<sha12>`) is ready.

## CX17 / CX18 (2026-12-08): WebKit diagnosis, integration, progressive loading

Supersedes "Repository state", "WebKit (blocked)" and "Publication" above where they differ.

### CX18: progressive loading of Home (`c3fd55519`)
- Cause of the abrupt arrival: `HomeScreen` renders nothing until the `app.view` preference is read; after that `WorkspaceHome` shows the greeting and composer while `GET /runtime/modules` may still be in flight. Shortcuts, Continuar and Favoritos are all derived from that module list, so only the shortcuts that need no module (Mi trabajo) were visible, Favoritos was absent and everything else appeared at once. A second cause: the preference query key included the access token, so a token refresh dropped the cached favorites for a moment; it is now keyed by user id (still per user, so no cross-user or cross-company leak; company switch and logout still clear the query cache as before).
- Reused: `cn`, the `animate-pulse` token already used by `@runly/ui` `Skeleton`, `fadeRise`. No new dependency, no new cache layer (React Query keeps the data; Home reads it on remount, so returning from a module or conversation does not reload visually).
- Strategy (`HomeInicioView.jsx`): while the modules load, the missing shortcut slots are filled with placeholders of the final size (desktop pill 44 px, phone tile 56 px), Favoritos shows its heading with three chip-sized placeholders, and Continuar reserves space only when this device actually remembers recents (no ghost row). Greeting, MirAI and composer are never replaced and accept typing during the load. When data arrives, content fades in (opacity only, 180 ms); content present on first paint is not animated. Placeholders are `aria-hidden` (no repeated announcements) and static under `prefers-reduced-motion`. A section that finishes empty is removed (existing `empty:hidden`), so no phantom space remains. A failed module request ends the loading state after its retries; there is no indefinite skeleton.
- Lab `.e2e/home-cx18-skeleton.mjs` (real dev API, modules delayed 3 s through route interception): the composer stays at the same y (488 px) for the whole load; skeleton frames show 3 shortcut fillers + 3 Favoritos chips; at arrival all 4 shortcuts and Favoritos appear and no skeleton is left. Ran in Chromium 1440 (light, dark + reduced motion, CPU 4x), 390 px and WebKit 1440 (service workers blocked, see below).
- What still moves, honestly: when the data arrives the Home Pulse card (a pre-existing, idle-delayed component that needs the module list) mounts and, because the idle layout is vertically centered (CX16), the whole group shifts 59-73 px on desktop (CLS about 0.08) and the heading 50 px on a phone (CLS about 0.17 in the lab, throttled network). The skeletons themselves add no shift. Reserving room for Pulse would create the phantom space the brief rules out; left as is, to decide with the owner. No "before" measurement of the delayed scenario was taken; the "before" is the behaviour in the reported captures.
- Not verified: a failing `app.view` read. With the endpoint forced to 500 the shell shows but Home stays blank (the preference is re-requested every second by several observers and `isLoading` never settles). This predates CX18 (`HomeScreen` returns `null` while loading) and was not fixed here.

### CX17 WEB1/WEB2: the WebKit freeze
`.e2e/webkit-freeze-diag.mjs` serves two production builds with the same server code, API and user and probes the page every 500 ms for 22 s after login (a DOM evaluate with a 4 s ceiling plus an in-page heartbeat and requestAnimationFrame counter).

| Run | Result |
|---|---|
| WebKit, published build (`web-2406a4dcabca`) | 11/44 probes answered, 33 timeouts: frozen |
| WebKit, candidate build (working tree, CX0-CX18) | 11/44, 33 timeouts: identical |
| Chromium, published build | 44/44, max 92-119 ms, heartbeat gap under 210 ms |
| WebKit, no login (login page only) | 44/44, no stall |
| WebKit, published build, service workers blocked | 44/44, max 7 ms, heartbeat gap 157 ms |

Reading: the freeze is the same in the published build, so it is not a regression of this range. It needs login and disappears when service workers are blocked: after login the app registers `sw-notifications.js` (`lib/webPush.js`, `usePushAutoSubscribe`). The page-level hang (the evaluate never returns, not only a slow one) points at the Playwright WebKit build for Windows (WinCairo) service worker support rather than at Runly code, but that was not proven: a real Safari or a Playwright WebKit on macOS/Linux was not available. Conclusion: test-environment defect, **not a Home regression**; Safari is NOT certified. Alternative verification used: WebKit with `serviceWorkers: 'block'` (CX18 lab above; the CX lab's WebKit 390 scenario passes on the disposable stack, which does not hit it). Pending: one real iPhone Safari session, to confirm the notification service worker does not stall there.

### INT1/INT2: range and scope
The 24 commits were already on `origin/main` when this round started (`origin/main` = `6ab1ec396`, CI green on all five workflows). `main` now adds `c3fd55519` (CX18, local). Range since the published reference `2406a4dca`: 227 files, no migrations, no installer change.

| Group | Commits | Scope | Tests | Risk |
|---|---|---|---|---|
| Home CX | `fb7a023cb 01ad2e07a 310f0d9fc 82b5e28bd db03ec07d 7ac79c2fe d9c1fddaa adfb171eb 4c5236585 0acf6649d 7657f472c c3fd55519` | Home conversation, replies, actions, adaptive idle layout, loading | lab 18/18, unit | in scope |
| MirAI/Home quality | `97fb64778 c3b21543d 951ccd098 4d9ec8d14 8f0507cf1 6410da59f 084e0b367 b357ed4b9 c08e23e70 110d6555e 4d7a77a2e` | search, answers, attachments | home-security 74/74, api chat/ai 551/551 | in scope |
| Adaptive controls / UI | `56c243215 092888088 e4d177718 18ba123f1 c4f5cafb5 837861aa5 61d99db0c d409b5bb2 363bffaf0 2d42fd0c6` | `SegmentedControl` V2, overlay back entry (`@runly/ui`) | ui/core/desktop unit 439/439, adaptive gallery | `@runly/ui` consumers; in scope (the brief names `@runly/ui`) |
| Runly Games / MirAI Orbit | `59b789378 c65569a19 9fc0ad399 171efc87b 8231973c0 6ab1ec396` | new game catalog, Orbit (lazy chunks, ~100 assets) | its own labs; phone QA and publication authorization still pending | NOT authorized |
| Docs/release | `2406a4dca ac9181023 dabc96250 6ffcea7de 42566ffb5 454e88300 a021a8527` | records | n/a | none |

### INT2: isolation of Games
Games is not authorized, and the web image bundles it (lazy chunks, but shipped). The six Games commits revert cleanly (no conflicts) on `c3fd55519`. Done in a throwaway clone in the session scratch folder (the shared checkout, history and `origin` untouched): `git revert --no-commit` of the six commits, one local commit, fetched into the repo as a bare object (no branch, no ref). Candidate for the **images**: `904adce2f4d3`; it is not on `origin/main` and was never pushed. Nothing references `games/orbit`, `OrbitGame` or `GamesCatalog` afterwards. `/jugar` returns to the previously published Saltos behaviour. Shared packages (`@runly/core`, `@runly/validators`, `@runly/ui`, module-compiler docs snapshot) contain no Games code, so they release from the main commit and are not affected by the isolation.

### INT3: integrated verification
- Lab `.e2e/home-cx-lab.mjs` (disposable stack, working tree = `c3fd55519`): 18/18 (references and security, revoked permissions, clipboard, exports, charts, numeric answers, history, OCR, contrast light/dark/purple, widths 320-1440, WebKit 390).
- Unit: desktop lib + home conversation + `@runly/ui` + `@runly/core` 439/439; `test:home-security` 74/74; API chat, home-conversations, ai 551/551.
- `pnpm lint`: no error in any source file; the 175 errors all come from build output in the ignored `apps/local-runtime/src-tauri/target/` folder (another session's Tauri build), which ESLint scans. `pnpm build:web` OK.
- Not re-run: the isolated candidate itself was not run through the lab (a clone has no `node_modules`, and duplicating them is forbidden); it differs from the tested tree only by the Games revert. Its Docker build is recorded below.
- CI: green on `origin/main` `6ab1ec396`. CI cannot run on the isolated candidate (unpushed) nor on `c3fd55519` (unpushed).

### Release gate
**Not published.** Nothing was pushed, tagged, promoted or deployed; no registry write happened. Local build of the isolated candidate succeeded: `node infra/docker/release-selective.mjs --images=api,web --ref=904adce2f4d39f8992da38ba117401d23bc8b744 --build` -> local images `api-904adce2f4d3` and `web-904adce2f4d3` (record `.artifacts/releases/904adce2f4d3.json`, git-ignored).

Gate status:
| Condition | Status |
|---|---|
| No WebKit regression attributable to the candidate | met (identical freeze in the published build; cause isolated to service workers in the Windows lab) |
| Technical decision on WebKit | met; Safari still NOT certified |
| Candidate SHA identified | `904adce2f4d3` (isolated, local only) / `c3fd55519` (main, with Games) |
| Scope authorized | only with the isolation; Games has no publication authorization |
| Integrated lab | met on `c3fd55519` (18/18); isolated candidate differs only by the Games revert and builds |
| CI green | **not met for the candidate**: CI is green on `6ab1ec396`, but neither `c3fd55519` nor the isolated commit is on `origin`, and CI cannot run on an unpushed commit |
| No unauthorized functionality | met only by the isolation |

Blockers for the owner:
1. Pushing `c3fd55519` (CX18) is needed for CI on a commit that contains it, and a push needs explicit authorization.
2. An image published from `904adce2f4d3` would point `-latest` at a tree that is on no branch and never had CI, and the next release from `main` would bring Games back. Either authorize publishing Games/Orbit with `main` (then `6ab1ec396` + `c3fd55519` after CI), or authorize a published isolation (a revert commit pushed to `main`, which removes another session's work from `main`), or accept the unpushed isolated candidate knowingly.

If authorized (all from the repository root, `<sha12>` as printed by the plan):
```
node infra/docker/release-selective.mjs --images=api,web --ref=<sha> --plan
node infra/docker/release-selective.mjs --images=api,web --ref=<sha> --build
node infra/docker/release-selective.mjs --images=api,web --ref=<sha> --push --confirm=<sha12>
node infra/docker/release-selective.mjs --images=api,web --ref=<sha> --promote --confirm=<sha12>
```
Shared packages (`@runly/core`, `@runly/validators`, `@runly/ui`; `module-compiler` only changes its docs snapshot) go through the "Shared packages controlled release" workflow (`workflow_dispatch`, revision = a SHA reachable from `main`, protected environment for `publish`); they hold no Games code. No other package changed. No migration, no installer version. Update on each VPS stays the owner's step (`./update-local.sh`). Rollback: the record keeps the previous `-latest` digests (api/web `2406a4dcabca`); `--promote --confirm=2406a4dcabca` re-points `-latest` to them.

### Limitations and pending
- Real iPhone and Android devices not tested (Safari, keyboard, safe areas, copy, downloads, scroll, company switch on a phone).
- The notification service worker on real Safari not exercised; the Windows WebKit freeze is attributed, not proven.
- Resolved in the final round (section CX19 below): the Pulse shift and the blank Home on a failing `app.view` read.
- Future (not blocking, as decided): `--brand-primary-fill` token, retention policy for historical `chat_mirai_run` rows, galleries, location cards and photo actions, strict-contrast beyond catalog/POS.

## CX19: final release decision and residual fixes (2026-12-08)

Scope: only the concrete defects left after CX18. No new phase.

- **Pulse (RF1).** Cause: the idle Inicio is vertically centered (CX16); when Pulse mounts (idle-delayed, needs the module
  list) its height lifted the greeting and composer by half of it. Fix: Pulse reports its height (`onHeight`, ResizeObserver);
  `HomeInicioView` inserts a lead spacer of `min(Pulse height, free room)` measured from the real layout, so the set above
  stays put; it is 0 without Pulse or when the screen is already full (then Pulse only pushes what is below it). No
  permanent reserved space. Measured with `.e2e/home-cx18-skeleton.mjs` (modules delayed 1.5 s, dev API): desktop 1440x900
  composer jump 59-73 px -> 28 px, CLS 0.08 -> 0.008; phone 390x780 (CPU 4x) heading jump 50 px -> 0-2 px, CLS 0.17 -> 0.010;
  WebKit 1440 (service workers blocked) CLS 0. The remaining 28 px (desktop) is the spacer dropping when the room is only
  28 px (the content then overflows by 24 px); not worth more machinery.
- **`app.view` failure (RF2).** Two causes: a failed read kept retrying (default 3 with back-off) while `HomeScreen` renders
  nothing during loading, and every component mounting afterwards re-fired the failed query, so Home mounted and unmounted in
  a loop (lab: blank for 20 s with the read returning 500). Now: one retry after 0.8 s, `retryOnMount: false`, and the stored
  value goes through `normalizeAppViewPrefs` (non-object, wrong types, unknown layout fall back to defaults; the last good
  data of the same user is kept by the query cache on later errors). A failed read never writes: nothing is saved unless the
  person changes a setting. Lab with the read always 500: the composer is available after the two attempts (~10 s under the
  lab's 2.5 s-per-response delay) with defaults and the 4 shortcuts; no loop (2 requests). Unit test added for the normalizer.
  Focus/reconnect still re-read it, so the service recovering is picked up.
- **Cache isolation (RF3).** Key is `["user-preferences","app.view", userId]`: per user (the preference is user-scoped in the
  API, `/profile/me/preferences/:key`, not per company). Token refresh keeps the same user, so nothing is dropped; logout or a
  change of user runs `changeIdentity` in `AuthProvider`, which cancels queries and calls `queryClient.clear()`. A company
  change does not need a different value (the preference is not company data); company-bound content has its own keys.
- **WebKit and service workers (RF4).** Static review of `sw-notifications.js` and `lib/webPush.js`: one registration call per
  session, `install` -> `skipWaiting`, `activate` -> `clients.claim`, no message loop, no re-registration or update cycle. The
  only unusual piece is a pass-through `fetch` handler for navigations (`respondWith(fetch(request))`). The disposable stack the
  diagnosis needs was not re-created, so no new experiment was run; the next one (not done) is to serve a build without that
  handler to Playwright WebKit and see whether the 44/44 probes hold with the service worker allowed. Not changed: removing it
  could affect installability. Verdict unchanged: test-environment limitation, same in the published build, Safari NOT certified.
- **Games and Orbit (RF5).** Included. They are client-only (no migration, no API or package change), opt-in from the catalog,
  their chunk is lazy (Home eager JS unchanged, no game chunk), their data is local per company and person, and the G9 gate
  (`docs/games/MIRAI_ORBIT.md`) closed with the checks listed there. The isolated candidate `904adce2f4d3` is not used.
- **Lint.** `eslint.config.js` now ignores `**/src-tauri/**` (it only covered `apps/desktop`); `apps/local-runtime/src-tauri/target*`
  build output made `pnpm lint` fail locally (never in CI, where it is not checked out). `pnpm lint` is clean.
- **Checks on the final tree.** Integrated lab `.e2e/home-cx-lab.mjs` 18/18; `useAppViewPrefs` tests 3/3; lint clean.

### CX19 publication (2026-12-08)

- SHA: `96d9e5dc175360919ce5db1903263ecafa178fa0` (pushed to `origin/main`, fast-forward). CI on that SHA: Quality Gates, Security
  Gates, UUID Policy and Supabase Schema Ownership Policy green. Two prepare-only dispatches of the shared packages workflow
  (revision `4fac9a828`, packages `core` and `ui`, started by another session) were seen: the `ui` one fails by design when a
  single package depends on another that is not in the same release (`SHARED_DEPENDENCY_OUTSIDE_RELEASE:@atlas/core`); release
  all packages together.
- Images (`infra/docker/release-selective.mjs --images=api,web`): `api-96d9e5dc1753` and `web-96d9e5dc1753` pushed, then
  promoted to `api-latest` / `web-latest`. Record `.artifacts/releases/96d9e5dc1753.json` (git-ignored). Worker, Content Worker and
  Installer not rebuilt (no changes).
- Shared packages: run 48021981882 (all packages, `publish=true`, revision above): prepare and publish succeeded.
- Update on each VPS (not done by this session): `./update-local.sh`. No migrations in this range.
- Rollback: `docker buildx imagetools create -t raulbellosom/runlyerp:api-latest raulbellosom/runlyerp@sha256:14e7a9913b5c3514dc4dcb8df31b6ebb7bdd59ce7347a9395f4cdc43bd0dd58d` and the same for web with `sha256:0394ab9abdc8834df3d799b2cff9137ad4aa7f990bc2fc9cf4db005ce376233a`, then `./update-local.sh`.
- Pending physical tests: iPhone Safari (notification service worker, first query, clipboard, downloads, safe areas), Android
  Chrome, Orbit on devices (`docs/games/PHYSICAL_TEST_GUIDE.md`), Pulse shift on a real phone.
