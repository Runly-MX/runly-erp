// Usage: node scripts/mirai-mi00/private-pdf.mjs <private-file.pdf>
// Never writes originals, identifiers, fiscal data or extracted text to disk/stdout.
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { inspectAttachment } from '../../apps/api/src/services/home-query/attachments.js';
const path = process.argv[2];
if (!path) throw new Error('Pass a private PDF path as the only argument.');
const started = performance.now();
try {
  const out = await inspectAttachment({ buffer: await readFile(path), name: 'private-reference.pdf' });
  console.log(JSON.stringify({ layer: 'Home inspectAttachment, real PDF worker; no authenticated HTTP/UI/OCR/provider',
    elapsedMs: Math.round(performance.now()-started), kind: out.kind, docKind: out.docKind,
    pages: out.pageCount, pagesRead: out.pagesRead, truncated: out.truncated, textCharacters: out.text.length,
    identifierCandidates: out.identifiers.length, candidateDeltaFromReferenceSerialCount: out.identifiers.length - 165,
    reconstructedTables: out.pages?.reduce((n,p) => n + (p.tables?.length ?? 0),0),
    pageMetrics: out.pages?.map(p => ({ page: p.page, status: p.status, characters: p.text.length, tables: p.tables?.length ?? 0 })),
    referenceGroundTruth: 'User-supplied 165 unique serials; precision/recall require independent private annotation, not inferred from count.' }, null, 2));
} catch { console.error('Private reference extraction failed; no document details emitted.'); process.exitCode = 1; }
