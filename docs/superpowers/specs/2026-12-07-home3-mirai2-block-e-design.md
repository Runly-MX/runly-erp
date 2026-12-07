# Home 3.0 and MirAI 2.0, Block E: experience, live, search and multimodal (design)

Status: approved by the owner on 2026-12-07 (Block E authorization). Builds on Blocks A-D
(`docs/RUNLY_HOME_3_CONVERSATIONAL_C0.md`, `docs/RUNLY_MIRAI_2_BLOCK_D.md`). No spending, no paid provider requests,
no new service, no new index, no deploy. OpenRouter stays the preferred gateway for the future paid test; Vercel,
Groq and Ollama stay.

## E0. Conversation layout and search

### Findings

- The Home conversation is not its own scroll container. The whole Home scrolls inside the shell `<main>`, so:
  - The conversation header (back, history, new) scrolls away.
  - The desktop composer is `sticky` inside the same flow.
  - The section adds `min-h-[calc(...-5rem)]` on desktop and `pb-44` on phones (arbitrary room for the dock).
  - `scrollIntoView({block:'end'})` moves every scrolling ancestor.

  This combination makes the extra scroll and the empty band after an answer.
- The MirAI sidebar thread already has the right structure (its own scroller, fixed composer). `MirAIPanel` (chat window) has its own scroller but uses `scrollIntoView`, which can move the page.
- Content Intelligence search already exists and is permission-checked per file (`GET /content/search`: name plus content plus OCR, page, reference, snippet, `approximate`). The Home composer suggestions (`useCommandEngine` with `mergeContentResults`) already show content hits as links, but no Home conversation turn searches, and nothing in the conversation shows content matches. Nothing was lost in Home 3; the capability was never wired into the conversation.
- `FilesContentViewer` already highlights matches on real word coordinates and jumps to their page when given `initialQuery`.

### Decisions

1. **Layout.** In a conversation the Home becomes a full-height column inside `<main>`: tabs row, then the conversation (header, message scroller, footer with the composer), then the mobile dock. Only the message scroller scrolls. No fixed heights or magic paddings: `flex-1 min-h-0` down the chain. `<main>` gets nothing to scroll in that mode. The desktop history aside fills the column height instead of a `calc()`.
2. **Scroll.** A small hook `useStickToBottom(scrollerRef, contentRef)`:
   - Follows new content only while the reader is at the end (within 96 px), and always after the person's own send.
   - Uses a `ResizeObserver` on the content, so growing cards, charts, images and tables keep the end in view with instant jumps (no smooth animation while content grows).
   - Keeps the reading position when older pages are prepended (the measured height delta). `overflow-anchor: none` avoids double correction.
   - Exposes `atBottom` for a discreet «Ir al final» button.

   The same hook replaces `scrollIntoView` in `MirAIPanel`.
3. **Search turn.** A new deterministic turn kind:
   - `user.kind = 'search'` with `{ q, scope, kind }`. Scope is `all | modules | inventory | files | content`. Kind is a file kind filter such as `image`.
   - The parser `parseSearch(text)` recognizes «busca …», «buscar …», «documentos que mencionen …», «busca en archivos / en el contenido / solo en el contenido …», «fotografías / imágenes donde aparezca …», «solo las imágenes» (continuation on the active search) and quoted phrases.
   - Without the verb, plain text that is not a query, record or MirAI turn still searches (the composer's Enter on free text).
   - No `@MirAI` is needed, and no provider is ever called (verified by counting provider calls in the E2E).
4. **No snippets in history.** The stored reply keeps only the recipe `{ q, scope, kind }` and counts are not stored either. The results are fetched when the message is shown, through `GET /home/search`, which runs the existing federated `/search` providers and `content.search` with the reader's current permissions. A restored or reopened conversation therefore never shows a fragment the reader can no longer see (revalidated on every view, open and continuation). MirAI receives a search turn as its recipe line only.
5. **`GET /home/search`** returns sections:
   - `records`: inventory and modules through the existing `runSearch` providers.
   - `files`: `content.search` with `searchIn=all` or `ocr`, `kind`, `limit`, cursor.

   Each file hit carries `match: name | metadata | content | ocr`, page, reference, snippet (already bounded to 240 characters by the content service), mime, folder or module, updated date. It also carries `state`: `ok`, `disabled` (Content Intelligence off for the company), `worker_offline` or `unavailable`. «No access» is indistinguishable from «does not exist» (only authorized files are ever counted or listed), which is the safe direction.

   `content.search` gains `state: 'disabled'` instead of an empty list when search is off. That is additive: the Files screen ignores it.
6. **Presentation.** A search message lists record hits (cards linking to the record) and file hits:
   - Each file hit shows name, type icon, location, a badge (Nombre, Metadatos, Contenido · p. N, OCR · p. N), the snippet with the terms highlighted (text only, no HTML), the date and «Abrir».
   - «Abrir» mounts `FilesContentViewer` lazily over the Home with that file and the query, so it opens at the matched page with real highlights when coordinates exist. Pages or coordinates are never invented: without coordinates it opens the file at the reported page, and without a page it opens the file.
   - A compact scope control (segmented: Todo, Módulos, Inventario, Archivos, Contenido) lives on the result message, not in the composer. Changing it sends a continuation turn.
   - «Ver más» pages with the cursor.
7. **Historical OCR.** Never started by the Home. The existing administration (Configuración > Archivos y OCR, `POST /content/admin/backfill`) is documented as the way to index older files.

## E1. MirAI Live (streaming)

- **Transport.** SSE on the existing turn endpoint. The client sends `Accept: text/event-stream` and the API answers with Hono `streamSSE`. Plain JSON stays for every other caller.
  - Events: `stage {stage}`, `delta {text}`, `done {turn payload}`, `error {message, status}`.
  - The client reads it with `fetch` plus a stream reader (POST with auth headers; `EventSource` cannot), batches deltas per animation frame, and renders the partial text with the existing sanitizer.
- **Provider streaming.** `chatComplete` gains `onDelta`: with it, the request carries `stream: true` and `stream_options: { include_usage: true }`. The client parses OpenAI-style SSE (`data:` lines, `[DONE]`), accumulates content and tool-call deltas, and returns the same `{ message, usage, payload }` shape. All four providers speak this format.
  - A stream that ends without usage keeps `usage: null`, so cost stays estimated, never zero.
  - Cancellation aborts the fetch. A stream that already started counts as charged (uncertain), as in D.
- **Stages are real.** `homeTurn` emits stages only where the work happens:
  - `preparing` at start.
  - `context` while building context.
  - `tool:<name>` when a tool runs: «Buscando registros», «Consultando documentos», «Buscando en internet».
  - `generating` at the first content delta.
  - `finishing` while storing.

  No percentages, no reasoning text (gateway reasoning is excluded; Groq `reasoning_format: hidden`).
- **Cancellation and partial answers.** «Detener» aborts the request, which aborts the provider fetch through the existing `AbortSignal` chain, as do logout, company switch and conversation switch (the hook aborts on unmount and key change). Policy, shown in the UI: a stopped answer is not stored. The partial text stays visible in that tab only, labelled «Respuesta detenida, no se guardó», until the next turn. Cost is recorded as in D (uncertain until reconciled).
- **MirAI Character V2.** The existing companion states (`idle`, `listening`, `thinking`) map to the stages: `thinking` while preparing and running tools, `listening` while generating. No continuous animation, and reduced motion is respected.

## E2. Vision and documents

- **Strategy is OCR first.** Attached images and PDFs go through the existing temporary recognition (Block B) and `read_home_document`. Vision is used only when the person explicitly asks something visual that OCR cannot answer (a new Home tool `look_at_image` offered only when the conversation has live image attachments).
- **New task `mirai_vision`.** Data class `images`, needs `vision`, Groq vision model as today, Ollama never. The Gateway is used only when the admin switches on «Permitir imágenes en el Gateway» (`settings.gateway.vision`, default off). Existing instances therefore never start sending images to a new third party, and the `images` privacy class still applies on top.
- **Limits.** At most 2 images per call. The client downscales to a 1280 px longest side, JPEG, at most 1.5 MB each. Cost is reserved as input tokens using a conservative 1,600 tokens per image, added to the operation reservation.
- **Answer shape.** Structured output `{ recognized: [{ field, value, evidence }], inferred: [...], unverifiable: [...], needsReview }`, rendered as a card with three labelled groups.
  - Serial numbers, models and amounts must appear in `recognized` with evidence, or go to `unverifiable`.
  - The model never writes records; creating one stays in the module with its own confirmation.
- **Datasets and documents.** Complete the pending Block C E2E for Excel and CSV restore after reload (IndexedDB, same person, expiry) and run the real OCR lab (`scripts/verify-home-ocr-real.mjs`, isolated stack plus the real worker) for PDF digital, scanned and mixed, JPG, PNG, WebP, HEIC (when enabled), DOCX, XLSX and CSV within the existing worker support.

## E3. Meetings

Reuse `call-minutes-service` and `call-transcript-analysis-service` (map-reduce over chunks, budgeted). No new call stack, and no audio leaves when a local transcript exists.

- The minutes output separates `mentioned` (decisions, agreements, owners, dates said in the meeting, each with a short quote from the transcript) from `suggested` (MirAI suggestions, labelled as such).
- Task drafts are reviewed and created by the person through the existing task creation, never automatically.
- The work is the schema and renderer change plus a Home entry point («Resume la reunión …»), only over meetings the person can already open.

## E4. Reports

A MirAI report is an answer whose numbers come from `show_query_result` recipes, so the engine computes them and the model never receives rows beyond the clamped tool result. The narrative is text. «Descargar informe» exports the answer: narrative plus each result recomputed with current permissions, through the existing Home export (PDF or Excel), and each section cites its source plan. Only typed blocks are allowed (no HTML from the model).

## E5. Budget across surfaces

- Every MirAI surface (direct chat, panel, mention, live, Home, vision, minutes, ledger import, reports) creates one operation per user request, with the classifier, every tool round, retries, fallback and streaming under that single reservation (`createOperation` passed through `callGroqRaw`).
- The per-call check against the remaining reservation stays as the second defense.
- The documented limit: an external charge the gateway never reports is bounded by the uncertain worst case of the call, not by a guarantee.

## Privacy (all subphases)

- Block D policies are unchanged.
- OCR text, photos, transcripts and financial documents keep their data classes (`documents`, `images`, `transcripts`, `financial`). Reading a file in Runly never authorizes sending it.
- Vision through the Gateway needs the explicit switch.
- Development uses synthetic fixtures and simulated providers only.

## Out of scope

Push, deploy, packages, release images, paid requests, new indexes, reindexing, a new call system, certification on physical devices.
