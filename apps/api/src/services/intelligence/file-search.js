import { supportedFile } from '../content-intelligence/policy.js';
import { findEvidence } from './matching.js';
import { evidenceQuality } from './evidence-quality.js';

const signature = f => JSON.stringify([f.id, f.contentRevision, f.updatedAt, f.folderId, f.mimeType]);
const jobSignature = rows => JSON.stringify(rows.map(j => [j.fileId, j.state, j.published]));
const changed = () => { throw Object.assign(new Error('Las fuentes o sus permisos cambiaron. Repite el análisis.'), { code: 'source_changed', status: 409 }); };
export function createFileSearch({ prisma, discovery, content }) {
  async function jobs(ids) {
    if (!ids.length) return [];
    return prisma.$queryRaw`SELECT j.file_id::text AS "fileId",j.state,j.published_at::text AS published
      FROM runly_content.job j JOIN file_asset f ON f.id=j.file_id
      WHERE j.file_id=ANY(${ids}::uuid[]) AND j.company_id=f.entity_id AND j.revision=f.content_revision AND j.object_key=f.object_key ORDER BY j.file_id`;
  }
  async function capture(ctx, scope, searchIn = 'content', after = null) {
    const filter = await discovery.where(ctx, scope);
    if (scope.evidenceClass === 'image') filter.AND.push({ mimeType: { startsWith: 'image/' } }, { mimeType: { not: 'image/svg+xml' } });
    if (scope.evidenceClass === 'document') filter.AND.push({ NOT: { mimeType: { startsWith: 'image/' } } });
    if (after) filter.AND.push({ id: { gt: after } });
    const candidates = await prisma.fileAsset.findMany({ where: filter, orderBy: { id: 'asc' }, take: 1001 });
    const limited = candidates.length > 1000;
    let files = candidates.slice(0, 1000), ids = files.map(f => f.id);
    let states = await jobs(ids);
    const cohortJobs = states;
    const byId = new Map(states.map(j => [j.fileId, j]));
    const enabled = (await content.effective(ctx.scope.companyId)).searchEnabled;
    const stateOf = f => !enabled ? 'disabled' : byId.get(f.id)?.state ?? (supportedFile(f) ? 'unprocessed' : 'unsupported');
    if (scope.states?.length) {
      files = files.filter(f => scope.states.includes(stateOf(f))); ids = files.map(f => f.id);
      const selected = new Set(ids); states = states.filter(j => selected.has(j.fileId));
    }
    const raw = enabled && searchIn !== 'metadata' && ids.length ? await prisma.$queryRaw`SELECT * FROM (
      SELECT j.file_id::text AS "fileId",p.unit,p.reference,p.source,p.text,p.codes,
        sum(octet_length(p.text)+octet_length(p.codes::text)) OVER (ORDER BY j.file_id,p.unit) AS bytes,
        (count(*) OVER ())::int AS "allPages"
      FROM runly_content.page p JOIN runly_content.job j ON j.id=p.job_id JOIN file_asset f ON f.id=j.file_id
      WHERE j.file_id=ANY(${ids}::uuid[]) AND j.company_id=f.entity_id AND j.revision=f.content_revision AND j.object_key=f.object_key AND j.published_at IS NOT NULL
    ) q WHERE bytes<=2097152 ORDER BY "fileId",unit LIMIT 10000` : [];
    const byFile = new Map(files.map(f => [f.id, f]));
    const pages = raw.map(p => ({ fileId: p.fileId, unit: p.unit, reference: p.reference, source: p.source, text: p.text, codes: p.codes,
      mimeType: byFile.get(p.fileId).mimeType, name: byFile.get(p.fileId).originalName, revision: byFile.get(p.fileId).contentRevision,
      sha256: /^[a-f0-9]{64}$/i.test(byFile.get(p.fileId).checksum ?? '') ? byFile.get(p.fileId).checksum : null,
      link: `/app/m/runly.files?fileId=${p.fileId}` }));
    let metadataLimited = false, metadataBytes = 0;
    if (searchIn !== 'content') for (const f of files) {
      const values = [['name', f.originalName], ['tags', Array.isArray(f.metadata?.tags) ? f.metadata.tags.filter(v => typeof v === 'string').join(' ') : ''],
        ...Object.entries(f.metadata?.properties ?? {}).filter(([k, v]) => !/password|secret|token|api.?key/i.test(k) && ['string', 'number', 'boolean'].includes(typeof v)).slice(0, 32)];
      for (const [field, value] of values) {
        const text = String(value ?? ''); metadataBytes += Buffer.byteLength(text);
        if (metadataBytes > 2097152) { metadataLimited = true; break; }
        pages.push({ fileId: f.id, source: 'metadata', field, text, unit: null, reference: field, name: f.originalName, mimeType: f.mimeType,
          revision: f.contentRevision, link: `/app/m/runly.files?fileId=${f.id}` });
      }
    }
    const counts = {};
    for (const f of files) {
      const state = stateOf(f);
      counts[state] = (counts[state] ?? 0) + 1;
    }
    // If a first page itself exceeds budget, raw is empty: compare against jobs
    // with published results too, so emptiness never falsely proves exhaustion.
    const publishedFiles = states.filter(j => j.published && !['empty'].includes(j.state)).length;
    const truncated = searchIn !== 'metadata' && (raw.length ? raw[0].allPages > raw.length : publishedFiles > 0);
    const reasons = [...(limited ? ['SCOPE_LIMIT'] : []), ...(after ? ['SCOPE_CONTINUATION'] : []), ...(metadataLimited ? ['METADATA_BUDGET'] : []), ...(truncated ? ['CONTENT_BUDGET'] : []), ...(!enabled && searchIn !== 'metadata' ? ['INDEX_DISABLED'] : []),
      ...(scope.states?.length && searchIn !== 'metadata' ? ['PROCESSING_STATE_FILTER'] : []),
      ...(searchIn !== 'metadata' && files.some(f => !['done', 'empty'].includes(byId.get(f.id)?.state)) ? ['PROCESSING_INCOMPLETE'] : [])];
    return { scope, searchIn, after, nextAfter: limited ? candidates[999].id : null, capturedAt: new Date().toISOString(), cohort: candidates.map(signature), cohortIds: candidates.slice(0, 1000).map(f => f.id), cohortJobs,
      policyEnabled: enabled, files: files.map(f => ({ id: f.id, signature: signature(f), revision: f.contentRevision,
      sha256: /^[a-f0-9]{64}$/i.test(f.checksum ?? '') ? f.checksum : null })), jobs: states, pages,
      coverage: { authorizedFilesEnumerated: files.length, examinedRecords: files.length, states: counts, exhaustive: reasons.length === 0, reasons, consistency: 'captured-current-revisions' } };
  }
  async function revalidate(ctx, snapshot) {
    const where = await discovery.where(ctx, snapshot.scope);
    if (snapshot.after) where.AND.push({ id: { gt: snapshot.after } });
    const rows = await prisma.fileAsset.findMany({ where, orderBy: { id: 'asc' }, take: 1001 });
    if (JSON.stringify(rows.map(signature)) !== JSON.stringify(snapshot.cohort)) changed();
    if (snapshot.searchIn !== 'metadata' || snapshot.scope.states?.length) {
      const current = await jobs(snapshot.cohortIds);
      if (jobSignature(current) !== jobSignature(snapshot.cohortJobs)) changed();
      if ((await content.effective(ctx.scope.companyId)).searchEnabled !== snapshot.policyEnabled) changed();
    }
  }
  async function search(ctx, input, terms, after = null) {
    if (input.match !== 'exact' && terms.length > 50) throw Object.assign(new Error('Búsqueda parcial/frase/texto admite hasta 50 términos por lote.'), { status: 422, code: 'term_limit' });
    const snapshot = await capture(ctx, input.scope, input.searchIn, after);
    snapshot.channels = input.contentSources;
    const pages = snapshot.pages.filter(p => p.source === 'metadata' || input.contentSources.includes(p.source) || input.contentSources.includes('codes') && p.codes?.length).map(p => ({ ...p,
      text: p.source === 'metadata' || input.contentSources.includes(p.source) ? p.text : '', codes: input.contentSources.includes('codes') ? p.codes : [] }));
    const matches = findEvidence(terms, pages, input);
    if (input.combine === 'AND') {
      let common = null;
      for (const r of matches.results) {
        const ids = new Set(r.matches.map(m => m.fileId));
        common = common === null ? ids : new Set([...common].filter(id => ids.has(id)));
      }
      for (const r of matches.results) r.matches = r.matches.filter(m => common?.has(m.fileId));
    }
    if (matches.limited) { snapshot.coverage.exhaustive = false; snapshot.coverage.reasons.push('MATCH_LIMIT'); }
    const rows = matches.results.map(r => ({ ...r, evidenceQuality: evidenceQuality(r.matches, snapshot.coverage), status: r.matches.some(m => ['exact', 'normalized_exact'].includes(m.matchType)) ? 'found'
      : r.matches.length ? 'possible_match' : snapshot.coverage.exhaustive ? 'no_match_in_processed_sources' : 'unverifiable' }));
    if (input.order === 'value') rows.sort((a, b) => a.value < b.value ? -1 : a.value > b.value ? 1 : 0);
    if (input.order === 'matches') rows.sort((a, b) => b.matches.length - a.matches.length || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
    await revalidate(ctx, snapshot);
    delete snapshot.pages;
    return { snapshot, rows, continuation: { more: Boolean(snapshot.nextAfter), nextAfter: snapshot.nextAfter, consistency: 'live-keyset-current-authorization' }, coverage: { ...snapshot.coverage, resultsAvailable: rows.length }, duplicates: duplicateFiles(snapshot.files), terms: terms.length,
      summary: Object.fromEntries(['found', 'possible_match', 'no_match_in_processed_sources', 'unverifiable'].map(s => [s, rows.filter(r => r.status === s).length])), algorithmVersion: 'literal-index-1' };
  }
  return { capture, search, revalidate };
}
function duplicateFiles(files) {
  const groups = new Map();
  for (const f of files) if (f.sha256) { if (!groups.has(f.sha256)) groups.set(f.sha256, []); groups.get(f.sha256).push(f.id); }
  return [...groups.values()].filter(ids => ids.length > 1).map(fileIds => ({ fileIds, kind: 'binary-sha256' }));
}
