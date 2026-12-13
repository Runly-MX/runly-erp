import { createIntelligenceStore } from './store.js';
import { recordBinding } from './native-selections.js';
import { contentFingerprint as hash, requireIntelligence as check } from './canonical.js';

const pathParts = path => { check(typeof path === 'string' && /^[a-zA-Z0-9_.]*$/.test(path) && path.split('.').length <= 6 && !path.split('.').some(k => ['__proto__', 'constructor', 'prototype'].includes(k)), 'invalid_path', 'Ruta de registros no válida.'); return path ? path.split('.') : []; };
// Existing domain queries own row/field authorization and their server filters.
// This bridge snapshots their bounded, authorized output for the same source
// and reconciliation lifecycle. It never manufactures arbitrary table queries.
export function createServiceSources({ prisma, readQuery }) {
  const store = createIntelligenceStore(prisma);
  async function snapshot(ctx, input) {
    const result = await readQuery(ctx, input), parts = pathParts(input.recordsPath); let records = result.data;
    for (const k of parts) { check(records && Object.hasOwn(records, k), 'invalid_path', 'La respuesta no contiene esos registros.'); records = records[k]; }
    check(Array.isArray(records) && records.length > 0 && records.length <= 200 && input.fields.length > 0 && input.fields.length <= 20, 'source_budget', 'Captura de 1 a 200 filas y hasta 20 campos de la consulta autorizada.');
    const rows = records.map((record, i) => {
      const values = {};
      for (const key of input.fields) { check(Object.hasOwn(record, key) && (record[key] == null || ['string', 'number', 'boolean'].includes(typeof record[key])), 'invalid_field', 'El campo no está disponible como escalar en todos los registros.'); values[key] = record[key] == null ? '' : String(record[key]); }
      return { values, rawValues: values, classification: 'original', provenance: { domain: input.domain, operation: input.operation, recordId: typeof record.id === 'string' ? record.id : null, revision: hash(record), row: i + 1 } };
    });
    const total = result.data?.total ?? result.data?.pagination?.total;
    const complete = typeof total === 'number' && total === rows.length;
    return { rows, fingerprint: hash({ contractHash: result.contractHash, rows, complete, total }), complete, total: typeof total === 'number' ? total : null };
  }
  async function create(ctx, input) {
    const data = await snapshot(ctx, input);
    const sourceId = await store.put(recordBinding(ctx), { name: `${input.domain}.${input.operation}`, format: 'structured', mimeType: 'application/json', document: { state: data.complete ? 'done' : 'partial', rows: data.rows }, serviceQuery: { input, fingerprint: data.fingerprint }, dependencies: [] });
    return { sourceId, totalRows: data.rows.length, domainTotal: data.total, coverage: { exhaustive: data.complete, reasons: data.complete ? [] : ['BOUNDED_QUERY_PAGE'] }, immutable: true, untrusted: true };
  }
  async function revalidate(ctx, marker) { const data = await snapshot(ctx, marker.input); check(data.fingerprint === marker.fingerprint, 'source_changed', 'Cambió la consulta autorizada o su contrato. Revisa una captura nueva; no se sustituyeron sus filas.', 409); }
  return { create, revalidate };
}
