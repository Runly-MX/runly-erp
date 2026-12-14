# MirAI CIA01 - Production reality audit and action reliability

Status: closed locally 2026-12-14 (unpushed, nothing deployed, no shared-DB migration). Lab: `.e2e/cia01-lab.mjs` (disposable stack, simulated provider, synthetic data) 10/10; `node --test` chat + ai + home-conversations 739/739.

## 1. Verified root causes of the incident

1. The request needed the LLM on every path. `mirai-home-turn.js` only had two LLM-free routes (exact search, pre-read of a serial). A modification went classifier -> tool loop -> `propose_action`, so any provider 429/5xx ended the turn.
2. `inventory.item.update` had no custom-field parameter. Even a healthy provider could not set a field on one item (only `inventory.items.bulk_update` over a ResultSet, opt-in). Capability declared at module level, not invocable for this sentence.
3. The message was misleading for writes. `stopText` appended "no se pudo completar el resumen" whenever partial cards existed, including for a modification (it had pre-read the serial).
4. A rate-limit burst locked everyone out. 3 consecutive 429s open a 120 s per-provider circuit (`ai-runtime.js`); `isConfigured()` then turned false and the Home answered every MirAI turn with 503 "MirAI no esta configurado en este entorno" for the whole instance, blocking even LLM-free routes. (Reproduced in the lab.)
5. Contributing (code-evidenced, not measured in production): profile `reduced` allows 4000 input tokens per round and 12000 per operation against Groq's ~8k TPM free tier, and `respectRateLimit` waits 15-30 s then retries once, so one multi-round turn can itself exceed TPM. Production token/429 telemetry was not available here; confirm in `chat_mirai_run.error='rate'` and `context` before tuning.
6. Pre-existing limit found: in a NEW Home conversation (no conversationId yet) no proposal can be stored (`mirai_action_proposals.conversation_id` NOT NULL), also for the model path. Direct route is skipped there; CIA02.

Groq was not assumed: 429 -> `rate` text is correct classification; the defect is what the system does with it.

## 2. Flow map (composer -> service)

Home composer -> `POST /home/conversations/:id/turns` -> `home-conversations/service.js` (deterministic search kinds first) -> `miraiReply` -> `mirai-home-turn.js homeTurn`: [CIA01 direct route] -> `classifyTurn` (rules; model only for live/web) -> `buildContext` -> `runMiraiToolLoop` (tools: search_runly, show_query_result, use_module/propose_action, show_records, find_capabilities/run_capability) -> proposal card -> `POST /chat/mirai/proposals/:id/confirm` (`mirai-proposal-service.js`: atomic claim, permission re-check, execute, audit, note). Confirmation never needs the LLM.

## 3. Capability availability (inventory/purchases)

| Capability | Declared | Implemented | Conversational (NL) | Certified |
|---|---|---|---|---|
| Inventory read (search, deep search, queries) | yes | yes | yes (pre-read + run_capability) | MI02-E |
| inventory.item.update (columns) | yes | yes | yes (model) | MI02 |
| inventory.item.update + customField (existing field) | now | now | yes, LLM-free for explicit id+field+value | CIA01 lab |
| inventory.items.bulk_update (1 custom field) | yes | yes | model, opt-in env | MI02-D |
| Create custom field definition | `customFields` kind in plan.create | yes | blocked from Home on purpose | no |
| inventory.item.custom_field.set (NEW_ACTIONS) | declared | not found as separate action | no | no |
| Purchases reads/line/receipts | enterprise expansion | see 90e2e6ee2 | model path only | real-model cert pending |

Purchases was not re-engineered in CIA01: it has no LLM-free route yet and inherits fixes 4 and 3.

## 4. Changes (P0)

- `inventory-actions.js`: `customField {field,value}` on `inventory.item.update` (existing, enabled field only; accent/space/underscore-insensitive; ambiguous -> error; select options checked; before/after preview; version guard and area scope reused).
- `mirai-direct-actions.js` + `mirai-home-turn.js`: LLM-free proposal for "actualiza/cambia ... <id con digito> ... campo X valor V" when the identifier resolves to exactly one item of the company; unknown field/permission/ambiguity answered deterministically; native columns (ubicacion, estado...) are left to the model.
- Write requests the provider cannot handle: "No se modifico nada", never "resumen".
- `ai-runtime.js`/`service.js`: Home no longer refuses with "no configurado" while the provider is merely circuit-open.

## 5. Evidence (lab, before/after)

Before (HEAD 90e2e6ee2 behaviour, from code and first lab run): incident phrase with 429 -> 2 provider calls, "saturado ... resumen" text, no proposal; after 3 failures every turn 503 "no configurado".
After: P1 incident phrase with provider 429 -> proposal, 0 provider calls; P2 confirm writes T1, audit row, replay 409; P3 "sububicacion" variant shows before T1 / after T2; N1 unknown field -> explanation, no field created; N2 user without inventory.item.update -> no proposal, value unchanged; N3 other company's serial not resolved; N4 concurrent change -> proposal failed, value kept; N5 expired -> 409; D1 unsettled write + 429 -> "No se modifico nada"; D2 provider 503 -> exact serial search still answers. Simulated provider only: no real-model or latency/token measurements in CIA01.

## 6. Not done (roadmap)

- CIA02: new-conversation proposals; pronoun/previous-card references ("cambiala a T2", "haz lo mismo con ese equipo") from authorized conversation records; field-definition creation behind permission `inventory.customfield.manage` with confirmation.
- CIA03: LLM-free "muestrame los articulos con sub ubicacion T2 / agrupa por modelo / Excel" over ResultSets.
- CIA04: intent -> capability subset selection (avoid sending the whole toolset), TPM-aware budgeting, drop 15-30 s retry sleep for interactive turns; production telemetry via `chat_mirai_run`.
- CIA05: Purchases direct routes (requisitions, POs, receipts) on the same pattern.
- CIA06: Home suggestions relevance for clear modification intents. CIA07: 100-request certification matrix with real provider (p50/p95, tokens). CIA08: iPhone/Android/desktop QA. CIA09: injection-in-records and cross-module negative suite.
- Not covered: the 100-request matrix, real-provider runs, device QA, suggestion-menu relevance.

## 7. Verdict

CIA01 P0 scope: APTO locally for the inventory custom-field case (simulated provider, disposable stack). Broader goal (general natural-language action engine, Purchases, 100-case matrix): NO APTO, deferred to CIA02-CIA09. Risks: parser is deliberately narrow; the incident sentence was reproduced from the report, not from production logs; production deploy and the Groq TPM hypothesis remain unverified.
