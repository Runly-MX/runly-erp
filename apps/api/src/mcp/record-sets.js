import { createIntelligenceStore } from '../services/intelligence/store.js';
import { fingerprint } from './domain-runtime.js';
import { insist } from './config.js';

export const SELECTION_KINDS = ['snapshot', 'dynamic', 'explicit', 'reconciliation', 'interface', 'attachment'];
export function createRecordSets(prisma) {
  const store = createIntelligenceStore(prisma);
  async function create(scope, { moduleKey, entity, ids, origin = 'explicit', provenance = [] }, read) {
    insist(SELECTION_KINDS.includes(origin) && ids.length > 0 && ids.length <= 100 && new Set(ids).size === ids.length, 'selection_limit', 'Selecciona de 1 a 100 registros distintos.');
    const records = [];
    for (const id of ids) records.push({ id, revision: fingerprint(await read(id)) });
    const data = { kind: 'record-set', moduleKey, entity, origin, records, provenance, selectionHash: fingerprint({ moduleKey, entity, records }), dynamic: origin === 'dynamic' };
    const selectionId = await store.put(scope, data, 900);
    return { selectionId, count: records.length, ids: records.map(r => r.id), selectionHash: data.selectionHash, origin, expiresIn: 900, writeAllowed: !data.dynamic };
  }
  async function read(scope, id, load, { forWrite = false, moduleKey, entity } = {}) {
    const row = await store.get(scope, id), s = row.payload;
    insist(s.kind === 'record-set' && (!moduleKey || moduleKey === s.moduleKey) && (!entity || entity === s.entity), 'selection_mismatch', 'Selección no disponible.', 404);
    insist(!forWrite || !s.dynamic, 'dynamic_selection', 'Materializa explícitamente la consulta dinámica antes de preparar cambios.', 409);
    for (const r of s.records) {
      const record = await load(r.id);
      insist(fingerprint(record) === r.revision, 'selection_stale', 'Un registro cambió; revisa una selección nueva.', 409);
    }
    return { ...s, selectionId: id, expiresAt: row.expiresAt };
  }
  return { create, read, release: (scope, id) => store.remove(scope, id) };
}
