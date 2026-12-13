import { insist } from './config.js';
import { fingerprint } from './domain-runtime.js';

// Extraction is data, never authority. The trusted caller resolves sources under
// live ACL/revisions and supplies the registered domain operation, not table names.
export async function prepareFromDocuments({ operation, cells, sourceIds, resolveSource, context }) {
  insist(context.can(operation.permission) && context.mcpScopes.includes(operation.scope), 'permission_denied', 'Operación no autorizada.', 403);
  insist(sourceIds.length > 0 && sourceIds.length <= 5 && cells.length <= 100, 'document_limit', 'Acota las fuentes y filas.');
  const sources = new Map();
  for (const id of sourceIds) sources.set(id, await resolveSource(id));
  const input = {}, provenance = [], reviewReasons = [];
  for (const cell of cells) {
    insist(Object.hasOwn(operation.fields, cell.field) && !Object.hasOwn(input, cell.field), 'invalid_field', 'Campo no declarado o duplicado.');
    const source = sources.get(cell.sourceId);
    insist(source && ['extracted', 'inferred', 'confirmed'].includes(cell.origin), 'invalid_source', 'Fuente o procedencia no disponible.');
    // A document cannot mark its own inference or approximate match confirmed.
    const confirmed = cell.origin === 'confirmed' && context.confirmedCells?.has(fingerprint(cell));
    const row = source.document?.rows?.[cell.row];
    const originals = row?.rawValues ?? row?.values;
    const extracted = cell.origin === 'extracted' && originals && Object.hasOwn(originals, cell.sourceField) && originals[cell.sourceField] === cell.value;
    if ((!extracted || cell.matchType === 'approximate' || source.state !== 'done') && !confirmed) reviewReasons.push({ field: cell.field, reason: cell.matchType === 'approximate' ? 'APPROXIMATE_IDENTIFIER' : 'HUMAN_REVIEW_REQUIRED' });
    input[cell.field] = cell.value;
    provenance.push({ field: cell.field, sourceId: cell.sourceId, revision: source.revision, sha256: source.sha256, row: cell.row ?? null, sourceField: cell.sourceField ?? null, unit: cell.unit ?? null, origin: confirmed ? 'confirmed' : extracted ? 'extracted' : 'inferred', matchType: cell.matchType ?? null, untrusted: true });
  }
  const parsed = operation.inputSchema.parse(input);
  const prepared = await operation.prepare(parsed, context);
  return { prepared, provenance, fingerprint: fingerprint({ prepared, provenance }), reviewReasons, executable: reviewReasons.length === 0, approvalPolicy: 'web-session-explicit', effects: operation.effects };
}
