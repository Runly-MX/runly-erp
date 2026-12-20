# Website W5 — Dynamic Content and Visual CMS (design)

Status: approved by the owner's W5 brief (2026-12-20, autonomous). Session `claude-website-w5`.
Repositories: atlas-web-builder (candidate 0.14.0, local only), Runly ERP, Runly Developer Hub.
No npm publication, push or deploy. No AI dependencies.

## 1. Starting point (verified 2026-12-20)

- Atlas 0.13.0 candidate `585e9ca`: the W4 tgz (`b42ceb8e…`) is reproducible: a fresh pack from the same commit
  has the same 15 distributed files byte for byte (only the `scripts` order in `package.json` differs because W4
  packed with pnpm). Publication must upload that exact tgz.
- Hub normal suite: 861 passed, 0 failed, 7 skipped. The authenticated HTTP circuit (integration suite over the
  Hub's own local Supabase stack) was never run in W3/W4.
- W4 binding: `_bind: { field }` over a fixed list of 10 product fields; the ERP pre-formats every value
  (strings) and Atlas only maps them onto Text/Image/Button/Link. One ERP block (`ProductCollectionBlock`) with a
  free `card` slot; edit mode shows the card once without data.
- Catalog contracts: `catalog_product.brand` (text) exists but is not exposed by the public list; variants and
  options exist (detail only). No tags column exists, so tags are not offered.
- Blog: `website_blog_post` + `website_blog_category` exist; releases publish each post as a `/blog/<slug>`
  route with its own document. `BlogIndexBlock` is a static placeholder; `/public/website/blog` returns only
  id/title/slug/seo from the active release.
- Services: runly.bookings exposes published booking pages with their services (`/public/bookings/pages/:slug`).
- The site editor already passes an authenticated `resources.products` handler (site-included, published
  products) to Atlas: that is the source for previewing real authorized records.

## 2. Decisions

- **0.13.0 stays frozen** as the verified, publishable W4 candidate. W5 is Atlas **0.14.0**, additive over 0.13.0.
  Adoption can go 0.13.0 → 0.14.0 or straight to 0.14.0; both catalogs stay immutable.
- **One binding engine for every source.** Atlas owns the binding grammar, compatibility and formatting; hosts
  only supply typed values. Sources are data (`BIND_SOURCES`), not code paths per module.
- **One collection engine in the ERP.** `createCollectionBlock` (website-blocks) builds product, post and service
  collections from a source adapter (fetch list, map to scope). Detail templates use the same scope model.
- **Server authority unchanged.** Prices, variants, stock and cart lines come from the public catalog and the
  existing cart/checkout contracts. The editor preview uses the authenticated site-scoped handler; the published
  site uses the public, site-bound endpoints. No arbitrary query, field path or code reaches the server.
- **Releases are the publication contract.** Blog metadata is captured in the release manifest; catalog data is
  live (public catalog), as in W3/W4.

## 3. Atlas 0.14.0 contract

### 3.1 Sources and fields

`BIND_SOURCES` (exported; the catalog carries it implicitly through the `universalProps` grammar of `_bind`, no separate catalog key):

| Source | Fields (kind) |
|---|---|
| product | image (image), gallery (image, `index` 1-8), title, description, brand, category, availability, variants (text), price, compareAtPrice (money), discount (percent), addToCart (action), detailLink (link) |
| post | image, title, excerpt, category (text), date (date), detailLink (link) |
| service | image, title, description, duration (text), price (money), detailLink (link) |

`BIND_FIELDS` becomes the union (W4 names unchanged). Element compatibility:
Text ← text/money/percent/date; Image ← image; Button/Link ← action/link/text (label).

### 3.2 `_bind` v2

`{ source?, field, index?, format?, fallback? }` — all validated by the universal props table:
`source` enum of sources (absent = the host's source, W4 documents), `index` integer 1-8 (gallery),
`format` enum (`currency`, `currency-rounded`, `number`, `percent-off`, `percent`, `date-long`, `date-short`,
`date-numeric`, `month-year`), `fallback` text ≤120 chars. New table type `text` (`maxLength`), mirrored in
the interchange checker (parity test).

Host values are typed: money `{ amount, currency }`, date `{ iso }`, percent number, image `{ src, alt }`,
gallery array of images, action `{ action, disabled, label }`, link `{ href, label }`. W4 string values still work.
Formatting runs in Atlas with `Intl` and the scope locale (default `es-MX`). A missing value uses `fallback`
when set, otherwise hides the element on the published page (kept visible and marked in the editor).

### 3.3 `_showIf`

`{ field?, flag?, equals? }` on any block (containers included): visible when the scope has the field (or the
flag `onSale`, `inStock`, `outOfStock`, `hasVariants` is true); `equals: false` inverts. Without a scope it is
ignored (design view). In the editor the block stays visible, dimmed.

### 3.4 Editor

- Inspector "Datos" (category Contenido) when the element is inside a data scope: source (from the host),
  property filtered by compatibility, gallery index, format (by kind), fallback, "Mostrar solo si", value preview,
  Restablecer (format/fallback) and Desvincular.
- Preview record context: hosts call `useScopePreview(ctx, items)`; the editor store keeps the selected record per
  host; the inspector shows "Vista previa: <registro> (n de N)" with previous/next.
- Canvas and layers mark bound elements (chain badge) and conditionally visible blocks.
- Copy style keeps excluding `_bind`; `_showIf` is content too (excluded).

### 3.5 Composed sections

New professional sections built from elements only: product cards (editorial, compact), post card, service card,
split hero, FAQ, newsletter, contact/appointment, navigation bar, footer, testimonials grid, stats band, gallery
grid. W4 sections and historic blocks stay; converters stay gated by `conversionParityVerified`.

## 4. ERP

- Public catalog (site-bound, published, included products only):
  list adds `brand`, `variant_count`, `price_min/price_max` (variants), `gallery` (resolved public images),
  `sort` (`newest`, `price-asc`, `price-desc`, `name`), `brand` and `inStock` filters;
  `GET /public/catalog/brands`; detail adds `brand`, ordered `options`, `gallery`;
  `GET /public/catalog/products/:slug/related`. Same scope/eligibility rules as today; parameterized SQL only.
- Public blog (release-scoped): manifest blog routes carry `excerpt`, `featuredImage`, `category`, `publishedAt`
  (captured at release time; old releases simply lack them). `/public/website/blog` returns them with category
  filter and pagination; `GET /public/website/blog/:slug` returns one post route (metadata + document).
- Blocks (website-blocks): `ProductCollectionBlock` v2 (sort, search, category/brand/availability filters,
  pagination, `empty` slot, real preview records in the editor), `ProductDetailTemplateBlock` (`layout` slot,
  variant/quantity/gallery/related element blocks driven by the scope), `PostCollectionBlock`,
  `PostDetailTemplateBlock` + `PostBodyBlock`, `ServiceCollectionBlock` (booking page services).
- Catalogs: candidate 0.14.0 pair behind `RUNLY_WEBSITE_CANDIDATE_VERSION=0.14.0`; publication validation reads
  `_bind`/`_showIf` from the catalog table.

## 5. Hub

Candidate 0.14.0 snapshot in the isolated profile (canonical catalog byte-identical to the ERP's); the validator
accepts `_bind` v2 and `_showIf` through the catalog table. Run the integration (HTTP) website suites over the
Hub's local Supabase stack.

## 6. Security

No field path, query string or expression is stored: fields, formats and flags are enums. Scope values are built
by host code from shopper-facing columns only (never cost, company id, internal SEO, SKU-level stock numbers beyond
availability). Lists are clamped (limit ≤ 48, page ≤ 500). Site and company come from the existing scope resolver.

## 7. Out of scope (W6)

Payments, order management, returns, favorites, commercial accounts, server-rendered article/product routes,
physical devices, npm publication, push and deploy.
