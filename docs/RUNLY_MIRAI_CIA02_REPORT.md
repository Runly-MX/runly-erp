# MirAI CIA02 - Conversational capability engine (report)

Local, unpushed. Lab: `node scripts/mirai-cia/lab.mjs` (versioned; disposable Docker stack, real API + PostgreSQL, synthetic data) 16/16. `node --test` chat 484/484 plus ai, home-conversations, capabilities, planner unit tests green; eslint clean on touched files.

## Reused
Federated `search_runly` (authorized, exact-first, every module) for entity resolution; `propose_action` + proposal service (strict schema, permission, area scope, version guard, atomic claim, audit, idempotent confirm); `inventory.item.update`; Rich Entity Card references already stored on Home messages; context builder/operation budget (`callGroqRaw`, jsonMode). No second agent framework: one table, `ENTITY_ACTIONS` in `mirai-action-planner.js` (inventory item, contact, task), makes another module's record editable by conversation.

## Implemented
- `mirai-action-planner.js`: identifier (or what the conversation just showed: cards, searches, previous user messages) -> entity via search -> ONE tool-less JSON model call (record + action contract + existing custom fields + last operation) -> existing proposal. Model cannot choose the record id (server's wins); record text is passed as data. Provider down: the CIA01 rule still serves its one unambiguous shape, anything else says "No se modifico nada" and invents nothing.
- Custom fields: typo/variant-tolerant matching (`custom-field-match.js`, unique near match only), create-definition-and-set with confirmation card ("Campo nuevo"), permission `inventory.customfield.manage` checked at prepare and again at confirm, re-resolved at confirm to avoid duplicates.
- New conversations: the conversation is created on demand (once) when a proposal needs it; the turn's write reuses it.
- Describe-action hook on the module toolset for contracts.

## Natural cases verified (contract layer, simulated model answering the planner only)
New-conversation "Tengo este registro xmals19212, agrégale un campo personalizado de tipo sububicaicon y con el valor de T1" (no module/serie named, typo) -> proposal, nothing written before confirm, value persists after, audit, replay 409; same with provider 429 -> blocked, honest; "Cámbialo a T2" and "Haz lo mismo con mxl0000002" (context from prior search/operation); create field allowed / refused without permission / no duplicate on typo; two candidate records -> clarifying question; read question -> 0 model calls; other company's record -> nothing; reader without update -> no proposal; record notes with an injected instruction never reach the prompt; provider 503 -> blocked; concurrent change, expiry and other-user confirmation refused. Matrix: `scripts/mirai-cia/matrix.json` (extend it for new modules/phrasings).

## AI consumption
Write sentence: 1 model call (est. 563 input tokens p50, 1146 p95 by character estimate; replies ~20 tokens), vs 4+ rounds of up to 4000 tokens before. Reads and sentences without a change verb: 0 calls. Latency in the lab excludes any real provider. Real-provider measurement NOT run: needs your authorization to use the instance key (`RUNLY_CIA_REAL` path is only described, not implemented).

## Limits (honest)
- Model understanding is simulated: this certifies the pipeline, not Groq's comprehension of arbitrary phrasing. APTO for the engine contract on inventory (+ contact/task registered, untested in lab); NO APTO for general language understanding.
- The planner is gated by a broad list of change-verb stems (cost only); a verb outside it skips the planner and falls to the old tool loop.
- Only `*.update` actions of 3 entity types are registered; purchases has no update-by-conversation entity yet.
- An empty conversation row remains if the turn later fails after on-demand creation.

## CIA03 (concrete)
Register purchases orders/receipts and further entities in `ENTITY_ACTIONS` with their real actions (OC/factura identifiers via search; "¿cómo va la OC 6179?" reads through capability runner); LLM-free ResultSet follow-ups ("¿qué otros tienen ese valor?", group by model, Excel); lab cases for contacts/tasks/purchases; real-provider run when authorized; Home suggestions relevance (CIA04).
