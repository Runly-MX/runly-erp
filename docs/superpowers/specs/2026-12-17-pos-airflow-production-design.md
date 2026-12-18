# Runly POS AirFlow production: implementation spec

Status: approved direction (owner approved AirFlow on 2026-12-17). This spec covers how AirFlow reaches the real product. Production and pilot stay NO APTO while the F08 blockers remain.

## Goal

Turn the approved prototype (`design/pos-airflow`) into the real Runly POS interface on every surface, without weakening the engines, contracts or security controls already certified (F02 to F05, Delivery 4 and 5).

## Decisions

1. **Shared package `packages/pos-ui` (`@runly/pos-ui`), framework-free.** It holds the design system: tokens (light, dark), components and layouts in CSS, the bundled SN Pro font, a local icon set generated from `lucide-static`, and a small DOM kit (`h`, `icon`). Its build writes `airflow.css`, `pos-ui.js` and `fonts/` into each consumer. No CDN, no remote font, no remote image: it meets the runtime CSP (`default-src 'self'; img-src 'self' data:`).
   - Why framework-free: the Windows and Android runtime (`apps/local-runtime/ui`) is plain JavaScript with roughly 3,000 lines of proven engine glue (idempotent charge, interrupted charges, Edge confirmation, refunds, Device Hub, scan engine). Rewriting that glue in React would recreate logic and break the 28 lab scripts that drive the DOM. React wrappers for the web POS and the POS inside the ERP are added to the same package in Delivery 3 and 4, and they reuse the same CSS.
2. **The runtime keeps its engine glue and contracts.** Its look and screen structure are replaced. Every id, the `input.cash` class, the button labels and the selects that labs use are kept, or updated in the same change as the lab that uses them.
3. **Density and lite mode** come from the same components: `data-density="compact|standard|touch"` changes `--tap` and spacing, and `data-lite` removes blur and heavy shadows. Theme follows the system and can be fixed by the operator. These are local display preferences only (`localStorage`), never commercial data.
4. **Authority stays in the engines.** The UI shows what Rust returns (amounts, promotions, folios, stock). The only arithmetic in the UI is the change preview while typing, as today.
5. **Nothing is offered without engine backing.** Card, transfer, split, credit and points are shown disabled with the reason until their engine work lands (Delivery 2).

## Delivery 1: foundation and real sale (Windows first, same UI on Android)

| Area | Implementation |
| --- | --- |
| Shell | AirFlow rail on wide screens, docked bar below 1024 px: Vender, Caja, Ventas, Equipos, Más |
| Link and setup | `#setupBody` (setup.js) hosted in the AirFlow setup layout |
| Cashier and PIN | AirFlow login: enrolled cashiers from the grant, PIN dots, keypad, keyboard; `identity_login` |
| Till opening | Closed-till state in the sale with a direct action; opening fund through the till sheet |
| Visual mode | Catalog grid from `local_catalog_search` (paged), categories from `categoryName`, monogram tiles (no photos yet) |
| Counter mode | Lines on the stage with columns, last reading panel, key bar |
| Mode switch | Moves the same DOM nodes between stage and side; the cart, its id and its lines are untouched |
| Search and scan | `#scan` stays the Scan Engine input; matches open over the stage |
| Pieces, weight, units | Existing `pos-quantity.js` capture; units shown from the line |
| Prices, promotions, discounts | Shown from Rust lines (`pricing.appliedRuleIds`, `discount`); discount with supervisor as today |
| Held sales | `#held` list in the cart, resume through `pos_cart resume` |
| Cash charge | AirFlow charge sheet in `#chargebox`: amount, suggestions (Exacto), keypad, live change preview, confirm |
| Confirmation | AirFlow done view with folio, change, sync state, and the receipt rendered from `pos_till sale` |
| Print and reprint | `runlyDocs.afterSale` and history, unchanged |
| Crash recovery | Interrupted charges (`attempts`) and open drafts restored on start, as today, shown in AirFlow |
| Connection and sync | Status control with real state: network, pending operations, catalog projection, grant expiry, revocation |
| Other tools | The till sheet hosts every existing tool (movements, close, sales, refund, incidents, prints, closes, analytics, printer, Device Hub); Más opens all of them |

Exit criterion: a complete cash sale on the real Windows executable with AirFlow, with no lab controls visible, folio and persistence verified, screenshots of the real product, and a simple way for the owner to install it.

## Later deliveries (each with its own short spec before code)

- **Delivery 2:** card registration (externally approved), verified transfer, split payments with persistence, idempotency, recovery and refunds by method; local product photos (catalog-distributed, verified, bounded cache); offline customers (minimal, authorized), customer groups and prices. Invariants identified and tested before contract changes (Rust sale, central import).
- **Delivery 3:** whole suite in AirFlow with a parity matrix against the previous UI; React bindings of `@runly/pos-ui` for the web POS and the POS inside the ERP.
- **Delivery 4:** validation on Windows, Android, web, ERP, permanent and hybrid Edge, standalone; sizes, themes, keyboard, touch, scanners, real screenshots, installable candidate.

## Risks

- Labs drive the DOM: any changed label breaks them. Mitigation: keep labels and ids; run `pos-lab`, `till-lab` and `receipt-lab` against the new UI.
- Low-end devices: lite mode exists but is not measured on real hardware yet (F08).
