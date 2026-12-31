# Runly POS: charging on card terminals

## 1. Feature title
Integrated card terminals for Runly POS (Mercado Pago Point first, Clip second).

## 2. Status
In progress (2026-12-30). Mercado Pago Point is built and verified with a simulated provider; no real account or terminal has been used.
Clip was built the same day (`apps/api/src/services/clip-pinpad.js`), tried only with a simulator. Plan: `docs/superpowers/plans/2026-12-30-pos-card-terminals.md`.

### As built (replaces what the sections below say where they differ)
- **No notices.** The screen that waits asks every 2.5 s and the server reads the provider, so there is no public route, no webhook
  secret and nothing for the owner to configure. Old open charges are asked again when Conciliación opens.
- **Credentials** use the encryption the instance already has for SMTP (key derived from `JWT_SECRET`), not a new key. If that secret
  changes, the account has to be connected again.
- **States:** `PENDING` (no answer yet), `WAITING`, `APPROVED`, `DECLINED`, `CANCELLED`, `EXPIRED`, `REVIEW` (a person decides: another
  amount, or no answer for 23 h). A request without an answer is repeated with the same idempotency key, which is the charge id.
- **Routes:** `/pos/card-terminals*` (`pos.settings.manage`), `/pos/card-charges*` and `/pos/payments/:id/card-refund` for the web;
  `/offline-devices/sync/card-*`, signed, for the installed register. SDK domain: `posCards`.
- **Installed register:** its sale format did not change. The charge is recorded as a card whose approval is the last ten characters of
  the provider's order; the import matches device, code and amount. A refund is checked locally before any money goes back.
- **Not built:** card brand in the sales export.

## 3. Context
Runly POS sells on the web and on the installed register (Windows, Android). A card is charged today on the bank's own terminal and
the cashier types the approval code: `charge_tender` in `apps/local-runtime/src-tauri/src/store/tender.rs` on the register,
`PosPayment.reference` on the web, and a `PosPaymentReview` of kind CARD that a person reconciles later.

## 4. Problem
The amount is typed twice, nothing proves that the charge exists, and every card has to be reconciled by hand.

## 5. Goals
1. Cobrar > Tarjeta sends the exact amount to the chosen terminal and closes the sale by itself when the provider confirms it.
2. No double charge and no lost charge after a timeout, a closed window or a lost connection.
3. Several providers behind one interface; adding one does not touch the register or the web charge screen.
4. A card confirmed by the provider needs no manual reconciliation.
5. Card refunds go through the same provider.

## 6. Non-goals
1. Card numbers in Runly: never received, stored or shown beyond the last four digits.
2. Charging a card without internet.
3. Terminals over cable or bank SDK (Getnet, BBVA, Banorte): no public API was found; each needs its own agreement.
4. Stripe Terminal, which is a public preview in Mexico.
5. Surcharges, tips on the terminal and instalments, in this version.

## 7. User stories
- As a cashier, I want the amount to appear on the terminal so that I do not type it again.
- As a cashier, I want to know whether the card went through when the connection fails so that I do not charge twice.
- As an administrator, I want to connect my account and give each register its terminal so that each one charges on its own.
- As an owner, I want card sales already matched with the provider so that the day closes without checking one by one.

## 8. UX requirements
- Charge screen: "Tarjeta" shows the terminal name and "Cobrar en la terminal". While waiting: "Pide al cliente que acerque o inserte
  su tarjeta", the amount, and "Cancelar cobro". Result: approved, declined with a reason in plain words, cancelled or expired.
- Unknown result: "Estamos confirmando este cobro. No vuelvas a cobrar." with "Consultar de nuevo". Never an automatic second charge.
- Without internet or without an assigned terminal, today's "Registrar cobro de otra terminal" stays as the alternative.
- Administración > Cobros con tarjeta: account status, terminals found, register assigned to each, "Probar conexión". Rounded animated
  tabs, `@runly/ui` components, blue and turquoise only.

## 9. Routes/screens
`/app/m/runly.pos` administration, new section "Cobros con tarjeta"; the existing web charge dialog and the register's charge panel.
Owner module: `runly.pos`.

## 10. Data model
- `PosCardAccount`: companyId, provider (`MERCADO_PAGO` | `CLIP`), label, encryptedCredentials, encryptedWebhookSecret, mode
  (`TEST` | `LIVE`), enabled, lastCheckAt, lastError.
- `PosCardReader`: companyId, accountId, externalId, name, terminalId (register; one enabled reader per register), enabled.
- `PosCardCharge`: companyId, readerId, terminalId, orderId or (deviceId, attemptId), kind (`CHARGE` | `REFUND`), parentId, amount,
  currency, state, externalId, idempotencyKey, last4, brand, failureCode, requestedById, approvedAt, paymentId.
- States: `CREATED` -> `SENT` -> `APPROVED` | `DECLINED` | `CANCELLED` | `EXPIRED`; `UNKNOWN` while the provider has not answered.
  Final states never change, except that `EXPIRED` or `CANCELLED` becomes `APPROVED` if the provider says the money was taken.

## 11. Prisma impact
Three new models and one forward migration with new tables only. IDs are UUID v7 from the database. Unique: (companyId, idempotencyKey),
(accountId, externalId).

## 12. API contract
| Method and path | Auth | Purpose |
|---|---|---|
| `GET/POST/PATCH /pos/card-accounts`, `POST /pos/card-accounts/:id/check` | `pos.admin.update` | Connect and check an account; the token is write-only |
| `GET /pos/card-readers`, `PATCH /pos/card-readers/:id` | `pos.admin.update` | List the provider's terminals and assign a register |
| `POST /pos/card-charges` | cashier session | `{ orderId, amount, idempotencyKey }` |
| `GET /pos/card-charges/:id`, `POST /pos/card-charges/:id/cancel` | cashier session | Status and cancellation |
| `POST/GET /offline/devices/card-charges...` | registered device | Same operations for the installed register, next to today's transfer request in `offline-devices.js` |
| `POST /public/pos/card-webhooks/:accountId` | provider signature | Only triggers a status read; its body is never trusted as the result |

Errors: `CARD_READER_NOT_ASSIGNED`, `CARD_READER_BUSY`, `CARD_READER_OFFLINE`, `CARD_ACCOUNT_REJECTED`, `CARD_CHARGE_UNKNOWN`,
`CARD_AMOUNT_MISMATCH`, `CARD_CHARGE_NOT_CANCELLABLE`.

Provider interface: `listReaders`, `charge`, `status`, `cancel`, `refund`, `verifyWebhook`.

| | Mercado Pago Point | Clip PinPad |
|---|---|---|
| Base | `https://api.mercadopago.com` | `https://api.payclip.io` |
| Terminals | `GET /terminals/v1/list`, `PATCH /terminals/v1/setup` (PDV mode) | serial number; `GET /f2f/pinpad/v1/devices/status` |
| Charge | `POST /v1/orders`, type `point`, `X-Idempotency-Key` | `POST /f2f/pinpad/v1/payment` |
| Status | `GET /v1/orders/{id}` | `GET /f2f/pinpad/v1/payment?pinpadRequestId=` |
| Cancel | `POST /v1/orders/{id}/cancel` | `DELETE /f2f/pinpad/v1/payment/{id}` |
| Refund | `POST /v1/orders/{id}/refund` (90 days) | not offered for PinPad charges: from the Clip account |
| Notice | `x-signature`, HMAC-SHA256 | `PINPAD_INTENT_STATUS_CHANGED`; not signed; Runly polls instead |
| Test without hardware | virtual terminal and simulated events | not found; a terminal enabled by Clip is needed |

Sources: Mercado Pago developers, `docs/mp-point` (payment-processing, status-order-transaction, notifications, integration-test);
Clip developers, `reference?page=cp-pdv-i`. Read on 2026-12-30; read them again when implementing.

## 13. SDK contract
`pos.cardAccounts`, `pos.cardReaders` and `pos.cardCharges` (`create`, `get`, `cancel`) in `packages/sdk`.

## 14. Validator contract
Zod schemas next to the POS contracts (`pos-contracts.js`), where the module keeps them today.

## 15. Module manifest impact
`runly.pos` minor version. No new dependency between modules.

## 16. Navigation impact
None in the main navigation; one section inside Administración.

## 17. Blueprint impact
N/A.

## 18. RBAC/permissions
Reuses `pos.admin.update` for accounts and terminals. Charging needs what taking a payment needs today. Refunds keep today's
authorization.

## 19. Multi-company behavior
Every row and query is scoped by company. An account belongs to one company. The webhook resolves the company from the account in its
path after the signature is valid.

## 20. Files/storage impact
None.

## 21. Export/import requirements
None new; card brand and last four digits are added to the existing sales export.

## 22. Audit log requirements
`pos.card-account.create|update|disable`, `pos.card-reader.assign`, `pos.card-charge.approve|cancel`, `pos.card-refund.create`. Never the
credentials.

## 23. Edge cases
1. The request to the provider times out: state `UNKNOWN`; read by idempotency key or external reference before anything else.
2. The customer pays just when the cashier cancels: the provider wins, the sale is paid.
3. The register closes while waiting: on reopening, the attempt shows the charge and its state.
4. Approved but the sale cannot close (cart changed, till closed): the money is kept as a charge without a sale, visible in
   Conciliación with "Reembolsar".
5. Repeated or out-of-order notices converge, because each one only triggers a read.
6. Approved amount or currency differs: `CARD_AMOUNT_MISMATCH`, never closes the sale.
7. Mixed payment: each card is its own charge; the pending balance limits the amount.
8. The provider gives no authorization code: the tender keeps the provider reference; `authCode` stays mandatory only for manual cards.
9. Two registers ask for the same terminal: the second one receives `CARD_READER_BUSY`.

## 24. Risks
1. Double charge. One idempotency key per attempt, stored before the request; no automatic retry of a charge.
2. Leaked credentials. AES-256-GCM as in `google-token-crypto.js` with a key of its own, write-only fields, nothing in logs or in the
   register.
3. Provider changes. Contract tests with recorded responses and "Probar conexión".
4. A forged notice. Signature check, and the result always comes from the provider's API.
5. Clip needs approval of the serial number and identity. Start that request early.

## 25. Acceptance criteria
1. Given an assigned terminal, when a $116.00 sale is charged, then the terminal shows 116.00 and the sale closes only after approval.
2. Given a lost answer, when the cashier asks again, then there is one charge at the provider and one payment in Runly.
3. Given a declined card, when it is reported, then the sale stays open and another method can be used.
4. Given a forged notice, when it arrives, then nothing changes and it is answered with 401.
5. Given an approved charge, when Conciliación opens, then it already appears as reconciled by the provider.
6. Given no internet, when "Tarjeta" is chosen, then only the manual record is offered.
7. Given another company, when it asks for a charge that is not its own, then it receives 404.
8. No table, log, response or register file contains the credentials or a full card number.

## 26. Verification plan
Unit tests of the state machine, signature and money; provider contract tests with recorded responses; a register lab with a simulated
provider covering the edge cases above; a run against Mercado Pago's virtual terminal with the owner's test credentials; one real charge
and refund of a small amount on the physical terminal, done by the owner.

## 27. Rollback plan
Disable the account: the charge screen returns to the manual record. The migration only adds tables, so no reverse migration is needed.

## 28. Future enhancements
Clip, other banks by agreement, account connection by OAuth, terminal tips, instalments, provider payout reports.
