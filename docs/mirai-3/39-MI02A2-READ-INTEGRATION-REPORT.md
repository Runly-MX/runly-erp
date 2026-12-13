# MI02-A2 report: functional enterprise read integration (2026-12-13)

Local, unpushed. **Verdict: MI02-A2 PARTIAL: code complete and tested with doubles; disabled for real users; PostgreSQL and real-service execution are mandatory certification gates.** READY WITH CONDITIONS for MI02-A3.

## What was built (reused, not duplicated)
- `routes/chat/mirai-capability-runner.js`: two tools, `find_capabilities` (max 5 candidates, with parameter names) and `run_capability`. Wired into the existing Home MirAI turn (`mirai-home-turn.js`, `mirai-service.js`): same tool loop, budget, rounds and guards of MI01; no new agent.
- Identity and company come only from the authenticated turn (`buildDiscoveryContext`, with the runner's `policyAllows`); model arguments never carry them (a `companyId` in input is rejected by the strict schema before reaching the service).
- Execution reuses the MCP adapters' own read definitions in-process (`registry.create(module).queries`, `access.company/module`, `readPermission`, `adapter.guard`, schema parse): no HTTP, no OAuth grant. The owning service keeps final authorization.
- Home capabilities (8) now also declare surface `mirai`; the runner tells the model to use the existing `show_query_result`, so ResultSets, paging, filters and "agrupalos / cuantos son / ahora solo..." continuity are the existing Home 3 mechanism. Results from `run_capability` are compact JSON (6,000-char cap, largest array trimmed with `truncado`, totals and a hint) and do NOT create ResultSets (documented gap).
- Activation: `MIRAI_UNIVERSAL_READS=true` (default off; `.env.example`). Off: no tools, no prompt line, registry not even built. Allowed modules default to inventory, purchases, fleet, projects, files, contacts (`MIRAI_READ_MODULES`).
- Classification fixes that came with it: selection/result/source/receipt tools are now `transversal` (they need a bound selection) and have runtime `selection-bound`; stop words and specificity bonus improve ranking. Not runnable from MirAI: writes, proposals, intelligence-runtime tools, selection-bound tools, the 8 pending operations, modules outside the allow-list, `by-design`/`transversal` entries.

## What MirAI can actually run (when enabled)
45 capabilities: contacts 3, files 4, fleet 11, inventory 9, projects 9, purchases 9 (of 232 reads; 8 of them Home sources routed to `show_query_result`). The rest of the 224 MirAI-declared reads stay out until classified and certified.

## Journeys (`mi02a2-journeys.json`; discovery against the real catalog, services NOT executed)
All 10 reach an authorized executable candidate in the top 5: switches and computer inventories (Home item), vehicles (`fleet_vehicles_page`), pending maintenance (`fleet_reports_page`), my tasks (Home task), purchases this month (Home order/invoice, `period=month`), purchase order search, serial number (`inventory_deep_search`), photos of an equipment (`inventory_evidence`), contacts (`contacts_search`). "Works end to end" is NOT claimed for any of them: that needs real services. Still MI03/later: interpreting "switches" as a type filter, "pendiente" as a rule, "mis" as the signed-in user, relating a photo to a specific equipment without page context, MI04 document intelligence.

## Cost (estimated with the MI01 estimator, 3 chars/token)
Two tool definitions: 266 tokens per turn (only when enabled). A find reply with 5 candidates: ~80 tokens (names + parameter names). Typical journey: 266 + ~80 + the run result (<= ~2,000 tokens at the 6,000-char cap). No latency/steps measured against real services; with the Prisma double the discovery step is sub-millisecond.

## Tests (all with doubles, not SQL)
`mirai-capability-runner.test.js` (5): off by default, 5-candidate cap, unauthorized/unknown yield nothing and "no inventes", identity from server and strict input, truncation, revocation and module disablement on the next call, writes/intelligence/selection/Home not runnable. Discovery and context tests updated (18 in the three touched files). Regression: mcp, intelligence, result-sets, home-query and chat: 670 tests, 0 fail, 29 skipped (pre-existing + PG lab). Matrix regenerated (183 declared, 41 multi, 86 transversal, 13 by-design, 8 pending). No write path added; no commercial AI used; the 5,000-capability lab was not repeated (the ranking tweak does not change complexity).

## PostgreSQL
**Not executed.** Docker/PG unavailable and RC2 owns the lab slot; the prepared lab (37) is unchanged. Mandatory before enabling for real users: run it and record `sqlPerRequest`; also run one real-service read per priority module against a disposable database (these adapters were only exercised with fakes).

## Limitations for real users
Flag off by default; no real-service execution evidence; no ResultSet for `run_capability` results; no pagination hint beyond what each service returns; modules outside the six not exposed; vocabulary is Spanish-only and hand-maintained; tie order inside a module may pick a less specific operation.

## For MI02-A3
1. PG lab + real-service smoke per module. 2. Optional: let selected read results create ResultSets (needs a generic item/id contract per adapter). 3. Classify the 8 pending operations and widen the module list. 4. Real latency/step measurements through a turn.
