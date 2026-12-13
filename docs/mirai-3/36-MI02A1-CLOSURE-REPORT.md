# MI02-A1 closure report (2026-12-13)

Verdict: **MI02-A1 PARTIAL. NOT READY for MI02-A2 as-is: READY WITH CONDITIONS** (see Conditions). Local only, unpushed. MI01 candidate untouched.

> Superseded by 38-MI02A1-FINAL-CLOSURE.md.

Generated evidence (re-run to refresh): `node scripts/mirai-mi02a1/matrix.mjs` -> `evidence/mi02a1-parity-matrix.csv`; `perf.mjs` -> `evidence/mi02a1-scale.json`; `scenarios.mjs` -> `evidence/mi02a1-scenarios.md`.

## Blocked / not simulated
- **PostgreSQL lab: BLOCKED.** No local PostgreSQL; the Docker daemon did not answer (`docker version` timed out 20 s) and the RC2 session owns lab reservations. What ran instead: the real `createMcpAccess` + `computeScopedPermissions` + discovery over an in-memory Prisma double (`capability-context.test.js`). It proves the identity -> company -> role -> module -> discovery chain, cross-company isolation, revocation and disablement on the next request, and grouped resolution (<= 6 queries per request, 0 repeated within a request). It does NOT prove SQL behavior or real memberships.
- Real SQL counts: 0 attributed to discovery by construction (pure in-memory over request-memoized lookups); real counts need the PG lab.

## Implemented in this closure
- `capability-context.js`: discovery context from authenticated user + company only; modules gated by installed/enabled/company-enabled + module ACL; per-request memo, never across requests.
- `declareHomeCapabilities`: the 8 existing Home sources join the registry on surface `home`, declare ResultSet generate/consume/selections. No executor added; MirAI turns untouched.
- `resultSetActions`: entity compatibility, expiry, invalidation, partial coverage, permission gating; every write is reported `blocked` (`batch_not_supported`) so no mass action is offered.
- Tests: 11 discovery/ResultSet/context tests. Regression (mcp, intelligence, result-sets, home-query, MirAI chat): 358 tests, 330 pass, 0 fail, 28 skipped (pre-existing skips).

## Verified numbers (current code)
| Item | Value |
|---|---|
| MCP tools | 74 |
| Modules with capabilities | 22 (incl. Home sources) |
| Distinct capabilities | 331 = 323 MCP + 8 Home |
| Read / modification | 232 / 99 (prepare+commit merged) |
| Surfaces | MCP 323, MirAI 224 (reads), Home 8 |
| Execution | 205 read handlers, 99 proposal-after-human-approval, 19 intelligence-runtime, 8 home-query-only |
| Bulk / batch | 0 |
| Entity declared | only 9 of 331; 322 have no entity (gap: adapters rarely declare entities) |

## Scale (synthetic, tokens via MI01 `estimateTextTokens`, 3 chars/token)
| Caps | A all schemas | B summary catalog | C progressive | D known domain | E ResultSet | p50 ms | p95 ms | 50 concurrent ms | accuracy top-5 |
|---|---|---|---|---|---|---|---|---|---|
| 10 | 934 | 121 | 542 | 342 | 193 | 1.6 | 4.0 | ~3 | 1.00 |
| 100 | 9,381 | 1,224 | 547 | 342 | 193 | 0.6 | 14.7 | ~16 | 1.00 |
| 500 | 47,161 | 6,371 | 550 | 342 | 193 | 2.6 | 66 | ~68 | 1.00 |
| 1000 | 94,431 | 12,847 | 550 | 342 | 193 | 3.4 | 138 | ~142 | 1.00 |
(See json for 50 and 250.) Accuracy is on synthetic self-consistent vocabulary: indicative, not a language benchmark. Search authorizes the whole catalog: `can()` runs N times per call (O(N), in-memory Set lookups, no SQL). Recommended budget: discovery turn <= 600 tokens, one schema <= 1.2k tokens; hard cap 10 items per page.

## Scenarios (see evidence/mi02a1-scenarios.md)
1-8 discovery approved and a read capability exists; none is declared functional because MI03 interpretation (filters, "mis", periods) and MI04/MI02-E (series in photos, invoices from documents) remain. 9 absent (no custom-field or mass-write capability). 10 only prepare/commit by human-approved proposal; relation to inventories not available.

## Custom fields (investigated, nothing written)
Inventory: `InvCustomField` (company-scoped; `fieldKey`, free `fieldType` varchar(30), `options` JSON, `categoryIds`, `required`, `onDemand`) and `InvCustomFieldValue` (one string value <= 2000 chars per item+field, unique). No dedicated "group" type was found in code: "grupo Necesidades Aeropuerto" most likely = assigning one option of an existing select-like field (or a multi value serialized in the string), possibly after creating the field/option. Distinct operations MI02-D must expose separately: create field definition, create option, assign existing option to items, replace vs append value. Reusable: `inventory-catalog-service` (field CRUD), `inventory-service` (values), `capabilities/inventory-actions.js` (proposals). Needs a stable ResultSet selection + batch contract (MI02-C). RME3 modules declare fields through `defineModel`; their capabilities would register via `homeQueries`/manifest in MI12; no manifest changed.

## 22 answers
1. 22 modules with capabilities (module registry count not re-derived). 2. 22. 3. 74. 4. 331. 5. 232. 6. 99 (all by proposal). 7. 0. 8. 224 reads discoverable, none wired to turns yet. 9. 8 Home sources declared. 10. All 224 reads (adapters already wrap MirAI tools). 11. Yes: `search/describe/schema/domains/related/resultSetActions`. 12. ~550 tokens per discovery turn. 13. Flat ~550 at 500 and 1000 vs 47k/94k full schemas. 14. Permissions via request-memoized access; module gate + per-capability permission list; discovery never grants execution. 15. Gone on the next request/call (tested). 16. Metadata + `resultSetActions`; writes blocked. 17. See custom fields. 18. Custom-field capabilities, stable selection and batch contract, mass-write approval (MI02-C/D). 19. Document extraction + purchase create capability + relations (MI02-E); only `create_from_source` proposal exists. 20. Inventory, Purchases, Projects, Files, Fleet. 21. O(N) authorization per call; 322 capabilities lack entities; no PG evidence. 22. Entities metadata in MCP adapters and any future MCP-side batch contract; public MCP unchanged.

## Conditions before A2
1. Run the PG lab once Docker/RC2 reservation allows. 2. Add entity declarations for the main adapters (inventory, purchases, fleet, projects, files). 3. Per-module index to cut O(N) authorization. 4. Home surface capabilities stay non-executable until A2 wiring.

## Files
New: `capability-context.js`, `capability-catalog.js` additions, `scripts/mirai-mi02a1/*`, `mcp/__tests__/capability-context.test.js`, docs 35-36 + evidence. Modified: `capability-registry.js`, `mcp/registry.js`, `capability-discovery.test.js`.
