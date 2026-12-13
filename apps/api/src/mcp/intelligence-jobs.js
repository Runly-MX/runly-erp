import { createHash } from 'node:crypto';
import { createFileSearch } from '../services/intelligence/file-search.js';
import { reconcileRows } from '../services/intelligence/reconcile.js';
import { insist } from './config.js';
import { EVIDENCE_POLICY, evidenceQuality } from '../services/intelligence/evidence-quality.js';

export const pageRows = (rows, offset, limit) => {
  const items = []; let bytes = 0;
  for (const row of rows.slice(offset, offset + limit)) {
    const size = Buffer.byteLength(JSON.stringify(row));
    insist(size < 32000, 'row_too_large', 'La fila supera el presupuesto; consulta la fuente por tramos.', 413);
    if (bytes + size > 32000) break;
    items.push(row); bytes += size;
  }
  return { items, nextOffset: offset + items.length < rows.length ? offset + items.length : null, total: rows.length };
};
const escapeCsv = value => {
  let s = typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
  if (/^[\s]*[=+@-]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

export function createIntelligenceJobs({ prisma, store, discovery, content, load, context }) {
  const search = createFileSearch({ prisma, discovery, content });
  const operations = new Set(['source_rows', 'search_start', 'reconcile_start', 'result_status', 'result_read', 'result_export', 'result_release']);
  async function get(ctx, resultId, depth = 0) {
    insist(depth <= 4, 'dependency_limit', 'Demasiadas dependencias de resultado.');
    const cached = ctx.loadedResults.get(resultId);
    if (cached?.expiresAt > new Date()) return cached;
    const row = await store.get(ctx.scope, resultId);
    insist(row.payload.kind === 'result', 'not_found', 'Resultado no disponible.', 404);
    for (const id of row.payload.dependencies ?? []) await load(ctx, id);
    for (const id of row.payload.parentResults ?? []) await get(ctx, id, depth + 1);
    if (row.payload.data.snapshot) await search.revalidate(ctx, row.payload.data.snapshot);
    ctx.loadedResults.set(resultId, row);
    return row;
  }
  const resultSummary = (resultId, data) => ({ resultId, state: 'done', coverage: data.coverage, evidencePolicy: EVIDENCE_POLICY, continuation: data.continuation ? { resultId, more: data.continuation.more, consistency: data.continuation.consistency } : undefined, summary: data.summary ?? { terms: data.terms, resultsAvailable: data.rows.length }, batch: data.batch,
    duplicateFiles: data.duplicates instanceof Array ? data.duplicates : undefined, untrusted: true, retainedMinutes: 45 });
  async function save(ctx, data, dependencies, parentResults = []) {
    const fresh = await context(ctx.auth, ctx.scope.companyId, { fresh: true });
    for (const id of dependencies) await load(fresh, id);
    for (const id of parentResults) await get(fresh, id);
    if (data.snapshot) await search.revalidate(fresh, data.snapshot);
    const resultId = await store.put(ctx.scope, { kind: 'result', data, dependencies, parentResults });
    await prisma.auditLog.create({ data: { companyId: ctx.scope.companyId, actorId: ctx.a.actorProfileId, moduleKey: 'runly.files', action: 'intelligence.result',
      metadata: { results: data.rows.length, exhaustive: data.coverage.exhaustive } } });
    return resultSummary(resultId, data);
  }
  async function run(op, input, ctx) {
    if (op === 'source_rows') {
      const document = { state: 'done', rows: input.rows.map((values, row) => ({ values, rawValues: values, classification: 'original', provenance: { row: row + 1 } })) };
      const sourceId = await store.put(ctx.scope, { name: 'Lista proporcionada', format: 'structured', mimeType: 'application/json', sizeBytes: Buffer.byteLength(JSON.stringify(input.rows)), document });
      return { operation: op, result: { sourceId, state: 'done', totalRows: input.rows.length } };
    }
    if (op === 'search_start') {
      const dependencies = input.termsSourceId ? [input.termsSourceId] : [];
      const source = input.termsSourceId ? await load(ctx, input.termsSourceId) : null;
      const allTerms = input.terms ?? source?.document.rows?.map(r => r.values[input.termField]);
      const terms = allTerms?.slice(input.termsOffset, input.termsOffset + input.termsLimit);
      insist(terms?.length && terms.length <= 10000 && terms.every(t => typeof t === 'string' && t.length > 0 && t.length <= 255), 'invalid_terms', 'Declara términos o una fuente estructurada válida.');
      const { continuationResultId, ...binding } = input;
      const fingerprint = createHash('sha256').update(JSON.stringify({ binding, terms })).digest('hex');
      let after = null;
      if (continuationResultId) {
        const previous = (await get(ctx, continuationResultId)).payload.data;
        insist(previous.searchFingerprint === fingerprint && previous.continuation?.more && previous.continuation.nextAfter,
          'invalid_continuation', 'La continuaci?n debe conservar t?rminos, filtros y opciones de la b?squeda.');
        after = previous.continuation.nextAfter;
      }
      const data = await search.search(ctx, input, terms, after);
      data.searchFingerprint = fingerprint;
      data.batch = { termsOffset: input.termsOffset, termsTotal: allTerms.length,
        nextTermsOffset: input.termsOffset + terms.length < allTerms.length ? input.termsOffset + terms.length : null };
      if (input.termsOffset > 0 || data.batch.nextTermsOffset !== null) { data.coverage.exhaustive = false; data.coverage.reasons.push('TERMS_BATCH'); }
      if (source && !['done', 'empty'].includes(source.document.state)) { data.coverage.exhaustive = false; data.coverage.reasons.push('INPUT_INCOMPLETE'); }
      return { operation: op, result: await save(ctx, data, dependencies) };
    }
    if (op === 'reconcile_start') {
      const expected = await load(ctx, input.expectedSourceId), observed = await load(ctx, input.observedSourceId);
      insist(expected.document.rows && observed.document.rows, 'invalid_sources', 'Extrae filas estructuradas antes de conciliar.');
      const expectedRows = expected.document.rows.slice(input.expectedOffset, input.expectedOffset + input.expectedLimit);
      const data = reconcileRows(expectedRows, observed.document.rows, input);
      data.batch = { expectedOffset: input.expectedOffset, expectedTotal: expected.document.rows.length,
        nextExpectedOffset: input.expectedOffset + expectedRows.length < expected.document.rows.length ? input.expectedOffset + expectedRows.length : null };
      const partialBatch = data.batch.nextExpectedOffset !== null || input.expectedOffset > 0;
      if (partialBatch) { data.extras = []; data.summary.unexpected = null; }
      for (const row of data.rows) row.index += input.expectedOffset;
      data.coverage = { exhaustive: [expected, observed].every(s => ['done', 'empty'].includes(s.document.state)), reasons: [] };
      if (!data.coverage.exhaustive) {
        data.coverage.reasons.push('INPUT_INCOMPLETE');
        for (const row of data.rows) if (row.status === 'missing') row.status = 'unverifiable';
        data.summary.unverifiable = data.summary.missing; data.summary.missing = 0;
      }
      if (partialBatch) { data.coverage.exhaustive = false; data.coverage.reasons.push('EXPECTED_BATCH'); }
      const parents = [];
      if (input.requiredEvidence !== 'none') insist(input.evidenceResultId, 'evidence_required', 'Selecciona un resultado de evidencia.');
      if (input.evidenceResultId) {
        const evidence = (await get(ctx, input.evidenceResultId)).payload.data;
        insist(evidence.snapshot, 'invalid_evidence', 'Selecciona un resultado de búsqueda documental.');
        insist(input.requiredEvidence === 'none' || evidence.snapshot.scope.evidenceClass === input.requiredEvidence, 'evidence_class_mismatch', 'La búsqueda no restringió la clase de evidencia solicitada.');
        insist(input.requiredEvidence === 'none' || evidence.snapshot.searchIn !== 'metadata', 'evidence_class_mismatch', 'Metadatos no sustituyen contenido reconocido.');
        if (input.requiredEvidence === 'image') insist(['ocr', 'codes'].every(s => evidence.snapshot.channels?.includes(s)), 'evidence_class_mismatch', 'La evidencia de imagen debe consultar OCR y códigos.');
        const byKey = new Map(evidence.rows.map(r => [r.value, r]));
        for (const row of data.rows) {
          const value = row.values[input.evidenceField ?? input.keys[0].expected], found = byKey.get(value);
          row.evidence = (found?.matches ?? []).filter(m => input.requiredEvidence === 'none' || m.source !== 'metadata');
          row.evidenceQuality = evidenceQuality(row.evidence, evidence.coverage);
          row.evidenceStatus = row.evidence.some(m => ['exact', 'normalized_exact'].includes(m.matchType)) ? 'found'
            : row.evidence.length ? 'possible_match' : !found || !evidence.coverage.exhaustive ? 'unverifiable' : 'no_match_in_processed_sources';
        }
        data.coverage.evidence = evidence.coverage;
        data.coverage.exhaustive &&= evidence.coverage.exhaustive;
        if (!evidence.coverage.exhaustive) data.coverage.reasons.push('EVIDENCE_INCOMPLETE');
        data.summary.evidence = Object.fromEntries(['found', 'possible_match', 'unverifiable', 'no_match_in_processed_sources'].map(s => [s, data.rows.filter(r => r.evidenceStatus === s).length]));
        parents.push(input.evidenceResultId);
      }
      return { operation: op, result: await save(ctx, data, [input.expectedSourceId, input.observedSourceId], parents) };
    }
    if (op === 'result_release') {
      const row = await store.get(ctx.scope, input.resultId);
      insist(row.payload.kind === 'result', 'not_found', 'Resultado no disponible.', 404);
      await store.remove(ctx.scope, input.resultId);
      return { operation: op, result: { released: true } };
    }
    // Stored reports are immutable. Validate their dependency graph once with
    // a fresh authorization snapshot immediately before delivery, rather than
    // doing the same traversal twice for every retained page.
    // Runtime creates a fresh, uncached authorization context for these read operations.
    const row = await get(ctx, input.resultId), data = row.payload.data;
    const result = { ...resultSummary(input.resultId, data), expiresAt: row.expiresAt };
    if (op !== 'result_status' && input.view !== 'summary') {
      const duplicates = Array.isArray(data.duplicates) ? data.duplicates : [...(data.duplicates?.expected ?? []).map(d => ({ ...d, side: 'expected' })), ...(data.duplicates?.observed ?? []).map(d => ({ ...d, side: 'observed' }))];
      let rows = input.section === 'extras' ? data.extras ?? [] : input.section === 'duplicates' ? duplicates : data.rows;
      if (input.view === 'differences') rows = rows.filter(r => !['exact', 'normalized_exact'].includes(r.status) || r.evidenceStatus && r.evidenceStatus !== 'found');
      if (input.view === 'evidence') rows = rows.map(r => ({ index: r.index, key: r.key ?? r.value, status: r.status, evidenceStatus: r.evidenceStatus, evidenceQuality: r.evidenceQuality,
        references: (r.evidence ?? r.matches ?? []).map(({ fileId, unit, reference, source, link, matchType, validation }) => ({ fileId, unit, reference, source, link, matchType, validation })) }));
      const paged = pageRows(rows, input.offset, input.limit);
      result.coverage = { ...data.coverage, resultsAvailable: rows.length, resultsReturned: paged.items.length, paginationPending: paged.nextOffset !== null };
      if (op === 'result_export') {
        result.format = input.format;
        result.content = input.format === 'json' ? JSON.stringify(paged.items) : paged.items.map((r, i) => [input.offset + i, r.status ?? '', JSON.stringify(r)].map(escapeCsv).join(',')).join('\r\n');
        result.header = input.format === 'csv' && input.offset === 0 ? 'index,status,data' : null;
      } else result.items = paged.items;
      result.nextOffset = paged.nextOffset;
    }
    return { operation: op, result };
  }
  return { operations, run };
}
