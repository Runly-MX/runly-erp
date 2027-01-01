# POS invoicing (CFDI 4.0)

Status: Draft, 2027-01-01. Planning only: nothing is built and nothing here is approved for implementation.

## Context and problem

Runly POS issues receipts that state they are not a CFDI. A grocery-type store needs two things on top of them: an invoice for the
customer who asks for one, and the global invoice ("factura global") for every sale nobody invoiced. Today both are made outside Runly.

## Goals

1. Issue a CFDI 4.0 for a paid sale, from the ERP or by the customer from the receipt's QR.
2. Issue the global invoice of a period with the sales that were not invoiced individually, each sale once.
3. Cancel, and issue the credit note of a refund.
4. Keep selling without internet: stamping never blocks or delays a sale.

## Non-goals (first version)

Payroll, carta porte, foreign trade, payment complements (needed once credit sales are invoiced), invoices outside the POS, and building
our own PAC. Runly does not give tax advice.

## What exists and what is missing

| Piece | Today | Missing |
|---|---|---|
| Company | `rfc`, `legalName`, `postalCode` | Tax regime, signing certificate (CSD), series |
| Customer | `Contact`: `taxId`, `legalName`, `taxRegime`, `fiscalPostalCode`, `cfdiUse`, validated against SAT catalogs | Nothing |
| Product | One `commercialTaxRate`, `quantityUnit` | SAT product key, SAT unit key, tax object, IVA 0 % told apart from exempt, IEPS |
| Sale line | One tax rate and amount, frozen at the sale | More than one tax per line |
| Payment | `PosPaymentMethod.kind` | SAT payment form; credit and debit cards are different forms |
| Reading CFDI XML | `doc-intelligence/cfdi.js` | Issuing |

**The tax model is the real work.** A grocery catalogue mixes IVA 16 %, IVA 0 % and IEPS (a rate on high-calorie food, an amount per litre
on flavoured drinks). One rate per product cannot express it, and sales already made without the breakdown cannot be rebuilt reliably.
Whether the store must itemise IEPS is a question for its accountant.

## Decisions proposed

- **PAC through an API with several issuers.** One adapter with one provider. Facturama is the only one whose published prices were
  found (API module 1,650 MXN a year, stamps from 0.50 MXN, multi-issuer); Facturapi and SW Sapien need a quote. Not chosen yet.
- **Certificate.** The CSD goes to the provider over the API and Runly keeps no copy. The e.firma is never requested.
- **Stamping runs on the instance, never on the register.** The register only prints the QR; a sale made offline can be invoiced after
  it syncs.
- **Self-invoicing** at `/app/p/factura/<token>`: an unguessable token per sale, a deadline set by the company, rate limited.
- **Unknown outcome is not retried blindly.** A timeout leaves the document `UNKNOWN` until the provider is asked by our own reference,
  the same rule card charges follow.

## Data model (new tables; existing purchase tables untouched)

- `fiscal_profile`: company, regime, series, provider, provider issuer id, environment (test or live).
- `fiscal_product_profile`: company, product, SAT product key, SAT unit key, tax object, taxes (JSON list: tax, factor, rate or amount).
- `fiscal_document`: company, type (individual, global, credit note), status (`PENDING`, `STAMPED`, `UNKNOWN`, `FAILED`, `CANCEL_PENDING`,
  `CANCELLED`), UUID, series and folio, totals, receiver snapshot, period, XML and PDF file ids, related document.
- `fiscal_document_sale`: document, sale. A partial unique index lets a sale belong to one live document only; this is what prevents a
  sale being both invoiced and in the global invoice.

UUID v7 ids, company scoped. New permissions: read, issue, cancel, settings.

## Edge cases

1. A customer invoices a sale already in a stamped global invoice: needs the procedure the accountant confirms; blocked in phase 1.
2. A refund before the global invoice reduces it; after it, a credit note.
3. Offline sales that arrive after their period was closed.
4. Rounding: per-line taxes must add up to what the customer paid.
5. Sales by weight: quantity with three decimals and the kilogram unit key.
6. Mixed payments, and a sale paid by card without knowing whether it was credit or debit.
7. The receiver's name, postal code or regime does not match the SAT: show the reason in plain words and keep the sale open.

## Phases

| Phase | Result |
|---|---|
| 0 | Accountant answers and provider chosen |
| 1 | Product taxes and SAT keys, several taxes per line on web, register and offline import |
| 2 | Individual invoice from the ERP in the provider's test environment, then cancellation |
| 3 | Global invoice |
| 4 | Self-invoicing from the receipt QR, and credit notes |

Phase 1 touches money on every surface (web, Windows, Android, Edge). Existing registers must keep selling with the single rate.

## To confirm in phase 0

With the store's accountant:
1. Regime, and whether it already issues the global invoice, how often and by when. Secondary sources cite the global invoice rule (chapter 2.7.1) of the 2026 RMF
   and disagree on the deadline (24 or 72 hours); the official text was not checked, nor the 2027 RMF.
2. Whether IEPS must be itemised and on which products.
3. How to invoice a sale that is already in a global invoice.

With the provider: price per issuer, test environment, certificate custody, idempotency or search by our reference, global invoice and
cancellation support.

## Acceptance criteria

1. Given a paid sale and valid receiver data, when it is invoiced twice at once, then exactly one CFDI is stamped.
2. Given a period, when its global invoice is issued, then it holds every uninvoiced sale once and its total equals those sales minus refunds.
3. Given the provider times out after stamping, when the document is reconciled, then the existing UUID is recovered and none is added.
4. Given the instance is offline or the provider is down, when the register charges, then the sale completes as today.
5. Given company A, when it asks for company B's document, then it gets the same answer as for one that does not exist.

Verification: tax vectors shared by JS and Rust, a PostgreSQL race test, a provider simulator, then the provider's own test environment.
Rollback: a per-company switch; stamped documents are kept and never deleted.
