# MirAI CIA03 report

Verdict: NOT APTO for general natural-language understanding. The contract and simulated layers pass; the real-provider layer was blocked by the provider's daily token quota after a single real planner turn.

## Changes
- Planner gate: the verb list no longer gates the planner. Only questions are skipped; statements and corrections ("va en T1", "T1, no T2", "ya esta en T1") reach the planner and become confirmable proposals. Short follow-ups reuse the recent entity.
- `ENTITY_ACTIONS` reduced to `{ entity type -> action key }` (inventory_item, contact, task); the id parameter comes from the action contract (`describeAction.idParam`). Purchases is intentionally not registered: orders and receipts are read-only (reads via `run_capability`).
- Home query: custom-field value filter (`filters.customField = fieldId::value`, terms match field values), so "what else is there in T1", counts, group by model, laptops only and the Excel export all run on the real query engine over all records, not the card page. Prompt hints for export and custom-field queries.
- On-demand conversations are removed if the turn fails before any message or proposal exists (`dropEarly`).
- Provider quota: an HTTP 429 that names a per-day limit (TPD/RPD) is classified `provider_budget`, is not retried, and the user text no longer says "wait a moment".
- Planner prompt: never asks the user for the record id (found with real Groq).

## Reused
`search_runly`, `mirai-action-planner`, proposal service (confirm/audit/TTL/replay), capability runner, Home query engine and export, `scripts/mirai-cia/{lab.mjs,matrix.json,stack.mjs}` (single versioned suite).

## Evidence (disposable Docker stack, simulated provider)
`node scripts/mirai-cia/lab.mjs`: 30/30. Contract cases C01-C13 (typos, no module named, new conversation, ambiguity, no permission), K1 contact and K2 task through the same planner, conversation V1 (T1 put -> confirm -> others there -> count -> group by model -> laptops only -> Excel with all rows checked against the DB -> T2 -> same with another record), V2 purchases (order by "6179", pending delivery), safety S1-S5 (concurrent change, expiry, other user confirming, grouped query and export without inventory permission, other company sees 0 rows).
Regressions: 774/774 (chat, ai, home-conversations, home-query, capabilities). ESLint clean on the touched scope.
Planner tokens (estimate): p50 664 / p95 1352 input.

## Real provider (Groq, instance key, never printed)
- Limits observed: 100 requests/day, 8000 TPM, 200,000 tokens/day. The 429 body said `tokens per day (TPD): Limit 200000, Used 199732`. The daily cap, not the per-minute rate, is the most likely cause of the production "saturado" message; it is consistent with the earlier large multi-round prompts.
- Run 1 (27 turns) found the id-asking prompt bug, then hit the daily cap. Run 2 validated C01 only: 1 model call, 683 input / 261 output tokens, ~1.1 s, valid JSON, correct entity and parameters. The rest failed on quota, so they are NOT certified.
- Output includes reasoning tokens (261 out for a ~40-token JSON).

## Missing / limits
- Purchases: no editable entity; supplier, invoice link, "what arrived", serial numbers and open-order lists rely on existing read capabilities and are only tested for order lookup and pending delivery. The purchase-line partial receipt fixture swallows SQL errors and was not asserted.
- S4 asserts a refusal status (>= 400) and was not narrowed to the exact error.
- Contacts and tasks need an identifier with digits or a recent entity; resolving by plain name is not covered.
- Orphan-conversation cleanup has no dedicated test.

## CIA04
1. Rerun the real-provider matrix (20-30 requests) after the daily quota resets; keep the budget in mind: ~1k tokens/planner turn means ~200 turns/day on this tier.
2. Lower reasoning effort for the planner call.
3. Home suggestions relevance and error states in the composer.
4. Purchases reads: supplier, invoice, received items, serials, open orders; assert the partial-receipt fixture.
5. Name-based resolution for contacts and tasks; orphan-conversation test.
