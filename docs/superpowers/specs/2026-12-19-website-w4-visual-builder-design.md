# Website W4 — Professional Visual Builder (design)

Status: approved by the owner's W4 brief (2026-12-19). Scope owner: session `claude-website-w4`.
Repositories: atlas-web-builder (candidate 0.13.0, local only), Runly ERP, Runly Developer Hub.
No npm publication, push or deploy. No AI dependencies.

## 1. Diagnosis of existing capabilities (Atlas 0.12.1)

Already present and kept as the base (not rebuilt):

| Area | Existing capability |
|---|---|
| Composition | `BoxBlock` with row/column/grid/free layout per device, nested slots, Text/Button/Link/Image/Logo/Icon/Accordion elements, structures (Sección, Fila, 2/3/4 columnas, Cuadrícula, Lateral, Tarjeta, Lienzo libre). |
| Geometry | width auto/fill/fixed/percent, height auto/fixed, min/max sizes, aspect ratio, flow/relative/absolute/sticky, anchors, offsets, rotation, z-order, per-device overrides, overflow correction on phones. |
| Canvas | Innermost click selection, Shift/Ctrl multi-select, inline text editing, drag handles, free move/resize with snap to parent edges/center and guides, keyboard nudge on handles, visual margin/padding box, breadcrumb, Esc to parent, context menu, focus mode, zoom, logical viewport width. |
| Layers | Names, rename (F2), hierarchy, drag reorder/reparent, hide per device, lock, multi-select, group/ungroup (Ctrl+G), copy/cut/paste (sibling or inside), Alt+arrows. |
| Style | presets, background color/image/size/position, 2-stop linear/radial gradients, overlay layer, per-corner radius, border, 3 shadow presets, backdrop blur with fallback, section palette, shared text styles, fluid type, focal point. |
| Motion | `_animation` (15 presets, duration, delay, easing, distance, scale, blur, once), `_scrollReveal`, `_stagger`, `_parallax`, `_kenburns`, `_hover` (scale/shadow/brightness), `_pressed`, `_transform` (rotate/skew), `_filter`, `_opacity`, `_sticky`. SSR-visible content, reduced motion respected, editor preview ("Reproducir entrada"). |
| Reuse | Mis diseños (`compositions`), synced components, templates. |
| Contract | `UNIVERSAL_PROPS` table copied into catalogs; ERP and Hub validate documents against versioned catalogs. |

Gaps against the W4 brief:

1. Elements: no native video, decorative shape or separator element inside composable containers.
2. Layout: no per-item alignment (`align-self`), grid spans, `space-evenly`, sticky offset, 9:16 and 21:9 ratios.
3. CSS: shadows are three presets (no custom offset/blur/spread/color/inset), gradients have two stops, no clip shapes/masks, no glass preset, no scale/translate transform, no saturate/hue filters, no background video for containers.
4. Interactions: hover lacks lift (translate), color changes and focus parity; no scroll-progress-linked effects; no clip "reveal" entrance.
5. Canvas: free move snaps only to the parent, not to siblings; no copy/paste of styles.
6. Inspector: three areas (Contenido/Diseño/Estilo) instead of the requested categories; effects are one collapsed group.
7. Templates: structures are empty skeletons; no composed, fully-editable commercial sections (hero, gallery, services, stats, CTA, testimonial, product card).
8. Dynamic: no way to lay out product fields freely inside a repeatable composition.

## 2. Decisions

- **One model.** Everything stays in the structured page document (`blocks` + `children` slots). New elements are `kind: 'element'` blocks; new styles are element fields; new motion keys extend `UNIVERSAL_PROPS`. No HTML strings, no parallel document.
- **Additive and backward compatible.** Every new prop is optional; absent keys render exactly as 0.12.1. Historic catalogs stay immutable; 0.13.0 is a new catalog pair (canonical + ERP) accepted only by the explicit local candidate profile.
- **Composed sections are data, not blocks.** New commercial sections ship as fragments of `BoxBlock` and elements (`composedSections`), insertable from the palette and savable in Mis diseños. No new monolithic blocks per design.
- **Conversions stay protected.** The 12 Atlas converters remain gated by `conversionParityVerified`. ERP template sections are not converted in bulk; composed equivalents are offered instead and originals stay available.
- **Dynamic binding is generic in Atlas, data in the ERP.** Atlas adds `_bind: { field }` (portable, validated enum) and a runtime `DataScopeContext`. The ERP `ProductCollectionBlock` (dynamic, protected contract) fetches real products through the existing public catalog client and provides one scope per product; its `card` slot is a free composition of elements. Cart action goes through the existing cart client; no simulated prices.
- **Scroll-linked effects degrade.** `_scrollProgress` uses CSS scroll-driven animations inside `@supports (animation-timeline: view())`; elsewhere and with reduced motion the element is static and fully visible. Content never depends on JavaScript.
- **Security.** All new values are whitelisted/clamped (colors `#rrggbb[aa]`, enums, finite ranges); URLs keep the existing safe-href / safe-src rules; video sources come only from the library or allowed embeds.

## 3. Contract additions (0.13.0)

Element fields (all optional, per device where layout-related):
`alignSelf`, `gridColumnSpan` (1-12), `gridRowSpan` (1-12), `justify: space-evenly`, `stickyTop` (0-400), aspect ratios `0.5625` and `2.333333`, `shadowX/Y/Blur/Spread/Color/Inset`, `gradientMid`, `clipShape` (none, circle, ellipse, arch, diagonal, hexagon, blob), `stylePreset: glass`, container `backgroundVideo` (library file, muted loop, poster, paused with reduced motion).

New elements: `VideoElementBlock`, `ShapeElementBlock`, `DividerElementBlock`.

Universal props: `_transform.scale/translateX/translateY`, `_filter.saturate/hueRotate`, `_hover.lift/backgroundColor/textColor/focus`, `_animation` presets `reveal-up`, `reveal-left`, `_scrollProgress { effect, intensity }`, `_bind { field }`.

## 4. Editor

- Inspector categories: Contenido, Distribución, Tamaño y espaciado, Apariencia, Tipografía, Fondos, Bordes y sombras, Posición, Responsive, Animaciones, Interacciones. Only fields of the selected block appear; explicit/inherited/default states and reset are kept.
- Copy/paste styles (Ctrl+Alt+C / Ctrl+Alt+V and the actions menu) between compatible elements; content, links and bindings are never copied.
- Free move snaps to sibling edges and centers as well as the parent.
- Palette group "Secciones compuestas".

## 5. Verification

Unit tests per contract addition (sanitizers, validation, render). Browser checks in Chromium and WebKit at 390/834/1440 on the editor, the preview and the published page. Real lab using the W3 laboratory and demos (Aurum, Nimbus, Vértice) driven through the editor UI. ERP contract tests for the 0.13.0 candidate catalogs and the Hub isolated validator. Evidence under `.artifacts/website-w4-review/`.

## 6. Out of scope

Full dynamic content (W5), blog listing automation, physical device certification, npm publication, push and deploy.
