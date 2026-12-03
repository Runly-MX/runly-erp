export function virtualWindow(count, columns, rowHeight, top, bottom, overscan = 600) {
  const rows = Math.ceil(count / columns);
  const first = Math.min(rows, Math.max(0, Math.floor((top - overscan) / rowHeight)));
  const last = Math.min(rows, Math.max(first, Math.ceil((bottom + overscan) / rowHeight)));
  return { start: first * columns, end: Math.min(count, last * columns), offset: first * rowHeight, height: rows * rowHeight };
}

