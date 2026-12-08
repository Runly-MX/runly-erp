# Runly UI: adaptive controls

Status: V2 implemented 2026-12-07 (local, unpushed). Scope: `SegmentedControl` in `@runly/ui` and its 77 usages.

## 1. History and root cause

| Version | Behavior when the options do not fit | Problem |
|---|---|---|
| Original (before 8f0507cf1) | `nowrap` options with an 88px minimum in a wrapping row | labels overprinted each other and left the control; 3 + 1 orphan rows |
| IQ13 (8f0507cf1) | grid chosen from label lengths, switched at the viewport `sm` (640px) | ignored the width the control really gets: modals, cards and sidebars on desktop kept a row that did not fit; icon labels clipped |
| V1 (56c243215) | pure CSS "all-or-nothing wrap": one row or one option per line | no overflow, but every narrow settings control became a tall vertical list (MirAI Perfil: 4 stacked rows, 150px) |
| V2 (this work) | measured fit; settings collapse to a compact dropdown, navigation and filters scroll | - |

V1 fixed the overflow but answered "does not fit" with a vertical list everywhere. V2 keeps V1's files, keyboard model,
disabled options, value/callback contract and tests, and replaces that fallback.

## 2. Components and semantics

| Component | Semantics | Adaptive behavior | Changed |
|---|---|---|---|
| `SegmentedControl` | single choice; navigation, view and filter use via `layout="scroll"` | this work | yes |
| `Tabs` / `TabsList` | navigation between panels (tablist) | horizontal scroll + sliding indicator | no |
| `ChipTabs` | navigation with descriptions (tablist) | equal columns up to 4 on phones, scroll beyond | no |
| `RadioGroupField`, `ChoiceCardGroup` | form choice with descriptions / cards | vertical list / card grid | no |
| `ToggleFilter`, `ActiveFilterChips`, `FilterBar` | filters | wrapping chips | no |
| `SelectField` | long or growing lists | dropdown | no |
| `DropdownMenu` (Radix) | menus | reused by the compact presentation | no |

## 3. Contract (V2)

All previous props keep their meaning; additions are optional.

| Prop | Values |
|---|---|
| `options` | `{ value, label, description?, icon?, disabled? }` (`description` and `icon` new in V2) |
| `layout` | `"auto"` (default), `"scroll"`, `"dropdown"`, `"stack"`, `"row"` |

| Presentation | When | Looks |
|---|---|---|
| Segmented | `auto` while the options fit; `row`; `scroll` | all options in one row spanning the control (scroll: options fill the row while they fit and keep their label width when they do not, then the row scrolls horizontally, snap, hidden scrollbar) |
| Dropdown / menu | `auto` when they do not fit; `dropdown` | one select-height trigger with the selected label (icon optional) and a chevron; the menu lists every option with icon, label, description, selected dot and disabled state (existing `glass-floating` menu) |
| Stack | `stack` only | every option with its description, one per line, for decisions where alternatives must be compared |

When options carry a `description`, the selected one is shown under the control in segmented and dropdown
presentations (the stack shows all of them inside the options). That replaced the separate help paragraph in MirAI.

## 4. Adaptive behavior

- Fit is measured, not estimated: an inert, invisible copy of the row (`h-0`, `aria-hidden`, `inert`) stays in layout
  inside the control. Its box gives the width the control really gets; its inner `w-max` row gives the natural width
  with the real fonts, icons, text size and consumer overrides (`[&_button]:text-xs` applies to it too). Text labels
  are drawn with `::before`, so the copy adds no text nodes (E2E `getByText` stays unique).
- Because the copy stays in the flow, a control sized by its content (`w-auto` toolbars) keeps its natural width as
  its preferred size: it is segmented while the toolbar has room and collapses only when the toolbar squeezes it.
  The decision does not depend on the presentation shown, so it cannot oscillate. Container queries were rejected
  because `container-type` collapses those 11 content-sized consumers.
- One `ResizeObserver` for the whole page (`observeWidth` in `lib/segmented-layout.js`) watches two elements per
  `auto` control; `scroll`, `row`, `stack` and `dropdown` controls observe nothing. The measurement runs in a layout
  effect, so the first paint already has the final presentation (no CLS). After a later resize, WebKit may deliver
  the observer a frame or two late: during a live resize at most one transitional frame is drawn.
- Switching presentation never calls `onChange`, keeps the value and, if focus was inside, moves it to the new
  primary element (the checked radio or the trigger).

## 5. Consumers

77 usages in 62 files (inventory in V1 commit e4d177718). Classified by function:

| Function | Count | Layout now | Files |
|---|---|---|---|
| Navigation between sections | 8 | `scroll` (migrated) | MarketplaceScreen, AiSettingsScreen (Básico/Avanzado/Consumo), LifecycleTab, NotificationSettingsScreen, StudioCreativeResources, StudioResources, ImagePanel tools, Studio TimelinePanel mode |
| View switch | 6 | `scroll` (migrated) | AiSettingsScreen scope, NotificationPreferencesPanel (por módulo/canal), Inventory DistributionPanel, Inventory TimelinePanel (2), BookingsAgenda |
| Filter | 6 | `scroll` (migrated) | AiUsagePanel period, NotificationPreferencesPanel (Todas/Activas/Silenciadas), LmsReview, PurchaseApprovalsScreen, PurchaseDocumentList, StudioHome |
| Selection / configuration | 49 | `auto` (unchanged code) | MirAI (4), Builder (2), Marketplace source (1), Catalog (5), Contacts (1), Purchases editors and settings (4), Studio editors (18), Attendance (2), Bookings forms (2), Inventory import (1), LMS quiz editor (1), Ticketing (1), Growth (1), Identity (1), Calendar appearance (1), `@runly/ui` internals (4) |
| Owned by other active sessions | 8 | `auto` (not edited) | Home: HomeHistory (filter), HomeQueryWorkspace (2, view), MiraiColorDialog (sections); POS: RestaurantTablesScreen (filter), RestaurantKitchenScreen (filter), AccountCheckout (selection), RetailCajaScreen (view) |

Recommended for the owners of the last row: `layout="scroll"` on HomeHistory, HomeQueryWorkspace, MiraiColorDialog,
RestaurantTablesScreen, RestaurantKitchenScreen and RetailCajaScreen (one prop each). Until then they collapse to a
dropdown when they do not fit, which is usable but hides filter alternatives.

MirAI e IA (acceptance case), data only, same values and business logic:
- Perfil: options carry the product's own `help` texts as `description`; the separate paragraph was removed.
- Empresas de la instancia: labels "Heredar configuración" / "Requerir autorización" with descriptions "Las empresas
  heredan la configuración compartida de la instancia." / "Las empresas no usan IA hasta que las autorices."
- Heredar / Propia / Desactivada (AiCompanyMode): untouched; segmented from about 240px of control, compact below.
- Screen header (review 2026-12-07): the scope is no longer a second option bar. `CoreScopeTabs` (next to
  `CoreSettingsTabs`, same pill styles and icons) reads "Configurar para: Instancia / Esta empresa" as the screen's
  context; Básico / Avanzado / Consumo stays a `scroll` segmented bar, which now spans the full width (before, scroll
  options kept their natural width and bunched on the left; the test now fails any row that does not fill its control).

Hand-rolled radiogroups/tablists (about 60, listed in V1): the three candidates were reviewed. `CalendarToolbar` and
`ChatSubviewBar` are correct tablists with short labels in a fixed grid/bar; `LabelTemplateBar` is a wrapping set of
radio cards, appropriate for picking templates. None has the stacking problem; none was migrated.

## 6. Density

Same gallery, 390px viewport, Chromium and WebKit identical (`pnpm test:ui:adaptive --metrics-only`, swapping the
component version):

| Measure | Original | V1 stack | V2 |
|---|---|---|---|
| MirAI Perfil, closed control | 78px (3 + 1 orphan row, overlapping) | 150px (4 rows) | 36px (one row) |
| Long sentences (stress case), closed control | 42px (labels overprinted) | 78px | 54px (trigger, label on 2 lines) |
| Heredar/Propia/Desactivada | 42px | 42px | 42px (segmented) |
| Perfil section (3 frames, V2 includes the description) | 364px | 580px | 382px |
| Whole gallery column (scroll length) | 5928px | 8012px | 5591px |
| Layout problems found at 390px | 89 | 28 | 0 |

Perfil closes to one row (-76% against V1). Selecting takes 1 tap in the segmented presentation and 2 taps (open,
choose) in the dropdown, the same as any select; the dropdown shows the descriptions the row could not.

Before and after at 390px (WebKit):

| | Original | V1 | V2 |
|---|---|---|---|
| Perfil | ![](assets/adaptive-controls/original-390-perfil.png) | ![](assets/adaptive-controls/v1-stack-390-perfil.png) | ![](assets/adaptive-controls/v2-390-perfil.png) |
| Empresas | ![](assets/adaptive-controls/original-390-empresas.png) | ![](assets/adaptive-controls/v1-stack-390-empresas.png) | ![](assets/adaptive-controls/v2-390-empresas.png) |

V2 extras: open menu in dark mode ![](assets/adaptive-controls/v2-390-dark-menu.png), Heredar/Propia/Desactivada
![](assets/adaptive-controls/v2-390-modo.png).

## 7. Gallery

`/app/ui-lab` (dev builds only; not present in the production build): 15 scenarios x 3 frames (full column, modal
`max-w-md`, sidebar `16rem`), the five layouts side by side on the real MirAI Perfil, two content-sized toolbars
(`scroll` and `auto`), a control inside a `<form>`, a menu with a disabled option, real MirAI options and
descriptions, theme toggle and a container-width slider. `apps/desktop/src/app/ui-lab/harness.html` mounts it
without API or login.

## 8. Tests

- Unit: `node --test packages/ui/src/components/__tests__/segmented-layout.test.js`, 3/3 (estimate, node labels,
  presentation per layout).
- `pnpm test:ui:adaptive` (Vite on its own port, never the dev servers). Per engine, at 280-1440px plus a 6px sweep,
  landscape 844x390, root font 20px, dark theme: no page overflow, nothing outside its container or the viewport, no
  clipped label or trigger, no overlap, no orphan row, segmented always one row; Perfil and the long-sentence case
  are dropdowns at 390px and segmented at 1440px; Heredar/Propia/Desactivada compact at 280px, segmented at 360px;
  navigation keeps its options visible; content-sized toolbars stay one row at 1440px; menu by touch (tap opens, 4
  options with descriptions, no horizontal scroll, tap selects and closes); menu by keyboard (Enter opens, arrows,
  Enter selects; Escape closes without change and returns focus); disabled menu item not selectable; presentation
  switch keeps value, `aria-checked`, onChange count and focus; segmented keyboard (one tab stop, arrows, Home, End,
  disabled skipped); a form is never submitted; resizing alone calls no onChange anywhere; no page errors.
  Verified 2026-12-07: Chromium, WebKit and Firefox (Playwright 1.63), all checks passed.
- Docs: `developer-docs.test.js` and `installer-devkit-snapshot.test.js` pass after regeneration.
- Lint: `eslint` on every changed file, clean.
- Emulation only: no physical phone was tested. Browser zoom is covered by the width sweep (200% zoom on 640px is
  320 CSS px); larger text by the 20px root font.

## 9. Accessibility

- Segmented: `radiogroup` / `radio` with `aria-checked`, one tab stop, arrows/Home/End select, disabled skipped.
- Dropdown: Radix menu button (`aria-haspopup="menu"`, `aria-expanded`), accessible name "<ariaLabel>: <selected>",
  `menuitemradio` items with `aria-checked` and `aria-disabled`, Escape, typeahead, focus return, touch.
- The measuring copy is `aria-hidden` and `inert`: not focusable, not announced.
- Selected state contrast (review 2026-12-07): the track is full `muted` (was 40%) and the selected option is
  semibold. `subtle`: card with a `foreground`-based ring and shadow in light, `foreground` at 20% in dark (before,
  the dark selected option was darker than its track). Fill contrast selected/track, measured by the test in all
  three engines: solid 2.6 light / 5.72 dark; subtle 1.18 light (plus ring and shadow) / 1.8 dark, was about 1.03 /
  below 1. The test fails under 2 (solid), 1.15 / 1.7 (subtle). The measuring copy uses semibold so the wider
  selected label still fits.
- Focus ring tokens unchanged; `motion-reduce` disables the chevron and color transitions; the menu keeps the
  existing Radix animation classes.

## 10. Performance and build

- `SegmentedControl` + `segmented-layout.js`: 586 B (original), 1 408 B (V1), 2 902 B (V2) min+gzip. `DropdownMenu`
  (Radix) and `ChevronDown` were already in the shared bundle.
- Production build (`node apps/desktop/scripts/build-web.mjs --outDir <scratch>`): exit 0, 10 886 modules, built in
  16s; `SegmentedControl` chunk 6.46 kB (2.64 kB gzip); no reference to the dev gallery in the output.
- One shared ResizeObserver; two observed nodes per `auto` control, none for the other layouts; work per callback is
  two `getBoundingClientRect` reads and a state update only when the fit flips. Home's initial load is unaffected.

## 11. Compatibility and publication

- Public exports unchanged (`SegmentedControl` from `@runly/ui`); no types in the repo (JavaScript only).
- RME3 modules: `@runly/ui` is a runtime external (`packages/preview-runtime/src/externals.js`); compiled bundles
  import it and get V2 with the web image, without rebuilding.
- Docs updated: `docs/developers/componentes.md` (contract, layouts, when to use each), the ZIP snapshot
  `packages/module-compiler/src/developer-docs.json`, `docs/ai-context/rme3-runtime-capabilities.md`, the installer
  devkit snapshot `infra/installer/devkit-export/`.

| Target | Needs publishing | Why |
|---|---|---|
| Web ERP image | yes | ships `@runly/ui` from source, the MirAI and 20 consumer changes |
| API image | yes, low priority | it carries the installer devkit snapshot (`infra/installer/devkit-export`); no runtime change |
| Developer Hub / runly-web | on the next docs sync | `docs/developers/componentes.md` changed: `node scripts/sync-help-content.mjs` in runly-web, then `node scripts/sync-mcp-docs.mjs ../runly-web` in the Hub |
| `@runly/sdk`, `@runly/validators`, worker | no | untouched |

Nothing was pushed, published or deployed.

## 12. Limitations

- The 8 consumers owned by Home/MirAI and POS sessions were not edited (section 5).
- With `auto`, a filter or navigation control that nobody marked `scroll` becomes a dropdown when it does not fit.
- During a live resize WebKit can draw one transitional frame before switching presentation.
- The trigger shows the full selected label, wrapping to a second line when a label is very long (54px); short labels
  plus a description, as in MirAI Empresas, are the recommended pattern.
- No bottom sheet: the existing menu is used on phones too (it handles touch, dialogs and viewport collision). A
  native `<select>` was not used because it cannot show descriptions or icons and breaks the design system.
