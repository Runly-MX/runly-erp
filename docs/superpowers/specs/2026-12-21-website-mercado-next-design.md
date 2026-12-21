# Mercado Next · General Commerce (design)

Status: approved by the owner's brief of 2026-12-21 (renew Mercado on the Atlas Next standard, Atlas 0.15.0). Local commits only until visual acceptance.
References: `docs/website/ATLAS_NEXT_TEMPLATE_STANDARD.md` (contract and Mercado checklist), `docs/website/AURUM_LUXURY_COMMERCE.md` (reference implementation).

## Goal

A multipage general-store template with wide catalogs and many categories, built only from Atlas primitives, the official commerce blocks and synced global components. It keeps Brote's recognizable identity (deep green, warm off-white, coral accent) and moves it to a contemporary premium commerce look.

## Decisions

| Topic | Decision | Why |
| --- | --- | --- |
| Identity | New built-in template `atlas-mercado-next` (`version 1.0.0`, `siteModes ['ecommerce']`, `builder.min 0.15.0`, `category 'tienda'`) in `apps/desktop/src/website/runlyTemplates/mercado/` (kit, sections, pages, index) | Coexists with the historic `atlas-mercado`, whose blocks stay registered for existing sites. Nothing migrates. |
| Historic Mercado | Stays in the catalog, label "Mercado (clásica)" | Existing sites and their documents keep rendering; the picker no longer shows two identical names. |
| Theme | Primary `#14432F`, bg `#F6F5F0`, surface `#ECEBE3`, fg `#15241C`, muted `#56635B`, accent `#C93F22`, border `#D9DDD3`; headings Poppins, body Inter (both hosted OFL); radius 6/12/20 px | Brote palette, AA contrast for text and white-on-accent badges. |
| Globals | `mercado-announcement`, `mercado-header`, `mercado-footer`, `mercado-footer-compact`, plus `mercado-service-strip` (service promises row) | Shared regions edited once; confirmation page uses the compact footer. |
| Header search | The native `NavbarBlock` has no search field and Atlas has no form-input primitive. The header carries a "Buscar" action to `/buscar`, whose collection opens with the search box first; category chips and `?q=` links work everywhere | No Atlas stage. A true header input is a recorded limitation. |
| Offers | `/ofertas` lists only real discounts: the public catalog gains `onSale` (compare price above the selling price, the lowest variant price when there are variants: the card's own rule) and the collection reads `?oferta=1` with a removable "Solo ofertas" chip. Every template link to offers carries `?oferta=1` | A block field would change the pinned 0.15.0 ERP catalog digest; the URL key does not. |
| Categories | Eight category pages share one structure (`/c/<slug>` paths are not possible as nested routes, so `/tecnologia`, `/hogar`...) plus `/categorias` index and `/catalogo?category=` links | Indexable pages with editorial headers; URL filters cover the rest. |
| Product cards | Four reusable card designs in Mis diseños: compact (default grids), featured (large image, bento), promotional (discount first, shown on offers), editorial (image plus copy) | Requested card family; all bound to the real catalog. |
| Photography | Original 3D renders made in code (three.js, Chromium SwiftShader), WebP, shipped in `apps/desktop/public/website-templates/mercado/`; catalog fixtures in `scripts/fixtures/website-mercado/` | Owner's choice; no third-party or generated photos. Replaceable from the media picker. |
| Data honesty | No best sellers, ratings, stock counts, countdowns or prices written by hand; service promises are marked "Texto de ejemplo" | Nothing the ERP must own is simulated. |

## Pages (24)

`/` Inicio · `/catalogo` · `/categorias` · eight category pages (`/tecnologia`, `/hogar`, `/cocina`, `/moda`, `/belleza`, `/deportes`, `/mascotas`, `/ninos`) · `/buscar` · `/ofertas` · `/producto` · `/carrito` · `/cuenta` · `/pedidos` · `/gracias` · `/nosotros` · `/contacto` · `/ayuda` (FAQ) · `/envios` · `/privacidad` · `/terminos`.

## Mobile

Designed for quick buying at 390 px: compact sticky header with cart and search reachable in one tap, horizontal category rail, two-column compact cards, bento collapsing to a 2x2 rhythm, filters as wrapping chips, 44 px touch targets on actions, section padding at about 40 % of desktop.

## Acceptance

Same lab shape as Aurum (`scripts/test-website-mercado.mjs`): wizard install, editor (layers, inline text, image replace, animation, saved design insert, global component edit, per-page override), theme change, publish, Chromium and WebKit at 390/834/1440 on every page, catalog with sold-out, variants, categories and discounts, search, offers, favorites, cart and simulated Stripe checkout. Historic templates: Postgres template suite. Evidence index in `.artifacts/website-mercado/index.html`.

## Out of scope

Publishing packages, pushing, deploying, other templates, new Atlas stages, migrating existing sites.
