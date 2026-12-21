# Mercado Next · plan

Spec: `docs/superpowers/specs/2026-12-21-website-mercado-next-design.md`.

1. Offers data: `onSale` in the public catalog list and the editor preview, `?oferta=1` in URL filters, "Solo ofertas" chip; unit and Postgres tests.
2. Renders: editorial images and catalog fixture photos (three.js in a scratch folder, WebP output).
3. Template: `mercado/kit.js`, `sections.js`, `cards.js`, `pages.js`, `index.js`; register in `runlyTemplates/index.js`; historic label "Mercado (clásica)".
4. Unit checks: template contract descriptor, conform, one h1 per page, no hex where a theme token exists, every internal link resolves to a template page.
5. Lab: `scripts/test-website-mercado.mjs` (build and visit phases) on the disposable stack; varied catalog seeded through the module APIs.
6. Compatibility: Postgres template suite (13 originals, Aurum, Mercado Next), release demos.
7. Evidence: before/after shots (historic Mercado vs Mercado Next), all pages, editor, flows, `index.html`; record `docs/website/MERCADO_NEXT_GENERAL_COMMERCE.md`.
8. Clean labs, local commits only.
