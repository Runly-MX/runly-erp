# MirAI CIA05 report

Verdict: NOT published, `latest` not promoted. The real-provider certification could not be completed (daily request quota of the instance's Groq account exhausted) and the first real attempts of the ambiguity cases failed before the final fix. Candidate prepared locally; nothing pushed.

## Final corrections
- Ambiguity is now settled by Runly, not guessed by the model: when a value fits a native parameter (location, area, model, brand, category; small declarative noun table) and a custom field of a similar name exists, and neither the sentence, the earlier messages nor the last operation name one of them, the planner asks with the real options ("¿Lo registro como ubicación principal o en el campo Sub ubicación?"). No value (T1..T4) is tied to a destination.
- The question is remembered: the next short reply ("Sub ubicación", "la principal", "mejor T2") reaches the planner together with the last four messages (data) and becomes the normal proposal with its confirmation card. A short value right after an operation also corrects it. Other short chatter ("gracias", "sí") goes to the normal conversation without a planner call.
- Home composer: inside an open MirAI conversation anything typed (even "T2") continues it first; "busca ..." keeps its own search row on top; `/ @ # > ?` modes are unchanged.
- "Que la tarea quede en alta" is a wish, not a question; a long statement with equipment + code ("Mi equipo X está ahora en el área T7") is no longer taken as an identifier lookup (`packages/core` identifier-query).
- Daily quota: the provider's reset figure survives the router, the write-blocked text no longer says "vuelve a pedirlo en un momento" for a quota.
- Matrix regenerated (`node scripts/mirai-enterprise/matrix.mjs`): `purchases_order_items` included (336 universal capabilities, 56 integrated reads).

## Results
Simulated provider / contract layer (`node scripts/mirai-cia/lab.mjs`): 70/70 (adds Z01-Z12 certification wordings, V3 clarify-then-correct, N03 now a clarification). Unit/regression: 1,256 pass, 0 fail (chat, ai, home-conversations, home-query, mcp, purchases, desktop lib, core); ESLint clean on touched files. Full repo quality/security/UUID/schema gates were not run (nothing pushed).

Real provider (Groq `openai/gpt-oss-120b`, synthetic data), FIRST attempts, before the final ambiguity fix:
- Z01, Z02, Z03, Z06: correct. Z04, Z05 (value with no destination named): wrong (tried the native location, failed safely, nothing written). Z10 not valid (quota). Z07, Z09, V3 steps, Z08, Z11, Z12: not run (quota).
- Valid first attempts: 4 of 6 (67%). Criterion of 95% NOT met; the structural fix for Z04/Z05 is verified only with the simulated model.
- Tokens per planner call: 888-894 input (previous messages included), 46-108 output, 0.6-1.0 s, 1 call. Earlier CIA04 results (15/17) are listed separately in its report.
- Zero wrong modifications, zero unauthorized operations, zero cross-company leakage observed (cross-company, reader and no-permission cases pass in the lab; real cross-company case Z12 pending).

## Single command to finish the certification (needs ~35 requests of the free tier, rolling reset about 18 h after the last use)
`node scripts/mirai-cia/lab.mjs --real --only Z,V3,N,H`
It stops itself on saturation. Pass criteria: >= 95% correct first attempts, zero wrong writes. Then: push, CI of the exact SHA, `pnpm docker:release` for api and web only (ERP code changed in apps/api, apps/desktop, packages/core), promote `latest` after digests are verified, `./update-local.sh` on each VPS (owner).

## Inventory and Purchases
Verified on real services (disposable stack): serial lookup, no-module sentences, existing/new custom fields with permission, contextual corrections, queries by custom field, counts, groups by model, laptops filter, Excel with all rows = DB. Purchases: order lookup by "6179", supplier, pending by unit, real partial receipt checked in the DB, received equipment and serials (`purchases_order_items`), invoice absence reported honestly, requested vs received, Excel of open orders = DB count, other open orders. No new Purchases writes.

## CORS message
`.../user/me due to access control checks` appears only in WebKit against the disposable stack (API and web on different loopback ports). Production CORS reflects the request origin with credentials (`apps/api/src/index.js`), so no production configuration was touched. Root cause not reproduced further (most likely a request cancelled on navigation); treated as harness.

## Visual QA (emulated, `node scripts/mirai-cia/ui.mjs`, 8 combinations)
Chromium desktop, WebKit desktop, Chromium Android viewport, WebKit iPhone viewport, light and dark: MirAI first for a natural sentence, no generic suggestions, short reply continues the conversation, "busca laptops" keeps the search row, confirmation card, nothing written before Confirmar, no overflow, no page errors; daily-quota state shows the provider's reset, keeps the earlier card, and says nothing was changed. Not tested: physical devices, software keyboard, Excel download in the browser (covered at API level).

## Five-minute manual test (iPhone, then Android if available), on the Test company
1. Home: type "Tengo este registro <serie real de prueba>, agrégale sububicación T1". The first row must be "Continuar con MirAI"; Enter. A confirmation card appears; the record is unchanged until Confirmar.
2. Type "El <serie> está en T4": MirAI must ask whether it is the main location or the Sub ubicación. Reply "Sub ubicación": a new card with T4.
3. Reply "mejor T2" after confirming: card with T2. Say "gracias": a normal reply, no card.
4. Type "busca laptops": the search row is first. With the keyboard open, scroll and rotate: composer and results stay visible.
5. Ask "¿Cómo va la OC <folio>?", then "¿qué equipos llegaron?": equipment and serials, or an honest "no hay vinculados".
Record any step that fails with a screenshot.

## Blocking vs not
Blocking publication: real certification (>= 95%) pending the quota. Not blocking: physical-device coverage, error-state visuals beyond text, no telemetry panel.

## Rollback
Nothing is published. After a release, rollback = repoint `latest` to the previous immutable tag and run `./update-local.sh` on the VPS; no migrations are involved.
