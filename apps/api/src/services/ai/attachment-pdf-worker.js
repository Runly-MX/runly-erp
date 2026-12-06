import { parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { loadPdfjsTextOnly } from '../../lib/pdfjs-text-only.js';
import { documentKind, layoutPage, pageStatus } from './pdf-layout.js';

const { getDocument, Util } = await loadPdfjsTextOnly();

// Parse untrusted PDFs away from the API event loop. workerData: { buffer, maxPages, maxChars }.
// Replies { pages: [{ page, text, chars, status, columns, tables, rotated }], totalPages, pagesRead, truncated, docKind }
// where pages are in reading order (see pdf-layout.js). Limits are explicit and reported, never silent.
const { buffer, maxPages = 20, maxChars = 12000 } = workerData;
const pdfRoot = fileURLToPath(new URL('./', import.meta.resolve('pdfjs-dist/package.json'))).replaceAll('\\', '/');
const task = getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, useWasm: false,
  standardFontDataUrl: `${pdfRoot}standard_fonts/`, cMapUrl: `${pdfRoot}cmaps/`, cMapPacked: true });
try {
  const pdf = await task.promise;
  const pages = [];
  let chars = 0;
  let truncated = pdf.numPages > maxPages;
  for (let n = 1; n <= Math.min(pdf.numPages, maxPages); n += 1) {
    const page = await pdf.getPage(n);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items = [];
    for (const it of content.items) {
      if (typeof it.str !== 'string') continue;
      const t = Util.transform(viewport.transform, it.transform);
      items.push({ str: it.str, x: t[4], y: t[5], w: it.width, h: Math.hypot(t[2], t[3]) || it.height || 1, upright: Math.abs(Math.atan2(t[1], t[0])) < 0.2 });
    }
    const out = layoutPage(items, { width: viewport.width });
    pages.push({ page: n, text: out.text, chars: out.chars, status: pageStatus(out.chars), columns: out.columns, tables: out.tables, rotated: Boolean(out.rotated) });
    page.cleanup();
    chars += out.text.length;
    if (chars > maxChars) { truncated = n < pdf.numPages; break; }
  }
  parentPort.postMessage({ pages, totalPages: pdf.numPages, pagesRead: pages.length, truncated, docKind: documentKind(pages.map((p) => p.status)) });
} catch { parentPort.postMessage({ error: true }); }
finally { await task.destroy(); }
