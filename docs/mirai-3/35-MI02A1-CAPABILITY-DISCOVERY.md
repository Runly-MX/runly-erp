# MI02-A1 — Universal capability contract and progressive discovery

Status: PARTIAL (local, unpushed). Reference candidate MI01 `aac3b1086` untouched.

## What exists
- Reused registry: `services/intelligence/capability-registry.js` (`createUniversalRegistry`, already fed by MCP). No second registry.
- Contract: `capability-contract.js` (schemaVersion 1, kinds read/preparation/modification/deletion/configuration, surfaces mcp/mirai/home/frontend/automation, model schema strips company/actor/permission fields).
- Adapter: `capability-catalog.js` annotates every existing MCP binding (reads -> `read`, prepare/commit -> one `modification` capability) and holds a deterministic Spanish vocabulary per domain. Called once from `mcp/registry.js`. MCP tool names, schemas and responses are unchanged.
- Discovery API (all require an authorized context: surface, `can`, `moduleKeys`): `domains`, `search`, `describe`, `schema`, `related`, `inspect` (administrative). Pages of at most 10, compact items <= 160 chars of description.
- Tests: `mcp/__tests__/capability-discovery.test.js` (7). Regression run of mcp, intelligence and MirAI chat tests: 0 failures.

## Measured on current code (2026-12-13)
- MCP tools: 74. Modules with capabilities: 22. Distinct capabilities: 323 (224 read, 99 modification via prepare/commit). Capabilities visible to MirAI: 224 (read only). Home: 0 declared yet.
- Discovery step ("switches", 5 results): 2,128 bytes (~532 tokens). One schema: ~1 KB. Full compact+schema catalog: 1.65 MB, so sending everything is not viable.
- Synthetic scale (search, 5 results): 10 caps 1,901 B / 0.2 ms; 100 caps 1,918 B / 0.7 ms; 1,000 caps 1,934 B / 7.4 ms. Initial context is flat; full catalog grows linearly (21 KB -> 2.2 MB).
- Revocation: nothing is cached; permissions are evaluated on each call (test: revoke -> next describe/search returns nothing).

## Not done (needed before A2)
1. PostgreSQL lab with real memberships/permissions; the caller must build `moduleKeys` (installed + company-enabled) and `can`, no resolver is wired yet (one grouped permission resolution per request is the plan to avoid per-tool queries).
2. Wiring into MirAI turns (A2) and Home surface declarations.
3. ResultSet compatibility is metadata + ranking only (`resultSetSupport`, `resultSetCompatible` filter); no validation against live ResultSets.
4. Generated parity matrix (MCP/MirAI/Home) and the 10 business scenarios evaluation.
5. Custom fields (group assignment "Necesidades Aeropuerto") not investigated; belongs to MI02-D. Spanish vocabulary covers 9 domains; other modules need an entry in `DOMAIN_VOCABULARY`.
6. 250/500-capability points, p95 under concurrency and SQL-count measurement.

## Adding a capability
Register the MCP/MirAI tool as usual; it is annotated automatically. Add a `DOMAIN_VOCABULARY` entry for new domains.
