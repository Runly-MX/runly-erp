# Home 3 Block C — implementation plan

Spec: `docs/superpowers/specs/2026-12-06-home3-block-c-mirai-memory-design.md`.

1. **Usage metering** — `ai-client` returns attempts; `ai-router.runTask` returns provider/model/usage/attempts;
   `services/ai/ai-usage.js` (normalize usage, meter, run columns). Migration `20270202100000_home_block_c`
   (telemetry columns). Extract prompts (`mirai-prompts.js`) and classifier (`mirai-classifier.js`) from
   `mirai-service.js`; every MirAI path writes the new columns. Tests: usage normalization, classifier rules.
2. **Context Builder** — `services/ai/context-builder.js` + tests; measurement script `.e2e/home3-context-measure.mjs`.
3. **Memory and safety** — memory v2 merge (pure, tested), receipt access key + restricted read, `baseVersion`,
   in-flight dedupe by clientKey, delete/restore/permanent/purge job (worker tick), temp recognitions expired on
   delete.
4. **Hybrid MirAI** — validators (`mirai` turn, `answer` message), `runHomeTurn` in mirai-service with the Home
   toolset and `read_home_document`, bot membership, MirAI threads list shows hybrid Home conversations (opened in
   the Home).
5. **Frontend** — hybrid send from composer/results, `answer` renderer, restricted receipt, context chooser for
   ambiguous continuations, "Eliminadas", IndexedDB sheet recovery.
6. **Verification** — unit tests; `.e2e/home3-block-c.mjs` on the disposable stack with a deterministic simulated
   OpenAI-compatible provider (no real provider, no credits); screenshots.
7. **Docs** — Home 3 doc §19 (closure, measurements, Block D contract).
