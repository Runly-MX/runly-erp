# Purchases Intelligence: final validation

Base commit: 90e2e6ee2 (local). Status: release NOT performed (see "Real-model certification").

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
