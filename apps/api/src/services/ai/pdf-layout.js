// Reading order for the text of one PDF page. pdfjs hands over fragments in content-stream order, which is not
// reading order (columns interleave, table cells run together). This turns positioned fragments into lines,
// splits two-column prose into column order and rebuilds regular tables. Pure (no pdfjs, no I/O): node --test.
//
// item: { str, x, y, w, h, upright } in page space with y growing downwards; y is the baseline, h the font height.
// -> { text, columns: 1|2, tables: [{ rows: string[][], approximate: true }], rotated: string, chars }

const CELL_GAP = 1.2; // a gap wider than this many font heights separates cells (a word gap is about 0.3)
const WORD_GAP = 0.18;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; };

function buildLines(items) {
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const it of sorted) {
    const line = lines.at(-1);
    if (line && Math.abs(it.y - line.y) <= 0.45 * Math.max(it.h, line.h)) {
      line.items.push(it);
      line.h = Math.max(line.h, it.h);
    } else lines.push({ y: it.y, h: it.h, items: [it] });
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    // Cells: runs of fragments joined by word gaps; a wide gap starts a new cell.
    const cells = [];
    let prev = null;
    for (const it of line.items) {
      const gap = prev ? it.x - (prev.x + prev.w) : 0;
      if (!prev || gap > CELL_GAP * line.h) cells.push({ text: it.str, x: it.x, r: it.x + it.w });
      else {
        const cell = cells.at(-1);
        const glue = gap > WORD_GAP * line.h && !/\s$/.test(cell.text) && !/^\s/.test(it.str) ? ' ' : '';
        cell.text += glue + it.str;
        cell.r = it.x + it.w;
      }
      prev = it;
    }
    for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim();
    line.cells = cells.filter((c) => c.text);
    line.x = line.items[0].x;
    line.r = Math.max(...line.items.map((i) => i.x + i.w));
  }
  return lines.filter((l) => l.cells.length);
}

// A vertical gutter in the middle of the page that almost no line crosses, with prose that fills the columns
// (a two-column table also leaves a gap, but its cells are short and do not reach the gutter).
function findGutter(lines, width) {
  if (lines.length < 8 || !(width > 0)) return null;
  const bin = 2;
  const count = new Array(Math.ceil(width / bin)).fill(0);
  for (const l of lines) for (const c of l.cells) for (let b = Math.floor(c.x / bin); b <= Math.floor(c.r / bin); b += 1) if (b >= 0 && b < count.length) count[b] += 1;
  const lo = Math.floor((width * 0.3) / bin);
  const hi = Math.ceil((width * 0.7) / bin);
  const allowed = Math.max(1, Math.floor(lines.length * 0.12));
  let best = null;
  for (let b = lo; b < hi; b += 1) {
    if (count[b] > allowed) continue;
    let e = b;
    while (e < hi && count[e] <= allowed) e += 1;
    if (!best || e - b > best.e - best.b) best = { b, e };
    b = e;
  }
  if (!best || (best.e - best.b) * bin < 10) return null;
  const x0 = best.b * bin;
  const x1 = best.e * bin;
  const leftEdges = lines.map((l) => Math.max(0, ...l.cells.filter((c) => c.r <= x1).map((c) => c.r))).filter(Boolean);
  const right = lines.filter((l) => l.cells.some((c) => c.x >= x0));
  if (leftEdges.length < 5 || right.length < 5) return null;
  const fill = median(leftEdges);
  if (fill < x0 - width * 0.12) return null; // short cells: a table, not columns
  return { x0, x1 };
}

function rowsAsTables(lines) {
  const tables = [];
  let run = [];
  const flush = () => {
    if (run.length >= 3) {
      const n = median(run.map((l) => l.cells.length));
      const aligned = run.filter((l) => l.cells.length === n);
      if (aligned.length >= Math.ceil(run.length * 0.7)) {
        const starts = Array.from({ length: n }, (_, i) => median(aligned.map((l) => l.cells[i].x)));
        const regular = aligned.filter((l) => l.cells.every((c, i) => Math.abs(c.x - starts[i]) <= Math.max(6, l.h * 0.8)));
        if (regular.length >= Math.ceil(run.length * 0.7)) {
          const table = { rows: run.map((l) => l.cells.map((c) => c.text)), approximate: true };
          for (const l of run) l.table = table;
          tables.push(table);
        }
      }
    }
    run = [];
  };
  for (const l of lines) {
    if (l.cells.length >= 2) run.push(l);
    else flush();
  }
  flush();
  return tables;
}

function emit(lines) {
  const out = [];
  let prev = null;
  let table = null;
  for (const l of lines) {
    if (prev && l.y - prev.y > 1.7 * Math.max(l.h, prev.h) && !(l.table && l.table === prev.table)) out.push('');
    if (l.table) {
      if (l.table !== table) out.push('');
      out.push(l.cells.map((c) => c.text).join(' | '));
    } else {
      if (table) out.push('');
      out.push(l.cells.map((c) => c.text).join('  '));
    }
    table = l.table ?? null;
    prev = l;
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function rotatedText(items) {
  if (!items.length) return '';
  // Sideways text reads along the page's y axis: group by x, read each group by y.
  const cols = [];
  for (const it of [...items].sort((a, b) => a.x - b.x)) {
    const col = cols.at(-1);
    if (col && Math.abs(it.x - col.x) <= 0.6 * Math.max(it.h, 4)) col.items.push(it);
    else cols.push({ x: it.x, items: [it] });
  }
  return cols.map((c) => c.items.sort((a, b) => a.y - b.y).map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

export function layoutPage(items, { width = 0 } = {}) {
  const usable = items.filter((i) => typeof i.str === 'string' && i.str.trim() && Number.isFinite(i.x) && Number.isFinite(i.y));
  const upright = usable.filter((i) => i.upright !== false);
  const rotated = rotatedText(usable.filter((i) => i.upright === false));
  const lines = buildLines(upright);
  const gutter = findGutter(lines, width);
  let ordered = lines;
  if (gutter) {
    // Bands of consecutive lines that stay on one side of the gutter are read left column then right column;
    // a line that crosses it (a title, a full-width figure caption) ends the band and is read in place.
    ordered = [];
    let left = [];
    let right = [];
    const close = () => { ordered.push(...left, ...right); left = []; right = []; };
    for (const l of lines) {
      const crosses = l.cells.some((c) => c.x < gutter.x0 && c.r > gutter.x1);
      if (crosses) { close(); ordered.push(l); continue; }
      const L = l.cells.filter((c) => c.r <= gutter.x1);
      const R = l.cells.filter((c) => c.x >= gutter.x0);
      if (L.length) left.push({ ...l, cells: L, r: Math.max(...L.map((c) => c.r)) });
      if (R.length) right.push({ ...l, cells: R, x: Math.min(...R.map((c) => c.x)) });
    }
    close();
  }
  const tables = gutter ? [] : rowsAsTables(ordered);
  const text = [emit(ordered), rotated && `[Texto girado]\n${rotated}`].filter(Boolean).join('\n\n');
  return { text, columns: gutter ? 2 : 1, tables, rotated, chars: text.replace(/\s/g, '').length };
}

// Quality of one page's extraction: 'ok' | 'low' (few characters: probably a scan or a figure) | 'empty'.
export function pageStatus(chars) {
  return chars === 0 ? 'empty' : chars < 30 ? 'low' : 'ok';
}

// 'digital' | 'scanned' | 'mixed' from the page statuses; text that is missing is never invented.
export function documentKind(statuses) {
  const weak = statuses.filter((s) => s !== 'ok').length;
  return weak === 0 ? 'digital' : weak === statuses.length ? 'scanned' : 'mixed';
}
