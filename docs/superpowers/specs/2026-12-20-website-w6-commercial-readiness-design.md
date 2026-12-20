# Website W6: commercial readiness and e-commerce

## 1. Feature title

Website as the public commercial channel of Runly: customer portal, cart and checkout, independent payment confirmation, shared stock, store administration, site-scoped services and bookings, purchase support, dynamic SEO, and the closing of the W1-W6 roadmap.

## 2. Status

Approved by the owner's W6 brief (2026-12-20, "trabaja de forma autónoma"). Local only: no push, no npm publication, no deployment, no real charges.

## 3. Context (audit, 2026-12-20)

Already working and reused, not rebuilt:

| Area | Existing piece | State |
| --- | --- | --- |
| Customer identity | External Identity realm `runly.website` (`accounts-routes.js`, `external-identity/*`): register, verify email, login, logout, forgot/reset password, profile, password change, close account, private files, admin list/disable/delete/revoke | Complete; portal UI covers login/register/reset/profile only |
| Orders | `website_order` / `website_order_line`, `website-orders-service.js`: order recorded before Stripe, server-side prices (variant `price_inherited` respected), paid only after Stripe confirms with the site key, contact link | Partial: no webhook, no stock, no idempotency, Stripe promotion codes make the recorded total differ from the charge, no fulfillment, no refunds |
| Cart | `storeCart.js` (localStorage), `CartPageBlock` (cart + thanks modes) | Partial: browser only; thanks page clears the cart even for an old receipt or no session |
| Stock | `catalog-commerce-stock.js`: per-outlet balances, item locks, idempotent movements by `operationKey`, terminal quotas and layaways, aggregate projection triggers | Complete; Website does not use it |
| Promotions | `catalog-price-rules.js` + `@runly/local-identity` `priceCart` (shared with the POS engine) | Complete; Website does not use it |
| Forms | `storefront-capture-service.js` (Turnstile, idempotency, rate limits), `website-form-scope-service.js` | Complete |
| Bookings | `bookings-portal-service.js`: page, services, availability, idempotent create, manage token, cancel, reschedule, policies (approval or confirmed) | Complete; public routes accept only ERP origins, so a customer site cannot call them |
| SEO | `website-seo-head.js`, `website-ssr.js`, release SSR | Page-level only; product and article templates read `?p=` / `?a=` on the client |
| Ticketing | `runly.ticketing` is event ticketing (box office, check-in), not a help desk; Runly has no support-ticket module | Not applicable to purchase support |

## 4. Problem

The six risks named by earlier audits, plus missing customer and merchant operations:

1. Inherited variant prices (fixed at checkout; must stay fixed in every new pricing path).
2. Insufficient stock and concurrent purchases: nothing reserves stock; two buyers and the register can sell the last piece.
3. Discount drift: Stripe applies promotion codes the order never records.
4. Confirmation depends on the browser returning to the thanks page.
5. Repeated attempts create duplicate orders and Stripe sessions.
6. The thanks page empties the cart before confirming, and visiting an old receipt empties the current cart.

Missing: persistent cart and recovery after login, coupons, shipping and pickup, addresses, favorites, order detail and tracking, return/cancel/support requests, refunds, fulfillment, site-scoped services and bookings, product/article SEO from the server, and the platform cost of the company lifecycle trigger (about 110 ms per written row in the W5 lab).

## 5. Goals

1. One server-side **quote** used by the cart, the checkout and the admin: catalog price (variant inherits when flagged), shared price rules, one coupon, shipping method, totals. The client sends only ids, quantities, coupon code, shipping choice and the prices it showed; a changed price or missing stock is reported per line and blocks payment until the buyer accepts the new quote.
2. **Checkout** is idempotent per attempt key: a repeated request returns the same order and payment session. Stock is reserved inside the same transaction through the shared stock engine, from the site's stock outlet; insufficient stock fails before any payment session exists.
3. The charge equals the recorded total: line amounts and the discount are sent explicitly; Stripe promotion codes are off. A paid amount that differs from the order total marks the order for review instead of paid.
4. **Payment confirmation is independent of the browser**: an authenticated per-site Stripe webhook, a reconciliation sweep in the worker, the thanks page and the admin all call one idempotent `settle`. Duplicate and out-of-order events converge to the same state (paid never regresses; a late payment after expiry re-reserves or goes to review).
5. Expired, failed and cancelled payments release the reservation exactly once; refunds (total or partial) go through Stripe with an idempotency key and optionally restock.
6. Customer portal APIs: orders (list, detail, timeline, tracking), addresses, favorites, return/cancel/support requests with messages, server cart, bookings. Every query is scoped by site realm and account; another customer's ids answer 404.
7. Store administration in the ERP: orders with payment and fulfillment state, timeline, shipping and tracking, cancel, refund, requests inbox, coupons, shipping methods, stock outlet and webhook settings, with permissions and audit.
8. Services and bookings on the site: the site lists the booking pages it publishes; public site-scoped routes proxy the existing bookings portal service (services, availability, create, manage), so a site never reaches another company's pages and private calendars stay private. Request vs confirmed comes from the page policy and is shown as such.
9. Purchase support and return requests are Website customer requests linked to the order and contact (no help-desk module exists); contact/newsletter keep the capture service.
10. Dynamic SEO: the server renders title, description, canonical, social tags, image, JSON-LD and essential text for product and article routes; unknown or withdrawn records answer 404; sitemap lists published products and articles; private records never reach SSR or shared caches.
11. Atlas customization: commerce pieces are composable blocks (cart lines, summary, coupon, shipping, checkout action, receipt, portal sections, favorite toggle, services collection and booking picker) whose functional contracts survive any layout change.
12. Measure the lifecycle trigger, prove the cause and remove the cost without weakening its guarantees.

## 6. Non-goals

1. Real charges, live keys, or any provider other than Stripe (the provider boundary stays one module so another can be added later).
2. Taxes beyond what the catalog commercial tax fields already state; carrier integrations (tracking is manual: carrier and number).
3. A help-desk product, loyalty, gift cards, subscriptions, multi-currency carts.
4. Rebuilding Bookings, Catalog, stock, identity or forms.
5. New Atlas core capabilities unless a block cannot be built on 0.14.0.

## 7. Design

### 7.1 Data (Website-owned, one forward migration)

- `website_site`: `stock_outlet_id` (null = unallocated balance), `reservation_minutes` (default 30, 30-1440), `stripe_webhook_secret` (encrypted), `commerce_settings` JSON (pickup enabled, booking page ids, support enabled).
- `website_order`: `idempotency_key` (unique per site), `payment_status` (`pending|paid|failed|expired|cancelled|review|refunded|partially_refunded`) kept in `status` for compatibility, `fulfillment_status` (`unfulfilled|preparing|ready_for_pickup|shipped|delivered|picked_up|cancelled`), `discount_amount`, `shipping_amount`, `coupon_code`, `shipping_method` JSON, `shipping_address` JSON, `billing_address` JSON, `customer_phone`, `tracking` JSON, `refunded_amount`, `reservation_state` (`none|held|released|consumed`), `reserved_until`, `stripe_payment_intent_id`, `price_rule_version`, `access_token_hash` (guest receipt lookup).
- `website_order_line`: `discount_amount`, `line_total`, `track_stock`.
- `website_order_event`: timeline (kind, actor, data) for every state change.
- `website_payment_event`: provider event id unique per site, type, processed result (idempotent webhook).
- `website_cart`: site, account or guest token hash, lines JSON, coupon, updated.
- `website_customer_address`, `website_favorite`, `website_customer_request` (+ `website_customer_request_message`).
- `website_coupon` (code per site, percent or amount, minimum subtotal, usage limit, used count, validity, active) and `website_coupon_redemption` (order, unique per order).
- `website_shipping_method` (name, kind `delivery|pickup`, price, free-over, outlet for pickup, active, position).

### 7.2 Stock

Reservation = a stock exit through the shared `move()` (`sourceType 'WEBSITE_ORDER'`, `operationKey website:<orderId>:<lineId>`) under the item locks, from the site's outlet. It respects terminal quotas and layaways (they live in `committedQuota`). Payment consumes it (no further movement). Expiry, failure, cancellation or refund-with-restock writes the reversal (`WEBSITE_RELEASE`, `reversalOfId`) once (operation keys). Products with `trackStock = false` are never reserved (explicit policy). The POS and Website therefore compete on the same balance under the same locks.

### 7.3 Payments

`website-payments-service.js` holds the Stripe boundary: session creation (exact line amounts, one-off discount coupon, shipping line, `expires_at` = reservation end, idempotency key = order id), retrieval, refunds, webhook verification with the site's signing secret. Test vs live mode is derived from the key prefix and shown in the admin; live keys are accepted only when the site explicitly enables production. `settle(order, session)` is the single transition function.

### 7.4 Services and bookings

`commerce_settings.bookingPageIds` lists the company booking pages the site publishes. `/public/website/services*` resolves the site from the host, checks the page belongs to the same company and is listed, then calls the bookings portal service. The customer's bookings in the portal come from bookings created through the site with the account email; management uses the existing manage token.

### 7.5 SEO

Product routes `/<product-template-path>?p=<slug>` and article routes `/blog/<slug>` (existing) and `?a=<slug>` get server metadata from the published catalog/blog only; a missing or unpublished slug returns 404 with the site's not-found page; responses carry `Cache-Control` suitable for public content and never include private fields.

### 7.6 Lifecycle trigger

Measure per table on the disposable stack; fix inside a new migration while keeping: both OLD and NEW checked, FK-derived owners, tombstones, the shared advisory lock.

## 8. Verification

Lean unit tests for quote, settle and stock reservation; PostgreSQL disposable tests for concurrency (two buyers and the register on the last piece), idempotency, webhook replay and out-of-order events, isolation; browser acceptance on Aurum (Chromium and WebKit, desktop, tablet, phone) with Stripe simulated through a local signed-webhook server, clearly labeled simulated.
