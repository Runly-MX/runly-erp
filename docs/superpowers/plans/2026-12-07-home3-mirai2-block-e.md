# Home 3.0 and MirAI 2.0, Block E: plan

Spec: `docs/superpowers/specs/2026-12-07-home3-mirai2-block-e-design.md`. One commit per step, with targeted tests.

1. **E0a layout and scroll.**
   - `useStickToBottom` hook.
   - The Home conversation becomes a full-height column (header, scroller, footer), and the mobile dock moves into the column.
   - The history aside takes the column height.
   - `MirAIPanel` uses the hook.
   - Unit test of the hook's pure helpers.
   - Browser checks at 320, 360, 390, 430, 768, 1024 and 1440 px, low height and landscape.
2. **E0b search turn.**
   - `parseSearch` (pure, unit-tested).
   - `user.kind = 'search'` in the validator and the service (recipe only).
   - `GET /home/search` (federated records plus `content.search`, with a state).
   - `content.search` gains a `state`.
   - The search result message with the scope control, highlights, «Abrir» in `FilesContentViewer` and «Ver más».
   - E2E: zero provider calls, restricted files never shown, recipe-only storage.
3. **E1 streaming.**
   - `chatComplete` `onDelta` with the SSE parser (unit-tested against chunked fixtures, including tool-call deltas and missing usage).
   - The router passes it through.
   - `homeTurn` stages.
   - `streamSSE` on the turn route.
   - Client stream reader with batched rendering, «Detener», the stopped-answer label, and the companion states.
   - E2E against a streaming simulator: deltas arrive before the end, cancel, switching conversation, budget uncertain on cancel.
4. **E2 vision and documents.**
   - `mirai_vision` task, the `gateway.vision` setting and its UI switch.
   - The `look_at_image` tool (only with live image attachments): downscale, limits, structured card.
   - E2E with simulated vision.
   - Pending Block C dataset restore E2E.
   - Real OCR lab run.
5. **E3 meetings.**
   - Minutes schema with mentioned versus suggested, and reviewed task drafts.
   - Home entry.
   - Tests on the analysis service with a fixture transcript.
6. **E4 reports.**
   - «Descargar informe» for MirAI answers with results, through the existing exporters.
   - Source references.
   - Tests.
7. **E5 budget across surfaces.**
   - One operation per request on every MirAI surface.
   - Tests.
   - Consolidation E2E (all of the above on one disposable stack), before and after measurements.
   - Closing doc with the activation guide (Content Intelligence, historical indexing, Home OCR search, permissions, OpenRouter, Vercel, `AI_CREDENTIAL_KEYS`, 5 USD budget, profile, minimal gateway test, switching AI off).
   - Release candidate notes.
