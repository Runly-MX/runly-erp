# MirAI 2.0 Block D — AI Gateway, budget, providers and administration (design)

Status: approved by the owner on 2026-12-06 (Block D authorization). Builds on Home 3 Block C
(`docs/RUNLY_HOME_3_CONVERSATIONAL_C0.md` §19, "Contrato para el Bloque D"). No new AI microservice, no AI framework,
no vector store, no streaming conversation (Block E), no spending during development.

## Goals

1. One logical provider, **Gateway**, with two variants (OpenRouter, Vercel AI Gateway), next to Groq and Ollama.
   Optional: with nothing configured Runly behaves exactly as before Block D.
2. A small, versioned capability and price catalog; the automatic router only uses models whose price and capabilities
   are known.
3. Deterministic routing by profile (economy, balanced, advanced, custom), capability, privacy, budget and fallback.
4. A persistent monthly budget per instance with atomic reservations covering every round of an operation, explicit
   uncertainty, reconciliation, and no automatic top-ups.
5. Telemetry that keeps reported, estimated, reconciled and unknown values apart.
6. An instance administration screen (simple and advanced) with encrypted credentials and a usage panel.

## Verified provider facts (official docs and public catalogs, 2026-12-06)

| | OpenRouter | Vercel AI Gateway |
|---|---|---|
| Chat Completions | `POST https://openrouter.ai/api/v1/chat/completions` | `POST https://ai-gateway.vercel.sh/v1/chat/completions` |
| Auth | `Authorization: Bearer` | `Authorization: Bearer` |
| Model ids | `creator/model` (`qwen/…`) | `creator/model` (`alibaba/…` for Qwen) — ids differ per gateway |
| Cost in response | `usage.cost` (credits; treated as USD, labelled "reported") | not in Chat Completions `usage`; only via lookup |
| Cost lookup | `GET /api/v1/generation?id=` | `GET /v1/generation?id=` (`total_cost`, async: may be "not found" at first) |
| Key / balance check with the inference key | `GET /api/v1/key` (`limit`, `limit_remaining`, `usage_monthly`, `limit_reset`) | `GET /v1/credits` (`balance`, `total_used`) |
| Per-key limit | yes, `limit` + `limit_reset` monthly (UTC); set in dashboard | API-key budgets (daily/weekly/monthly), soft caps; dashboard |
| Insufficient credits | 402 (`limit_source`), budget/limit also 403 | 402 (`quota_for_entity_exceeded` for budgets) |
| ZDR per request | `provider: { zdr: true }` (+ `data_collection: "deny"`) | `providerOptions.gateway.zeroDataRetention: true` (needs a paid team; 400 `no_zdr_providers_available`) |
| Provider restriction | `provider.only/ignore/order`, `allow_fallbacks` | `providerOptions.gateway.only/order` |
| Model fallback | top-level `models[]` | `providerOptions.gateway.models[]` |
| Cancellation | non-streaming requests keep running and are billed | not documented: treated the same |
| Tools / structured output / reasoning | OpenAI shapes; `require_parameters` to enforce | OpenAI shapes; `reasoning` / `reasoning_effort` |
| Streaming | SSE (`stream: true`) | SSE (`stream: true`) |

Consequences: Runly never uses gateway-side model fallback (`models[]`) or provider fallback outside the policy; it
sends `allow_fallbacks: false`/`only` only when the admin restricts upstream providers, does not send
`require_parameters` (implementation decision: OpenRouter would then exclude upstream providers that ignore an
optional parameter such as `temperature`; every curated model supports tools), and computes cost itself when the
gateway does not report it. A cancelled or timed-out non-streaming call is assumed charged.

## Decisions

### Gateway adapter (D1)

- `services/ai/gateway/gateway-variants.js`: fixed endpoints per variant (no URL from the UI or the database). An
  operator-only env override `AI_GATEWAY_LOCAL_OVERRIDE_URL` is honoured only for `http://127.0.0.1` / `localhost`
  (tests with simulated gateways). Requests use `redirect: "error"`.
- The shared transport stays `ai-client.js#chatComplete`; it gains `extraBody`, `extraHeaders`, `redirect`, a
  `maxAttempts` honoured per target, the response `id`/`provider` fields, `status` classification
  (`auth`, `credits`, `budget`, `forbidden`, `model`, `rate`, `server`, `timeout`, `network`, `invalid`,
  `cancelled`) and `sent` (whether the request may have reached the provider, for accounting). Error messages never
  include request headers or bodies.
- Variant specifics (`buildBody`, `parseCost`, `keyStatus`, `lookupGeneration`, error codes) live in the variant
  object. Streaming is prepared (the variant exposes `stream` support), not used.

### Catalog (D2)

- `services/ai/gateway/model-catalog.js`, `CATALOG_VERSION = "2026-12-06"`: curated logical models with per-gateway
  ids and prices verified from both public `/models` endpoints on 2026-12-06. Prices are stored as integer
  **pico-USD per token**; costs as integer **micro-USD** (BigInt in JS, `bigint` in SQL). No floats in accounting.
- Each entry: `key`, `family`, `ids {openrouter, vercel}`, `contextMax`, `outputMax`, `text`, `vision`, `tools`,
  `structured`, `reasoning`, `streaming`, `price {openrouter, vercel} {input, output, cacheRead}`, `priceAt`,
  `tier` (`economy` | `standard` | `advanced`), `restrictions`, `status` (`active` | `deprecated`).
- Discovery: the admin presses "Actualizar catálogo" (or the worker once a day) to read the public `/models` of the
  selected gateway; the result is cached in `instance_config['ai.catalog.snapshot']` with its date. It only marks
  curated entries as `unavailable` or `price-changed` (live price above the curated one); reservations always use the
  higher of both prices. New models never enter the automatic router. Opening Runly never calls a gateway.

### Router (D3)

- `createAiRouter` keeps its contract (`runTask`). It asks the shared **AI runtime** (`services/ai/ai-runtime.js`,
  set at API boot with Prisma) for a **route plan**: an ordered list of at most 2 targets.
- Inputs: task profile (weight, capabilities needed, data class), runtime settings (enabled, providers, profile,
  privacy, custom per task), availability (keys, circuits), catalog, budget state. Env model overrides
  (`CHAT_MIRAI_MODEL`, …) still force Groq as today.
- Profiles: **economy** Groq/Ollama first, Gateway only when they cannot run the task (missing, disabled, or missing a
  capability); **balanced** base provider for light tasks, Gateway first for heavy tasks marked `gatewayPreferred`
  (transcript analysis, builder draft, ledger import); **advanced** Gateway first for every heavy task, base provider
  for light tasks (classifier, help); **custom** the admin's per-task provider/model, else balanced.
- Gateway model choice: the cheapest catalog entry of the profile tier (economy → economy tier; balanced → standard
  or lower; advanced → advanced or lower, never above) that has the needed capabilities, an id and price on the
  selected gateway, is not unavailable, and fits the context profile. Custom may name any curated model.
- Fallback: only to the next target of the plan, only for `rate`, `server`, `timeout`, `network`, `credits`,
  `budget`, `model` failures, never after cancellation, never across a privacy policy the task does not allow, at
  most one fallback per call. The tool loop is unchanged: a failed model call executed no tool.
- Native Home operations never reach the router (Block C invariant kept); the classifier rules are unchanged.

### Privacy (D7)

- Each task declares a data class: `general`, `business`, `financial`, `documents`, `images`, `transcripts`.
- Each target has a tier: `local` (Ollama), `external` (Groq, Gateway), `external-zdr` (Gateway with ZDR requested).
- Instance policy per data class: `local` | `zdr` | `external` (default `external`, i.e. today's behaviour) plus
  `gatewayAllowed` per class and `requireZdr` for the gateway. A target is allowed only if its tier satisfies the
  class policy; fallback candidates are filtered by the same rule. Users' permission to read data is not permission
  to send it out: the policy is checked before every call.
- Development and tests use synthetic fixtures only.

### Budget (D4)

- Settings: `budget.monthlyUsd` (decimal string → micro-USD), `budget.timezone` (default instance timezone,
  `America/Mexico_City`), period `YYYY-MM` in that zone. Applies to paid targets (Gateway). Groq and Ollama are
  recorded, not budgeted (their billing is outside Runly).
- Table `ai_spend` (one row per paid operation). Reservation in a transaction holding
  `pg_advisory_xact_lock(hashtext('ai_budget:' || period))`: committed = sum of row charges in the period; reject if
  committed + reservation > limit. Row charge: `reserved` → `reserved_micro`; `settled` →
  `coalesce(reconciled, reported, estimated) + uncertain`; `uncertain` (abandoned) → `reserved_micro`; `released` → 0.
- Reservation = rounds × per-call max cost, per-call max = input estimate (Context Builder operation budget split per
  round, or the request estimate) × input price + `max_tokens` × output price (reasoning counts inside `max_tokens`
  on both gateways). MirAI operations reserve for their whole tool loop (`MAX_TOOL_ITERATIONS` rounds, capped by the
  operation token budget); other features reserve one call.
- During the operation each call adds its estimated cost (tokens × price, ceil) and reported cost if any; before each
  call the remaining reservation must cover that call's max, otherwise the call is refused (`budget`).
- A call that failed after it may have reached the provider (timeout, network, 5xx, cancellation) adds its max cost
  to `uncertain_micro`; pre-processing rejections (401/402/403/404/429) add 0.
- Settlement on success/failure/cancel. Rows still `reserved` after 15 minutes (crash) become `uncertain` keeping the
  reserved amount; never auto-released. Reconciliation (worker, every 10 minutes, at most 3 attempts per row) reads
  `generation?id=` for settled rows without a reconciled cost.
- Exhaustion: no paid call starts; Groq/Ollama targets remain if the policy allows; otherwise the user gets
  "MirAI alcanzó el presupuesto mensual". A new month starts a new period; nothing is bought or raised.
- Internal budget and external balance are separate: the panel shows the gateway's own balance/limit when the key
  can read it, else "desconocido".

### Telemetry (D5)

- `ai_calls[]` entries (Block C) gain `gateway`, `effectiveProvider` (OpenRouter `provider` field), `generationId`,
  `costEstimatedMicro`, `costReportedMicro`, `fallbackFrom`, `failure` (class) — strings for micro amounts. The run's
  `context` gains `spendId`. Costs per operation live in `ai_spend`; `chat_mirai_run` is not migrated (its Prisma
  model is shared with other sessions). Non-MirAI features are covered by `ai_spend` (paid) only.
- Unknown is `null`, never `0`. No prompt, document or key is ever stored.

### Credentials and administration (D6)

- Gateway keys are sealed with AES-256-GCM in `ai_credential` (same scheme as the ticketing vault): keys from
  `AI_CREDENTIAL_KEYS="k1:<base64 32 bytes>[,k0:…]"` (first seals, all open; rotation = add a new first key, re-save,
  drop the old). AAD binds the row to its variant. Without `AI_CREDENTIAL_KEYS` the UI cannot store keys and says so;
  env keys still work.
- Env compatibility: `OPENROUTER_API_KEY`, `AI_GATEWAY_API_KEY` (Vercel). Precedence: a stored key wins over the env
  key of the same variant; the UI shows the source. Groq/Ollama stay env-configured (unchanged).
- Non-secret settings in `instance_config['ai.settings']` (Zod-validated JSON, versioned `v: 1`). No row = current
  behaviour.
- Endpoints `/ai/admin/*`: `GET settings` (status, sources, fingerprints — never keys), `PUT settings`,
  `PUT/DELETE credentials/:variant`, `POST test/:variant` (key/balance endpoint only — no inference, no cost),
  `POST catalog/refresh`, `GET usage?from&to`. Read: `core.instance.read` + instance admin; write:
  `core.instance.update` + instance admin (platform owner, or the admin of a single-company instance). Usage is
  instance-wide, so the same rule.
- The model never sees settings, keys or budget tools; nothing a model returns changes them.

### UI

- Settings section "MirAI e IA" (instance settings): simple mode (enable, Groq, Ollama, Gateway on/off, variant,
  key + test, monthly budget, profile, status) and advanced mode (per-task provider/model, allowed models, output and
  context limits, fallback, privacy per data class, ZDR). Usage panel: budget, confirmed, pending estimate,
  reservations, uncertain, available, requests, tokens, cost by provider/model/feature, errors, latency, fallbacks,
  daily evolution; period selector; empty states. Existing `@runly/ui` components and chart helpers only.

## Out of scope

Streaming conversation, multimodal Home, documents/photos/reports/call summaries (Block E); company-level budgets
(the `company_id` column and the reservation key are ready); BYOK at the gateway; real-provider tests.
