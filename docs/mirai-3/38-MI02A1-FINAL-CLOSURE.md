# MI02-A1 final closure (2026-12-13)

Actualización del 19 de diciembre de 2026. La validación SQL pendiente se completó y el catálogo se volvió a medir. El [cierre vigente](46-MI02A1-REPORT.md) sustituye el veredicto histórico que sigue.

Supersedes the verdict of `36-MI02A1-CLOSURE-REPORT.md`. Local, unpushed. MI01 candidate untouched.

**MI02-A1: PARTIAL.** Everything that does not need PostgreSQL is done. SQL certification is a pending gate (lab PREPARED, NOT EXECUTED, see 37).
**MI02-A2: READY WITH CONDITIONS** (conditions at the end).

Reproduce: `node scripts/mirai-mi02a1/{matrix,accuracy,scenarios}.mjs`, `node --expose-gc scripts/mirai-mi02a1/perf.mjs` -> `docs/mirai-3/evidence/`.

## 1. Why 322 capabilities had no entity
Not missing contracts: the adapter only copied `operation.entities`, which almost no adapter fills (only inventory via the RME3 facade). Evidence for entities exists elsewhere: Home sources (8), native-domain specs (purchases/fleet), and the `module.entity.verb` names of operations. The classifier `capability-entities.js` now reads those; nothing is assigned from name coincidence across modules.

## 2-3. Classification of the 331 capabilities (generated, `mi02a1-entity-coverage.json`)
| Status | Count | Meaning |
|---|---|---|
| declared | 195 | one entity (8 Home-evidenced entities cover 51 of them; the rest by operation contract name) |
| multi | 68 | several explicit entities (purchases documents, fleet records, summaries) |
| transversal | 47 | selections, results, sources, file/content tools, RME3 core |
| by-design | 13 | schemas, catalogs, guides |
| pending | 8 | attendance (5), hr_users_eligible, identity_candidates, pfm_upcoming: insufficient evidence, left unclassified on purpose |

Declared-by-name entities are weaker evidence than Home/native ones; the matrix records `entityEvidence`. Modules with capabilities: 22 of 29 official modules; without capabilities: automations, company, growth, notifications, pos, bookings, ticketing. Custom (instance) modules are not counted: 13 exist locally in `modules/custom` and are instance data.

## 4. Entity registry
No second registry: entities are derived from the same registry entries (`entityRegistry(context)`, authorized per caller). 62 entities (singular/plural/aliases from `ENTITY_LABELS`, `idType` uuid, ResultSet production flag). Prisma models and columns are not exposed. Per-module coverage: see `mi02a1-entity-coverage.json` (`byModule`), e.g. lms 50/50 declared, notes 8/8, contacts 5/5, purchases 3 declared + 26 multi + 6 transversal + 1 by-design, core 0 declared (all transversal/multi, by design).

## 5. Transversal and multi-entity operations
`transversal` = acts on whichever records the module holds (selection/result/source/files); `multi` lists its entities explicitly. A transversal read that consumes ResultSets is compatible with any entity of its module; a write is never offered: `resultSetActions` reports every write as `batch_not_supported` (tested for a purchases order ResultSet over MCP; Home never sees writes). Matching entity does not unlock anything.

## 6. Indexed discovery (A static index, B company modules, C per-call memoized permissions, D ranked candidates, E execution stays in services)
Candidates come from a token index (plural/singular folded, stop words removed, strong vs weak aliases), are filtered by company modules, ranked, then permissions are evaluated lazily until the page is filled, so restricted top candidates never hide authorized ones (tested). Counts of candidates/checks are not returned to callers (leak); they go to `context.diagnostics`. Nothing is cached across requests; the index holds only static metadata and rebuilds when a capability is registered.

## 7. Measured, synthetic (previous full-scan registry = legacy vs indexed). p50 / p95 ms, permission checks per search
| Caps | legacy p50/p95 | indexed p50/p95/p99 | legacy checks | indexed checks | indexed examined |
|---|---|---|---|---|---|
| 100 | 1.1 / 1.4 | 0.19 / 0.67 / 0.67 | 117 | 3 | 6 |
| 1,000 | 7.3 / 11.9 | 0.50 / 2.2 / 3.6 | 1,017 | 2 | 6 |
| 2,500 | 17.1 / 22.0 | 0.61 / 1.2 / 2.3 | 2,517 | 2 | 6 |
| 5,000 | 43.7 / 69.1 | 1.2 / 2.7 / 3.5 | 5,017 | 2 | 6 |
Concurrency at 5,000 (10 rounds): 1 -> 341 ms legacy / 37 ms indexed; 10 -> 3,793 / 274 ms; 50 -> 24,317 / 1,109 ms. Index build (first call) 62 ms at 5,000. Heap: ~3 MB per 1,000 capabilities for the indexed registry (noisy; at 5,000 indexed used more heap than legacy: 14.9 MB vs 6.6 MB). Restricted caller (2 of 40 modules): checks 250 -> 2 and examined 5,000 -> 6 at 5,000, but latency is not better (2.2 vs 2.3 ms): the gain is authorization work, not time. Real catalog (74 tools, 331 capabilities): p50 0.1 ms, 3 permission checks per search, 6.6 candidates examined. Tokens (3 chars/token, MI01 estimator): discovery reply for 5 results ~720 tokens; progressive turn (domains + search + one schema) ~1,100 at 100, 1,000 and 5,000 caps versus 9,847 / 99,097 / 498,231 sending all schemas; known domain ~630. Earlier "550 tokens" excluded the entity fields and used a smaller reply. Recommended budget: <= 1,200 tokens per discovery turn, page <= 5.
All SQL counts are 0 by construction (no SQL in these labs). The Prisma double is not SQL performance evidence.

## 8. Accuracy on the real catalog (`mi02a1-accuracy.json`)
37 labelled queries written independently of the vocabulary tables, but by the same author who built them, so optimistic: positives (31) top-1 0.94, top-3 1.00, top-5 1.00; unknown terms (4) all rejected; ambiguous (2: "proveedores", "documento") both surface the two modules and `ambiguous` is set. One label was corrected ("fotografias del equipo" belongs to inventory evidence). Synthetic catalogs: top-1 1.00 (queries share a decoy word but each target has a unique term, so easy). Known limit: synonyms absent from the vocabulary (e.g. "impresoras") are not found; an in-module tie (e.g. "mis tareas") may rank `projects_task_detail` before `projects_list_tasks`.

## 9. Isolation and authorization tests that pass (no PostgreSQL)
Real `createMcpAccess` over a Prisma double: membership, company switch, role, module disabled, permission revoked, request-scoped memo, outsider rejected, no cross-company results; registry: surface, permission, module, restricted-candidate continuation, entity registry authorization, ResultSet expiry/invalidation/partial/entity mismatch, writes blocked. 13 tests in the mcp discovery and context files; regression 362 tests, 0 fail, 29 skipped (28 pre-existing plus the PG lab). Not proven: real SQL behavior.

## 10. Custom fields
Unchanged from 36: no `group` type exists in inventory custom fields; MI02-D must expose create-field, create-option, assign-option, replace/append separately over a stable ResultSet.

## 18 answers
1 Adapters never forwarded entity data that lives in Home sources, native specs and operation names. 2 195 declared + 68 multi + 47 transversal + 13 by-design = 323 classified. 3 8 pending. 4 Home sources, native-domain specs and operation contract names, projected from the existing registry. 5 62 entities (22 modules with capabilities of 29 official; instance modules excluded). 6 See `byModule`. 7 transversal/multi statuses; never write-enabled. 8 `resultSetActions` matches entity or declared multi entity, checks expiry/invalidation/coverage, blocks writes. 9 Authorization checks per search 5,017 -> 2 and latency 44 -> 1.2 ms p50 at 5,000. 10 6 candidates and 2-3 permission checks per search. 11 ~720 per 5-result reply, ~1,100 progressive turn vs 99k/498k full. 12 Flat tokens; p95 2.7 ms and 3.5 ms p99 at 5,000. 13 0.94 / 1.00 / 1.00 (author-biased). 14 See 9. 15 PREPARED. 16 NO. 17 No SQL evidence; vocabulary maintenance; author-biased accuracy; 8 pending entities; module-wide tie ranking; heap grows with the index. 18 Below.

## Conditions for MI02-A2
1. Run the PG lab (37) and record `sqlPerRequest` before any turn uses discovery with real users.
2. Wire discovery only through `buildDiscoveryContext`; never pass model-supplied company/user.
3. Cap discovery replies at 5 items; keep Home/MirAI read-only (224 reads, 8 Home).
4. Classify the 8 pending operations with their owners; extend `DOMAIN_VOCABULARY` for modules without capabilities when they gain them.
5. MCP coordination: entity metadata currently lives in `capability-entities.js`, not in MCP adapters; adopting `operation.entities` there is optional and must not change public responses.
