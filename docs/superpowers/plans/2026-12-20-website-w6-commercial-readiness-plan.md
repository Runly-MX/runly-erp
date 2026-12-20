# Website W6 plan

Spec: `docs/superpowers/specs/2026-12-20-website-w6-commercial-readiness-design.md`. Each block is verified and committed before the next.

1. **Consolidation.** Re-run Atlas 0.14.0 suite and the interchange `text` contract; fix the skipped Hub motion integration (validator root lock format); decide 0.13.0 (skip: 0.14.0 supersedes it, pins jump 0.11.1 → 0.14.0).
2. **Data.** One forward migration (spec 7.1), Prisma models, permission keys (`website.orders.refund`, `website.commerce.manage`).
3. **Quote and stock.** `website-commerce-quote.js` (catalog price, inherited variants, price rules, coupon, shipping, per-line issues); reservation and release on the shared stock engine.
4. **Checkout and payments.** Idempotent checkout, Stripe boundary, webhook, `settle`, sweep in the worker, refunds, cancellation.
5. **Customer portal APIs.** Server cart and merge, orders detail/timeline, addresses, favorites, requests with messages, bookings.
6. **Admin APIs and ERP screens.** Orders (state, fulfillment, tracking, refund, cancel, timeline), requests inbox, coupons, shipping, commerce settings.
7. **Services and bookings on the site.** Site-scoped proxy to the bookings portal service.
8. **SEO.** Server metadata and 404 for product/article routes; sitemap.
9. **Blocks.** Composable cart, checkout, receipt, portal, favorite, services and booking picker blocks on Atlas 0.14.0; candidate catalogs.
10. **Lifecycle trigger.** Measurement, cause, forward fix.
11. **Acceptance.** PostgreSQL suites, Aurum lab (admin, buyer, support), Chromium and WebKit at three widths, Stripe simulator.
12. **Closing.** Consolidated W1-W6 review, publication order, verdicts, inventory and cleanup.
