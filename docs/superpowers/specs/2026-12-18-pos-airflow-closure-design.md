# Runly POS AirFlow: implementation closure (blocks C and D)

Status: approved by the owner brief "Cierre efectivo de implementación" (2026-12-18). Continuity: `docs/RUNLY_POS_AIRFLOW_CLOSURE_LOG.md`.
Builds on `2026-12-17-pos-airflow-production-design.md` (Deliveries 3 and 4) and `2026-12-17-pos-airflow-delivery2-payments-design.md`
(invariants I1-I9). This spec replaces I9 ("transfers, credit and points never on the native register") with the online paths below.

## Owner decisions this spec relies on

1. Credit and points on the native register when it is online, the operator is authorized and the central has authority.
2. Transfers: registration, manual verification by an authorized person, reconciliation. No bank confirmation is invented.
3. Card reconciliation list. One forward migration, applied only to disposable lab databases.
4. Quotes and layaways from the native register through the existing central engines. Restaurant in AirFlow.
5. No bank gateway. No new offline authority. B3-19 stays a certification blocker. Provisional logo.

## D. Commercial paths

### Shared rule

The native register never decides a credit, points or transfer payment by itself. Each needs a signed online call to the
central (`signed_post`, the same device proof as commerce sync). An Edge-linked register (permanent or hybrid) gets
these methods disabled with "Disponible solo con conexión a la instancia central", because the Edge holds no customer
book (no new offline authority). Offline, every one of the three is shown disabled with the reason.

### D1. Credit and points authorization

- `POST /offline-devices/sync/tender-authorize` `{ attemptId, method: CREDIT|POINTS, contactId, amount, operatorId }`.
  The central checks the device grant, the operator permission (`pos.payments.create`, as the ERP charge), the
  customer profile (enabled, not locked, limit and overdue for credit; loyalty enabled and balance for points), under the
  existing customer advisory lock. It writes one append-only entry, kind `AUTH_HOLD` (credit, positive amount) or
  `AUTH_REDEEM` (points, negative), idempotency key `regauth:<deviceId>:<attemptId>`. A repeat returns the same entry.
- The register stores the authorization as a tender of the attempt (as card tenders today), so the local commit stays atomic.
- Import: a `CREDIT`/`POINTS` payment must name an authorization of the same device, contact and amount that is neither
  consumed nor released. The import writes the real `CHARGE`/`REDEEM` with the order id and a matching negative
  `AUTH_CONSUME` in the same transaction: the balance does not move twice and refunds find the charge by order as today.
- Release: `POST /offline-devices/sync/tender-release` writes `AUTH_RELEASE` for an authorization that no sale consumed
  (cart voided, attempt abandoned). Releasing needs the connection: offline, the register refuses to drop the tender and
  says why (no queued money operation). Authorizations older than 24 h and never consumed appear in the ERP list "Autorizaciones sin venta" for a person to
  release. Nothing is released or charged automatically.

### D2. Transfers

- `POST /offline-devices/sync/transfer-request` `{ attemptId, amount, reference, bank?, operatorId }` creates a
  verification request (`pos_payment_review`, kind `TRANSFER`, state `PENDING`). The cart is held on the register as
  "Esperando transferencia". Entering a reference never closes the sale.
- In the ERP, a person with `pos.payments.verify` (new permission, also used for card reconciliation) confirms (with the bank movement reference) or rejects (with a reason).
  The person who requested it cannot confirm it. Every decision is audited.
- The register checks the request (`transfer-status`). Only `CONFIRMED` lets it charge with a `TRANSFER` tender carrying
  the request id; the import accepts a transfer payment only for a confirmed request of the same device and amount, and
  marks the request consumed. `REJECTED` returns the cart to the charge screen with the reason.

### D3. Card reconciliation

- The same table holds kind `CARD` rows, created when a card payment is imported (native register) or captured (ERP POS).
  State `PENDING` ("Por conciliar") or `RECONCILED` (batch or settlement reference, person, date).
- ERP screen "Conciliación" (POS > Caja) lists card payments and transfer requests with filters and export to CSV.
- A card refund is shown as "Reversa registrada en Runly; la devolución bancaria se hace en la terminal" and never as an
  executed bank refund.

### D4. Other commercial functions on the register

Quotes and layaways reuse `pos-quote-service.js` and `pos-layaway-hold.js` through signed device routes, online only.
Restaurant tables, the waiter's pad and the kitchen screen move to AirFlow (block C) on the existing restaurant engine.

## C. AirFlow on every surface

- `@runly/pos-ui` gains React bindings (thin components over the same CSS classes) and a scoped root (`.af-root`) so the
  tokens never leak into the rest of the ERP.
- In AirFlow: the web POS shell, the operating screens inside the ERP (caja, restaurant, comandero, cocina, device
  screen), the customer display, the Edge admin center and the Ticket Designer.
- ERP administration tabs of POS (settings, modifiers, floor planner) keep the Runly shell and gain AirFlow tokens for
  the POS color only (redesign scope rule).
- Every state is kept: light/dark, visual/counter, three densities, keyboard and screen reader, phone/tablet/desktop,
  loading, error, recovery, permission and offline.

## Data

One forward migration `pos_payment_review` (id uuidv7, company, kind CARD|TRANSFER, state PENDING|CONFIRMED|REJECTED|RECONCILED|CONSUMED,
payment id nullable, device id, attempt id, amount, reference, bank reference, requested by, decided by, decided at, note,
unique (company, device, attempt, kind)). Credit and points use new entry kinds in the existing append-only books.

## Not in scope

Bank gateways, automatic bank matching, offline credit/points/transfers, Edge customer books, B3-19 firewall change, the final logo.

## Verification

Node tests for each new service rule; real-backend labs (`docker`, disposable database) for the register paths:
authorize, consume, release, refuse over the limit, transfer pending/confirmed/rejected, card reconciliation, Edge and
offline disabled with reason; the existing batch must stay green.
