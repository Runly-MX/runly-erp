# Runly UI: adaptive controls

Status: implemented 2026-12-07 (local, unpushed). Scope: `SegmentedControl` in `@runly/ui` and every consumer of it.

## 1. Root cause

`SegmentedControl` is the shared control behind every reported case (MirAI e IA, Perfil, Empresas, Heredar/Propia/
Desactivada). Two generations of the same defect:

- Original (before 8f0507cf1): options were `nowrap` buttons with an 88px minimum in a wrapping flex row. Long labels
  overprinted each other and left the control; four medium labels wrapped into 3 + 1 (orphan row).
- IQ13 (8f0507cf1, Intelligence Quality session): a grid chosen from label lengths, but switched at the viewport
  breakpoint `sm` (640px). The decision ignored the width the control actually gets, so a modal, a card or a sidebar
  on desktop kept a single row that did not fit, icon labels clipped, and four options became a 2x2 grid. The IQ
  record lists this as an open limitation (§11 of `docs/RUNLY_MIRAI_INTELLIGENCE_QUALITY.md`).

This work reuses the IQ13 entry points (`lib/segmented-layout.js`, its unit test) and replaces the breakpoint logic.

## 2. Components identified

| Component | Semantics | Adaptive behavior | Changed |
|---|---|---|---|
| `SegmentedControl` | single choice, settings and view filters (radiogroup) | this work | yes |
| `Tabs` / `TabsList` | navigation between panels (tablist) | horizontal scroll + sliding indicator, correct for navigation | no |
| `ChipTabs` | navigation with descriptions (tablist) | equal columns up to 4 on phones, scroll beyond | no |
| `RadioGroupField` | form single choice with descriptions | vertical list | no |
| `ChoiceCardGroup` | single choice as cards | grid of cards | no |
| `ToggleFilter`, `ActiveFilterChips`, `FilterBar` | filters | wrap as chips (independent items, wrapping is correct) | no |
| `SelectField` | single choice, long or growing lists | dropdown | no |

No separate Toggle Group exists. `DropdownMenuRadioGroup` / `ContextMenuRadioGroup` live inside menus and are not
affected.

## 3. Consumer inventory

77 `SegmentedControl` usages in 62 files (scan: every `<SegmentedControl` element, its className, size, variant and
literal labels). By area: Home (4), MirAI / IA settings (7), Builder (3), Marketplace (2), Attendance (2), Bookings
(3), Calendar (1), Catalog (5), Contacts (1), Growth (1), Identity receipts (1), Inventory (4), LMS (2), Notifications
(3), POS (4), Purchases (6), Studio (23), Ticketing (1), `@runly/ui` internals (4). Chat, Files, Tasks/Projects and
Canvas do not use it.

Width overrides found: `w-auto` (7, toolbars sized by content), `w-max` (1), `w-full sm:w-auto` (3), fixed widths
(`w-48`, `sm:w-64`, `sm:w-[22rem]`), Studio dense panels `[&_button]:text-xs` / `text-[11px]`, `flex-nowrap` (1).
These shaped the design: a CSS container query (`container-type: inline-size`) collapses any element sized by its
content, so it would have broken 11 consumers.

About 60 other files declare their own `role="radiogroup"` / `role="tablist"` (swatch and color pickers, card
choices, call layout switchers, wizard steps, kiosk keypads). They were not audited one by one; none was reported
and none is a copy of the segmented pill. Candidates to migrate when touched: `calendar/CalendarToolbar.jsx`,
`chat/components/ChatSubviewBar.jsx`, `inventory/components/labels/LabelTemplateBar.jsx`.

## 4. Design decisions

- One mechanism, CSS only. Each option gets `flex-basis: calc((threshold - 100%) * 999)` in a wrapping flex row
  (the "Holy Albatross"): above the threshold the basis clamps to 0 and the options share one row; below it every
  option takes a full line. There is never a partial second row, no JavaScript measurement, no observer, no state.
- The threshold is per instance, estimated from the labels (`segmentedFit`): `chars x 0.44em + 1.1em` per option
  plus gaps, `+1.7em` for node labels (icon + text). It is in em of the option's font, so it follows browser zoom,
  larger text and the dense consumers' `text-xs`.
- It is deliberately a little under the real width, so a control sized by its content (`w-auto` toolbar) keeps its
  natural single row. In the narrow band where it underestimates, a label wraps inside its option at the same size.
- Segment widths are proportional to label length in the row (flex-grow = estimate), so a long label does not wrap
  while a short neighbour has spare room.
- The stacked form is a vertical radio list with the same tokens; for more than 5 options or growing lists the
  documented choice is `SelectField` (a select is not forced automatically: it changes interaction and was not
  needed by any consumer).
- Visual language unchanged (Runly radius identity: `rounded-md`, flat selected fill). Added: hover tint on inactive
  options, `motion-reduce:transition-none`, disabled styling.

## 5. Contract

All previous props keep their meaning. New, optional:

| Prop | Values | Default |
|---|---|---|
| `layout` | `"auto"` (fit), `"row"` (always one row), `"stack"` (always one per line) | `"auto"` |
| `option.disabled` | disables one option | `false` |

No consumer had to change. Clicking still calls `onChange` (also on the active option, as before).

## 6. Accessibility

- `role="radiogroup"` with `role="radio"` / `aria-checked` buttons, now with the WAI-ARIA radio keyboard pattern:
  one tab stop (the checked option, else the first enabled), Arrow keys / Home / End move focus and select, disabled
  options are skipped. Previously every option was a Tab stop with no arrows.
- Focus ring unchanged (`ring-[hsl(var(--ring))]`). Labels are never hidden or truncated; text keeps its size.
- The layout switch is pure CSS: no re-render, no focus change, no value change when the width changes.

## 7. Gallery

`/app/ui-lab` (dev builds only, same pattern as `/app/mirai-lab`): 12 scenarios x 3 frames (full column, modal
`max-w-md`, sidebar `16rem`) plus a `w-auto` toolbar: 2 short, 3, 4 (MirAI Perfil), 6, long sentences (MirAI
Empresas), Heredar/Propia/Desactivada, English labels, icons, a disabled option, dense Studio panel, POS `size="lg"`.
Theme toggle and a container-width slider. `apps/desktop/src/app/ui-lab/harness.html` mounts it without API or login.

## 8. Tests

- Unit: `node --test packages/ui/src/components/__tests__/segmented-layout.test.js` (thresholds, proportional widths,
  node labels, basis per layout). 3/3 pass.
- Layout: `pnpm test:ui:adaptive [--engines=chromium,webkit,firefox] [--shots=<dir>]`. Boots Vite with the desktop
  config on its own port (5391+, never the dev servers), and per engine checks every case at 280, 320, 360, 390, 430,
  768, 1024, 1440, landscape 844x390, a sweep every 6px from 280 to 1440, root font 20px (larger text) at 320/390/768,
  and dark theme: no page overflow, no control wider than its container or the viewport, no clipped label, no option
  outside its control, no overlapping options, font >= 11px, one row or one option per line. Behaviour: selection
  and `aria-checked` survive resizing with zero `onChange` calls; one tab stop; ArrowRight/End/Home select; disabled
  options are skipped; no page errors.
  Verified 2026-12-07: Chromium, WebKit and Firefox (Playwright 1.63), all checks passed.
- Same test against the previous versions (Chromium + WebKit): original component 11 449 failures (overlapping
  labels, overflow, orphan rows, reproducing both reported MirAI cases at 390px); IQ13 3 977, of which 2 345 are not
  its intentional 2x2 grid (clipped icon labels, modal and sidebar frames, larger text).
- Only emulation was used: no physical iPhone or Android device was tested.

Before and after at 390px (WebKit):

| | Before | After |
|---|---|---|
| Perfil (A) | ![](assets/adaptive-controls/before-390-perfil.png) | ![](assets/adaptive-controls/after-390-perfil.png) |
| Empresas (B) | ![](assets/adaptive-controls/before-390-empresas.png) | ![](assets/adaptive-controls/after-390-empresas.png) |

Heredar/Propia/Desactivada (C) fits one row from 280px and stacks only in a sidebar under about 200px.

## 9. Performance

- `SegmentedControl` + `segmented-layout.js`: 879 B min+gzip at HEAD, 1 408 B now (+529 B, mostly the keyboard
  handler). No dependency added.
- Zero observers, effects or state; layout is resolved by the browser in the same pass. One `useRef` and an O(n)
  estimate per render. No CLS: the first paint already has the final layout. Home initial load is unaffected (no new
  code on its path; the gallery is a dev-only lazy route).

## 10. RME3 and external consumers

`@runly/ui` is a runtime external of module bundles (`packages/preview-runtime/src/externals.js`); compiled
modules (for example `apps/api/bundles/custom.compras.js`) import it, so custom modules receive the fix with the web
image, without being rebuilt. The public contract only gained optional props. Documentation updated:
`docs/developers/componentes.md` (new SegmentedControl section, with when to use another component),
`packages/module-compiler/src/developer-docs.json` (regenerated ZIP snapshot), `docs/ai-context/rme3-runtime-capabilities.md`
and the installer devkit snapshot (`infra/installer/devkit-export`, regenerated).

## 11. Affected packages and publication

| Package | Needs publishing | Why |
|---|---|---|
| Web ERP image | yes | ships `@runly/ui` from source; fixes all 77 usages and RME3 modules |
| `@runly/ui` (Hub adoption) | on the next Hub refresh | Hub/plugins read `docs/developers` through the Hub; sync then `node scripts/sync-help-content.mjs` in runly-web and `node scripts/sync-mcp-docs.mjs ../runly-web` in the Hub |
| API image | no | only the devkit snapshot copy changed (installer asset) |
| `@runly/sdk`, validators | no | untouched |

Nothing was pushed, published or deployed.

## 12. Limitations

- The threshold is an estimate from character counts; very wide glyphs (all caps, CJK) may wrap inside an option in
  the band just above the switch point. Nothing overflows; `layout="stack"` is the escape hatch.
- Stacked lists of 6 options are tall on phones; `SelectField` is the better choice there and is left to the screen.
- The local radiogroups listed in section 3 were inventoried, not migrated.
