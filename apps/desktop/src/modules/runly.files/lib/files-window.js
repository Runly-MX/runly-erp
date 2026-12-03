export function filesWindow(count, columns, rowHeight, top, bottom, overscan = 600) {
  const rows = Math.ceil(count / columns);
  const first = Math.min(rows, Math.max(0, Math.floor((top - overscan) / rowHeight)));
  const last = Math.min(rows, Math.max(first, Math.ceil((bottom + overscan) / rowHeight)));
  return { start: first * columns, end: Math.min(count, last * columns), offset: first * rowHeight, height: rows * rowHeight };
}

// Geometry covers unmounted items too, so scrolling a marquee retains its range.
export function filesInArea(items, columns, rowHeight, width, area, padding = 4, gap = 0) {
  const cellWidth = (width - (columns - 1) * gap) / columns;
  const firstRow = Math.max(0, Math.floor((area.top - padding) / rowHeight));
  const lastRow = Math.min(Math.ceil(items.length / columns), Math.ceil((area.top + area.height - padding) / rowHeight));
  const hits = [];
  for (let row = firstRow; row < lastRow; row++) {
    for (let col = 0; col < columns; col++) {
      const item = items[row * columns + col];
      const left = padding + col * (cellWidth + gap);
      const top = padding + row * rowHeight;
      if (item && left < area.left + area.width && left + cellWidth > area.left && top < area.top + area.height && top + rowHeight - gap > area.top) hits.push(item.id);
    }
  }
  return hits;
}
