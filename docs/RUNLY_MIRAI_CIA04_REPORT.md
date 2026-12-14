# MirAI CIA04 report

Verdict: NOT APTO for general natural-language understanding. 15 of 17 distinct real-provider requests were interpreted correctly (88%, target 95%); both misses were later covered by a prompt rule, one of them re-verified (N01 pass), the other (N03) still fails. No incorrect modification happened in any run.

## Changes
- Planner gate: the question mark no longer decides anything. Only a sentence that opens with an interrogative word ("que", "cuanto", "en que", "hay"...) skips the planner; "puedes ponerle T1?" and "me ayudas a cambiar..." reach it. The model still answers "ninguna" for comments, doubts ("creo que...") and what-if questions.
- By-name resolution (contacts, tasks): when no identifier resolves (numbers like a phone count as values) and the sentence is a change request, one small call extracts the name and the existing `search_runly` resolves it: one match proceeds, several ask which one (no second call), none says so. Cost gate = change verb or a sentence naming an editable record kind; no per-phrase rules.
- Purchases: new read `purchases_order_items` (equipment linked to an order through the real order -> inventory relation, with serials; says so when there are no links; inventory permission required). Reads stay read-only; no entity was registered as editable.
- Provider efficiency: planner call uses `reasoning_effort: low` and 300 output tokens (output dropped from 261 to ~70-150 tokens). Daily quota is detected only by Groq's `(TPD)`/`(RPD)` markers, never retried, and the user text uses the provider's own reset figure ("try again in ...") when present, nothing assumed otherwise.
- Home composer: for a natural instruction MirAI is the first row ("Continuar con MirAI", sent in the same Home conversation, no navigation) and quick actions, module pages, help and starters are removed; records stay. Short searches are unchanged. Inside an open MirAI conversation, any sentence of 3+ words continues the conversation first. No extra requests while typing.
- Orphan conversations: `dropEmptyConversation` extracted and unit-tested (kept when a message or proposal exists; DB errors never mask the turn error).
- Lab: one suite (`scripts/mirai-cia/lab.mjs` + `matrix.json`), fixed the purchase fixture (real partial receipt through the API, verified against the DB; inventory created from the line with serials; second open order). New `scripts/mirai-cia/ui.mjs` for visual QA.

## Evidence (simulated provider, disposable stack)
- `node scripts/mirai-cia/lab.mjs`: 54/54 (contract + simulated model): 12 natural cases N01-N12 and 5 holdout wordings H01-H05, contacts/tasks by identifier and by name (unique, ambiguous, not found), inventory 8-step conversation, Purchases 9-step conversation (OC-0006179: supplier, pending, received equipment and serials, invoice absent, requested vs received, Excel of open orders = DB count, other open orders), safety S1-S5.
- Regressions: 754 in chat/ai/home-conversations plus mcp, purchases, intelligence, home-query, capabilities and desktop lib suites; ESLint clean on the touched files.
- Visual (`node scripts/mirai-cia/ui.mjs`, EMULATED, no physical device): Chromium desktop, Chromium Android viewport 412x915, WebKit iPhone viewport 390x844, light and dark: MirAI first, no generic suggestions, confirmation card, nothing written before Confirmar, no horizontal overflow, no page errors. WebKit logs a cross-port CORS message from the disposable stack (harness, ignored). Shots in `docs/mirai-enterprise/cia04-shots/`. Software keyboard and physical iPhone were not tested.

## Real provider (Groq `openai/gpt-oss-120b`, instance key, synthetic data, never printed)
- N01-N12 + H01-H05 = 17 requests: 15 correct. Misses: N01 (value put in inventory location instead of the custom field; fixed by a prompt rule and re-run: pass) and N03 ("esta en T4" with no field named: still tries location and fails safely with "No encontre la ubicacion"; clarifying would be better).
- H01-H05 were not used to tune the prompt: 5/5.
- Per planner call: ~710-870 input, 70-150 output tokens, 0.6-1.2 s, 1 call (2 for by-name). Requests that fall to the normal tool flow cost 1,800-4,500 input tokens (e.g. thanks, information question, reader without permission). Reference only, not a certified average.
- Account limits observed today: 100 requests/day (33 left at the end, resets in ~16 h per the provider header), 8,000 TPM, 200,000 TPD. A transient 429/permission-style failure appeared once between runs and cleared; the daily-quota classifier was tightened after it. Limits are the account's, not general.

## Pending real certification
Rerun after the daily quota resets, over the whole matrix, with fresh wordings:
`node scripts/mirai-cia/lab.mjs --real --only N,H` (about 25 requests; stops on saturation).

## Missing / limits
- Error states are told apart by distinct server texts (daily quota with reset, temporary saturation, timeout, not configured, not found, ambiguous, no permission, pending/executed), not by distinct visuals.
- Telemetry: existing `chat_mirai_run` already stores model, tokens, latency, error; no new panel was built.
- `docs/mirai-enterprise/matrix.*` was not regenerated for `purchases_order_items`.
- Home query still has no custom-field filter UI; relation Purchases -> Inventory only exists for items created from an order line (documented in the tool result).

## CIA05
1. Real-provider certification run above; if still under 95%, fix N03-type ambiguity (location vs custom field) with a clarifying turn, not more prompt rules.
2. Physical iPhone/Android check with the software keyboard.
3. Regenerate the capability matrix docs; publish only with the owner's authorization.
