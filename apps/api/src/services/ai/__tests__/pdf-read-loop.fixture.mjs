// Child process of pdf-worker-stability.test.js: reads the same PDF many times through the real worker and reports memory.
import { readDocument } from '../attachment-reader.js';
import { twoColumns } from './pdf-corpus.js';

const reads = Number(process.argv[2] ?? 60);
const buf = await twoColumns();
for (let i = 0; i < reads; i += 1) await readDocument(buf, 'pdf', { maxPages: 5 });
console.log(`RSS_MB=${Math.round(process.memoryUsage().rss / 1048576)}`);
