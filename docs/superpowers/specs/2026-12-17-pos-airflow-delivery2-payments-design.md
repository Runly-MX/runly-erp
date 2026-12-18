# Runly POS AirFlow, Delivery 2: payments, photos and customers

Status: approved scope (owner brief 2026-12-17 and owner payment decisions recorded in `design/pos-airflow/INTEGRACION.md`).
Parent spec: `2026-12-17-pos-airflow-production-design.md`. Local commits only; no migration on a real database.

## 1. Current contract (what must not break)

- `charge_confirm` (`apps/local-runtime/src-tauri/src/store/sale.rs`) accepts exactly one `CASH` payment; `SPLIT_NOT_ENABLED`,
  `PAYMENT_METHOD_UNAVAILABLE_OFFLINE` otherwise. The sale envelope (`commerce.sale.commit`, contractVersion 2) carries
  `payments: [{ method, applied, tendered, change, processedBy }]`.
- Central import (`apps/api/src/routes/pos/pos-commerce-import-service.js`) rejects any non-cash payment (`PAYMENT_INVALID`)
  and maps every payment to the company's first enabled `CASH` method. `PosPayment` already allows several payments per
  order with `reference`, so no Prisma migration is needed.
- The drawer (`till.rs` summary) counts every sale amount as cash; refunds come out of the drawer only.

## 2. Invariants (tests first, before the contract changes)

| # | Invariant |
|---|---|
| I1 | The applied amounts of a sale add up exactly to its total (minor units). |
| I2 | Only cash produces change: at most one cash entry, `change = tendered - cashApplied >= 0`; non-cash never exceeds what is due. |
| I3 | The drawer gains only the cash applied; card amounts never enter the expected cash, the count or a cash refund limit. |
| I4 | A repeated confirm with the same request (attempt, tenders, cash) returns the same sale; a different request is `ATTEMPT_CONFLICT`. |
| I5 | No card data beyond an approval code (4-12 `[A-Z0-9]`) and optional last four digits: any run of 12+ digits in a payment is refused (`CARD_DATA_FORBIDDEN`). No PAN, expiry, CVV or track. |
| I6 | A card approval recorded on an attempt survives a crash; abandoning that attempt needs a supervisor and leaves an incident (the external terminal must reverse it). |
| I7 | A refund per method never exceeds what that method paid minus what was already refunded to it; cash refunds also stay within the drawer. |
| I8 | A device offers card only when its signed grant says so (`posPolicy.payments.card`), which the instance emits only when the company has an enabled card method and the importer accepts card sales. Otherwise `PAYMENT_METHOD_NOT_ENABLED`. |
| I9 | Transfers, store credit and points are not collected offline: no verification channel exists. They stay visible as "No disponible" with the reason. |

## 3. Design

**Card = externally approved card, registered.** The cashier charges on the bank's own terminal; Runly records the approval
(code, optional last four, amount). Runly never talks to a bank (a gateway needs its own spec and authorization).

**Persistent tenders.** New local table `charge_tender(attempt_id, tender_id, company_id, method, body sealed, state)`.
`pos_till chargeTender {attemptId, tenderId, method:'CARD', amount, authCode, last4?}` records a card approval at once;
`chargeTenderVoid` (supervisor) voids one before confirmation. `charge` takes the cash tendered and confirms with the
recorded tenders; the request hash covers the tender ids. Recovery (`attempts`) returns the tenders of interrupted attempts.

**Envelope.** contractVersion stays 2: the grant flag (I8) is the compatibility gate, since an instance that does not emit it never
receives a card sale. Card payments are `{ method:'CARD', applied, reference:{ authCode, last4 }, processedBy:'EXTERNAL_TERMINAL' }`. Edge-hosted registers get no card flag until the Edge importer supports it.

**Instance.** The grant gains `posPolicy.payments = { card: true }` under the rule of I8. The importer accepts card payments,
validates I1/I2/I5 again, maps CARD to the company's enabled card method (`RECONCILE NO_CARD_METHOD` if it vanished), stores
`reference`. The Edge importer is a later step; until then the Edge never grants card.

**Reconciliation.** Imported card payments are "por conciliar" until someone matches them with the bank settlement in
the ERP. That list needs a new central table (forward migration, applied only to disposable lab databases until the owner
authorizes it), so it is the last step of this delivery; until then card sales import as `CAPTURED` with their reference.

**Transfers.** `INTEGRACION.md` describes a transfer held as pending until someone verifies it, with the sale not closed
before that. That needs the verification step on the instance and an online path, so in this delivery transfers stay
blocked (I9). This is not a lost function: they were never available in the native POS.

**Refunds.** The refund quote lists what each method paid and what is left; the supervisor picks the method per refund.
Card refunds are registered external reversals with their own approval code; cash ones keep the drawer rule.

**Documents.** Receipt, close document, templates and analytics list every payment by method; the close shows card totals
apart from counted cash.

**UI.** The charge sheet enables Tarjeta and Mixto only under I8: card asks for amount (default: what is due) and approval
code; mixed shows the paid ledger with each tender and the remaining due, then cash.

## 4. Photos and customers (after payments)

- Photos: the catalog projection carries image references; the device downloads them into a bounded cache (size cap, LRU,
  SHA-256 verified) and shows them through the existing `img-src 'self' data:` policy; no photo means the monogram.
- Customers: minimal authorized local data (id, display name, price group) synced with the catalog; selection on the cart
  and on the receipt. Store credit and points remain online-only (I9) until a central authority path is specified.

Implemented (2026-12-17):

- Photos: rows carry `imageRef` = `<assetId>.<contentRevision>` only where the instance has storage (an Edge keeps
  monograms). `GET /offline-devices/sync/catalog-image?ref=` (device proof) returns a 320 px WebP of a cover of the
  device's own company with `x-runly-sha256`; stale revisions (409) and foreign assets (404) are refused. The register
  keeps at most 48 MiB (256 KiB per photo, WebP only, SHA-256 checked on store and on every read; a damaged entry is
  dropped and fetched again), evicts least recently shown first, forgets refs the catalog no longer names, and waits a
  day before retrying a refused photo. A cover replaced in place reaches the register with the next product change.
- Customers: `GET /offline-devices/sync/customers` lists enabled `pos_customer_profile` rows as `{ id, name, priceGroup }`
  (no phone, email, address, credit or points; capped at 5000). The grant carries `posPolicy.customers` only when the
  company has customer profiles, so older instances and Edges never receive customer sales. A cart may name a customer;
  its price group enters the offline rule evaluation; the sale envelope carries `customer: { id, priceGroup }` and the
  receipt the name. The import accepts only those two keys (`CUSTOMER_INVALID` otherwise), verifies rule discounts with
  the group, links the order, and sends to review (`CUSTOMER_UNKNOWN`, `CUSTOMER_GROUP_CHANGED`) a customer that is no
  longer enabled or whose group changed since the register synced.

## 5. Verification

Rust store tests for I1-I7 before and after; API import tests for I1, I2, I5 and I8; `till-lab`/`pos-lab`/
`receipt-lab`/`refund-lab` stay green; a new lab step charges a mixed card+cash sale, restarts mid-charge, confirms once,
syncs it to a disposable instance and refunds the card portion.
