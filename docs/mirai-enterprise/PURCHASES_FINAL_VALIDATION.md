# Purchases Intelligence: final validation

Base commit: 90e2e6ee2. Release scope: restricted writes (see below). No further commercial AI calls were made after the 16 listed.

## Unit-of-measure fix
`purchases_pending_delivery` groups pending quantities by the literal unit of each line (trimmed, case-insensitive; empty unit = "(sin unidad)").
Different units are never added and never converted (the ERP defines no equivalences). The answer carries `totalesPorUnidad`
(pending, pending lines, orders) over the whole filter, `porUnidad` per order and the exact pending lines. The order card shows
"Pendiente de recibir" per unit ("3 pza · 60 m"). Lab: pieces, metres, boxes, unknown unit and a "PZA " spelling variant. Amounts per currency
(ordered / invoiced / paid) stay separate (lab controls).

## Evidence
- scripts/mirai-purchases/lab.mjs: 37 controls, 3 write journeys, 0 failures.
- scripts/mirai-purchases/lab-admin.mjs: 9 checks (writes OFF by default, instance/company/environment ceilings, disable blocks prepare and confirm,
  read module toggle, receipt idempotency and excess refusal), 0 fatal. Report: purchases-lab-admin-report.json.
- scripts/verify-purchases-card.mjs: order card on a disposable full stack, desktop and phone, light and dark; screenshots in purchases-card-shots/.
  A real defect was found and fixed: the chat attachments gate did not include purchase orders, so documents never rendered.
- scripts/mirai-purchases/cert-live.mjs, dry mode (no provider): 11/11 journeys plus stale-receipt, permission-revoked and capability-disabled controls.

## Real-model certification (Groq openai/gpt-oss-120b, synthetic data)
Incomplete. 16 provider requests were made (10 answered, 6 rejected with 429 "tokens per day" limit of the organization's on-demand tier);
no credits were bought. Journey 1 passed. Journey 2 did not pass in 2 tries (the model chose a different tool path; the harness stub had no
`service.run` for the generic query tool). Journeys 3 to 9 were not run. Estimated cost is far below the 0.50 USD cap; the limiter was the daily token quota.
Nothing was marked certified: the new writes stay uncertified, restricted and OFF by default. Journeys 3 to 9 need a new run after the quota resets.

## Pending
Advanced invoice relations, document reconciliation, real-model journeys 2 to 9.

## Release scope: held writes
`purchases.order.line.add`, `purchases.order.line.update` and `purchases.receipt.create` are in `HELD_ACTIONS`
(`mirai-enterprise-catalog.js`): tier `restricted`, unavailable on every path (server environment list, instance or company policy, enable-all
quick profile, panel visibility, Home opt-in). The only lift is the in-process `liftHoldForLab()` used by the certification labs. A key leaves
`HELD_ACTIONS` only after its real-model journeys (6a, 6b, 7a, 7b) pass. Draft order create/update remain as certified before. Test:
`mirai-enterprise-policy.test.js` (held writes stay restricted), `lab-admin.mjs` first check.

Verified by services and PostgreSQL (not by a real model): all reads, selections, per-unit pending, per-currency spend, order card, documents, the three held writes.
Certified with a real model: journey 1 only (partial; see above).

## Harness
`service.run is not a function` came from a stub; the harness now builds the production Home query service. Journey 2 accepts select/selection_read
(with selectionId continuity and owner+company+conversation binding) or an equivalent working `show_query_result`, judging the result and SQL
fixture count rather than the tool. Dry runs: default route and `CERT_DRY_ALT=yes` both pass; full dry 11/11. Resume with
`CERT_LIVE=yes CERT_ONLY='^2|^3'` (and so on) when quota exists; the 60-call cap applies per run.

## Final regression (candidate)
Unit: chat + purchases + ai 743/743, MCP 120 pass, 28 skipped (DB-gated), 0 fail. Labs: purchases 37 controls and 3 journeys; admin 10 checks;
enterprise 25/25 journeys and 19 controls; env-transition invariants; matrix regenerated and current; ESLint clean on touched files.
