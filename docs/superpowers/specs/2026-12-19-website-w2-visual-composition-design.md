# Website W2: visual composition in Atlas Web Builder (design)

Status: implemented locally 2026-12-19 (Atlas 0.12.0 unpublished, ERP library of saved designs).
Plan: `docs/superpowers/plans/2026-12-19-website-w2-visual-composition.md`.

## Goal

Let a normal user build professional pages (premium store, tech landing, corporate
services) from generic elements, without template-specific blocks, while keeping
every published site, template, synced component and old document working.

## Decisions

1. **The editor changes, the document schema does not.** Atlas 0.12.0 only adds
   two optional block keys, `name` and `locked`. The 0.11.x renderer ignores them,
   so documents written by the 0.12 editor render on the runtime already pinned
   in the ERP (0.11.1). Release capture and `normalizeWebsiteDocument` already keep
   unknown block metadata.
2. **Composition is built from `BoxBlock` + elements.** Rows, columns, grids and
   free canvases are BoxBlock layouts with per-device keys (`tabletX`, `mobileX`).
   Built-in "Estructuras" (Sección, Fila, 2/3/4 columnas, Cuadrícula 2 x 2,
   Lateral y contenido, Tarjeta, Lienzo libre) insert ordinary subtrees.
3. **Rigid blocks are converted, never migrated.** "Convertir en elementos
   editables" rewrites one block in the draft as BoxBlock + elements (containers
   keep their children; Columns keeps every non-empty column). Nothing changes
   until the user asks, and undo restores the block. Dynamic blocks (catalog,
   cart, forms, bookings, blog index, accounts) are not convertible: they keep
   their data contract.
4. **Three kinds of reuse, named in the UI.**
   - *Mis diseños* (new): independent copies of an element or a section, stored
     per site. Inserting copies the blocks; later edits never propagate.
   - *Componentes* (existing): synced definitions in the site draft; editing one
     updates every page.
   - *Plantillas* (existing): whole pages or sites.
5. **Mis diseños storage** is a new table `website_composition` (company, site,
   name, kind `element|section`, fragment `{rootIds, blocks}`, block_count,
   revision, enabled, created_by), FK `(company_id, site_id)` to `website_site`,
   RLS backend-only like every Website table. Limits: 200 per site, 300 blocks,
   512 KiB. The fragment must be a closed tree of catalog block types (same tree
   rules as a page). Read needs `website.pages.read`; write needs
   `website.pages.update`. Optimistic revision, soft delete, audit log per change.
   Private images travel as `file:<id>` exactly like page drafts.
6. **Clipboard isolation.** Copy/cut/paste share a clipboard only between
   editors with the same `clipboardScope`; the ERP passes the site id.
7. **Structural rules.** Slot `allow` lists are enforced on drop, layer moves,
   paste and group, so an invalid tree (for example a text inside an accordion)
   cannot be produced.

## Block inventory (ERP catalog, 160 types)

| Class | Count | Types | Treatment |
|---|---|---|---|
| Editable elements | 9 | BoxBlock, TextElementBlock, ButtonElementBlock, LinkElementBlock, ImageElementBlock, LogoElementBlock, IconElementBlock, AccordionBlock, AccordionItemBlock | Free composition, per-device geometry and spacing |
| Convertible static | 12 | HeroBlock, SectionBlock, ContainerBlock, ColumnsBlock, GridBlock, HeadingBlock, TextBlock, CardBlock, TestimonialBlock, PricingBlock, ImageBlock, ButtonBlock | "Convertir en elementos editables" |
| Simple base content | 9 | NavbarBlock, FooterBlock, RichTextBlock, VideoBlock, AudioBlock, SpacerBlock, DividerBlock, CounterBlock, TypewriterBlock | Kept; positioned inside boxes |
| Dynamic contracts | 25 | 18 ecommerce (catalog, cart, store headers), BookingFormBlock, MenuGridBlock, ContactFormBlock, BookingPortalBlock, TicketingEventBlock, AccountPortalBlock, BlogIndexBlock | Kept; data and permissions stay in the block |
| Rigid template sections | 105 | Aurora/Maya/Finora/Agency/Mercado-era sections (ServicesGridBlock, CtaBannerBlock, FeaturesSectionBlock, FinHeroBlock, ...) | Kept for published sites and templates; a host block can opt into conversion with `toElements(props, { children })` |

## Out of scope

Payment engine changes, production publication, npm publication of 0.12.0, and
converting the 105 template sections (each needs its own `toElements`).
