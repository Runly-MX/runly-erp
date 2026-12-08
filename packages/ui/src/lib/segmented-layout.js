// Fit of a SegmentedControl's options, estimated from their labels in em of the option's own font size (so it follows
// browser zoom, text-size settings and dense consumers' text-xs overrides). The control shares one row while its inner
// width is at least `rowEm`, and stacks one option per line below it (never an orphan second row). The estimate is
// deliberately a little under the real width: a control sized by its content (w-auto in a toolbar) must not stack at
// its own natural width; in the small band where it underestimates, a label wraps inside its option instead.
const CHAR_EM = 0.44; // average glyph advance of text-sm medium, Latin text with spaces (measured in Chromium/WebKit/Firefox)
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
  const widths = options.map((o) => (optionText(o).length || FALLBACK_CHARS) * CHAR_EM + PAD_EM + (isText(o.label) ? 0 : NODE_EM));
  const rowEm = widths.reduce((sum, w) => sum + w, 0) + GAP_EM * Math.max(0, options.length - 1);
  return { rowEm: Math.round(rowEm * 100) / 100, grow: widths.map((w) => Math.round(w * 100) / 100) };
}

// flex-basis per layout: "row" always shares one row, "stack" always one option per line, "auto" switches at rowEm
// (Holy Albatross: the calc is hugely negative, clamped to 0, above the threshold and hugely positive below it).
export function segmentedBasis(layout, rowEm) {
  if (layout === "row") return "0%";
  if (layout === "stack") return "100%";
  return `calc((${rowEm}em - 100%) * 999)`;
}
