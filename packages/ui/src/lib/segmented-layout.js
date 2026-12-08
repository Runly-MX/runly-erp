// Sizing helpers for SegmentedControl (docs/RUNLY_UI_ADAPTIVE_CONTROLS.md).
// The fit decision itself is measured in the DOM (real fonts, icons, consumer text-xs overrides); the estimate below
// only weights segment widths in layout="row", where the labels may be wider than the control.
const CHAR_EM = 0.44; // average glyph advance of text-sm medium, Latin text with spaces
const PAD_EM = 1.1; // horizontal padding of an option (px-2 at 14px is 1.14em)
const GAP_EM = 0.28; // gap-1 between options at 14px
const FALLBACK_CHARS = 6; // non-text labels (icons, nodes) without a text value
const NODE_EM = 1.7; // a node label is usually an icon plus its text: 16px icon and its gap

const isText = (label) => typeof label === "string" || typeof label === "number";

export function optionText(option) {
  if (isText(option?.label)) return String(option.label);
  return typeof option?.value === "string" ? option.value : "";
}

export function segmentedFit(options = []) {
  const widths = options.map((o) => (optionText(o).length || FALLBACK_CHARS) * CHAR_EM + PAD_EM + (isText(o.label) && !o.icon ? 0 : NODE_EM));
  const rowEm = widths.reduce((sum, w) => sum + w, 0) + GAP_EM * Math.max(0, options.length - 1);
  return { rowEm: Math.round(rowEm * 100) / 100, grow: widths.map((w) => Math.round(w * 100) / 100) };
}

// Presentation for a layout and a measured fit. "auto" keeps every option visible while they fit in one row and
// collapses to a dropdown otherwise; "scroll" (navigation, view switches, filters) never collapses.
export function segmentedPresentation(layout, fits) {
  if (layout === "auto") return fits ? "segmented" : "dropdown";
  if (layout === "row" || layout === "scroll") return "segmented";
  return layout === "stack" || layout === "dropdown" ? layout : fits ? "segmented" : "dropdown";
}

// One ResizeObserver shared by every SegmentedControl on the page (a screen can hold dozens of them).
let observer = null;
const callbacks = new Map();
export function observeWidth(element, callback) {
  if (typeof ResizeObserver === "undefined" || !element) return () => {};
  observer ??= new ResizeObserver((entries) => entries.forEach((entry) => callbacks.get(entry.target)?.()));
  callbacks.set(element, callback);
  observer.observe(element);
  return () => { observer.unobserve(element); callbacks.delete(element); };
}
