// Grid columns on phones (<640px) for a set of options, from their count and label lengths: one row when the labels
// are short, a regular 2x2 for four, a single column when any label is long. From 640px they share one row. Labels
// wrap inside their option instead of overflowing it, at the same font size.
export function segmentedLayout(options = []) {
  const labels = options.map((o) => String(typeof o.label === "string" ? o.label : o.value ?? ""));
  const n = labels.length;
  const longest = Math.max(0, ...labels.map((l) => l.length));
  const total = labels.reduce((sum, l) => sum + l.length, 0);
  if (n <= 1) return "grid-cols-1";
  if (longest > 22) return "grid-cols-1 sm:grid-cols-none sm:grid-flow-col sm:auto-cols-fr";
  if (n === 2 || total <= 7 * n) return "grid-flow-col auto-cols-fr";
  if (n === 3 && total <= 30) return "grid-cols-3";
  if (n === 4 || n > 5) return "grid-cols-2 sm:grid-cols-none sm:grid-flow-col sm:auto-cols-fr";
  return "grid-cols-1 sm:grid-cols-none sm:grid-flow-col sm:auto-cols-fr";
}
