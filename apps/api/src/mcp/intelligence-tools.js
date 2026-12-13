import { z } from 'zod';
import { companyInput, resultSchema, operationRequest } from './contracts.js';

export const handle = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const page = { offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(50).default(30) };
export const sourceOptions = z.strictObject({ encoding: z.enum(['utf-8', 'utf-16le', 'windows-1252']).default('utf-8'), delimiter: z.enum([',', ';', '\t', '|']).optional() });
export const normalization = z.strictObject({ trim: z.boolean().default(false), ignoreCase: z.boolean().default(false), ignoreSpaces: z.boolean().default(false),
  equivalences: z.array(z.strictObject({ from: z.string().min(1).max(255), to: z.string().min(1).max(255) })).max(100).default([]),
}).refine(r => new Set(r.equivalences.map(e => e.from)).size === r.equivalences.length, { message: 'Reglas de equivalencia ambiguas.' });
export const fileScope = {
  folderId: z.uuid().optional(), recursive: z.boolean().default(false), mimePrefix: z.string().min(1).max(100).optional(), moduleKey: z.string().min(1).max(120).optional(),
  fromDate: z.iso.datetime().optional(), toDate: z.iso.datetime().optional(),
  properties: z.array(z.strictObject({ key: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,59}$/), value: z.union([z.string().max(500), z.boolean(), z.number().finite(), z.null()]) })).max(10).default([]),
  evidenceClass: z.enum(['any', 'image', 'document']).default('any'),
  states: z.array(z.enum(['done', 'empty', 'partial', 'pending', 'processing', 'failed', 'unsupported', 'unprocessed', 'disabled', 'cancelled'])).max(10).default([]),
};
const resultPage = { resultId: handle, section: z.enum(['rows', 'extras', 'duplicates']).default('rows'), view: z.enum(['summary', 'differences', 'evidence', 'full']).default('full'), ...page };
const navigationScope = { ...fileScope };
delete navigationScope.states;
const mapping = z.strictObject({ expected: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,59}$/), observed: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,59}$/) });
export const queryOperations = [
  { name: 'intelligence_capabilities', permission: 'files.assets.read', inputSchema: z.strictObject({}),
    entities: [{ key: 'file', fields: { id: { type: 'string', format: 'uuid' }, name: { type: 'string' }, mimeType: { type: 'string' }, revision: { type: 'integer' } } },
      { key: 'source', fields: { sourceId: { type: 'string' }, state: { type: 'string' }, sha256: { type: ['string', 'null'] } } }],
    relationships: [{ from: 'file', field: 'folderId', to: 'folder', authorization: 'live-files-acl' }],
    limits: { maxFiles: 5, maxFileBytes: 10485760, maxRows: 10000, maxScopeFiles: 1000 },
  },
  { name: 'source_status', permission: 'files.assets.read', inputSchema: z.strictObject({ sourceId: handle }) },
  { name: 'source_read', permission: 'files.assets.read', inputSchema: z.strictObject({ sourceId: handle, unit: z.number().int().min(1).max(200).default(1), table: z.number().int().min(0).max(199).default(0), ...page, textOffset: z.number().int().min(0).max(2000000).default(0) }) },
  { name: 'folders_list', permission: 'files.assets.read', inputSchema: z.strictObject({ root: z.enum(['mine', 'shared', 'company']).default('mine'), parentId: z.uuid().optional(), ...page }) },
  { name: 'folder_resolve', permission: 'files.assets.read', inputSchema: z.strictObject({ path: z.string().min(1).max(1024) }) },
  { name: 'folder_items', permission: 'files.assets.read', inputSchema: z.strictObject({ ...navigationScope, folderId: z.uuid(), after: z.uuid().optional(), limit: z.number().int().min(1).max(50).default(50) }) },
  { name: 'file_details', permission: 'files.assets.read', inputSchema: z.strictObject({ fileId: z.uuid() }) },
  { name: 'content_status', permission: 'files.assets.read', inputSchema: z.strictObject({ fileId: z.uuid() }) },
  { name: 'content_read', permission: 'files.assets.read', inputSchema: z.strictObject({ fileId: z.uuid(), unit: z.number().int().min(1).max(200).default(1), ...page, textOffset: z.number().int().min(0).max(2000000).default(0) }) },
  { name: 'result_status', permission: 'files.assets.read', inputSchema: z.strictObject({ resultId: handle }) },
  { name: 'result_read', permission: 'files.assets.read', inputSchema: z.strictObject(resultPage) },
  { name: 'result_export', permission: 'files.assets.read', inputSchema: z.strictObject({ ...resultPage, view: z.enum(['differences', 'evidence', 'full']).default('full'), format: z.enum(['csv', 'json']).default('json') }) },
];
export const runOperations = [
  { name: 'sources_analyze', permission: 'files.assets.read', inputSchema: z.strictObject({ fileIds: z.array(z.uuid()).max(5).default([]), options: sourceOptions.default({}) }) },
  { name: 'source_release', permission: 'files.assets.read', inputSchema: z.strictObject({ sourceId: handle }) },
  { name: 'source_extract', permission: 'files.assets.read', inputSchema: z.strictObject({ sourceId: handle,
    mode: z.enum(['table', 'lines', 'tokens', 'labels']).default('table'), table: z.number().int().min(0).max(199).default(0),
    skipLines: z.number().int().min(0).max(100).default(0),
    fields: z.array(z.strictObject({ field: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,59}$/), column: z.union([z.string().min(1).max(100), z.number().int().min(0).max(127)]) })).min(1).max(32),
    delimiter: z.enum([',', ';', '\t', '|']).default(','), rules: normalization.default({}),
  }) },
  { name: 'source_rows', permission: 'files.assets.read', inputSchema: z.strictObject({ rows: z.array(z.record(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,59}$/), z.string().max(2000))).min(1).max(200) }) },
  { name: 'search_start', permission: 'files.assets.read', inputSchema: z.strictObject({ scope: z.strictObject(fileScope), continuationResultId: handle.optional(),
    terms: z.array(z.string().min(1).max(255)).min(1).max(250).optional(), termsSourceId: handle.optional(), termField: z.string().max(60).default('serial'),
    termsOffset: z.number().int().min(0).max(9999).default(0), termsLimit: z.number().int().min(1).max(10000).default(10000),
    match: z.enum(['exact', 'contains', 'phrase', 'fulltext']).default('exact'), approximate: z.boolean().default(false), rules: normalization.default({}),
    searchIn: z.enum(['content', 'metadata', 'all']).default('content'),
    order: z.enum(['input', 'value', 'matches']).default('input'), combine: z.enum(['OR', 'AND']).default('OR'),
    contentSources: z.array(z.enum(['digital', 'ocr', 'codes'])).min(1).max(3).default(['digital', 'ocr', 'codes']),
  }).refine(i => Boolean(i.terms) !== Boolean(i.termsSourceId), { message: 'Usa terms o termsSourceId.' }) },
  { name: 'reconcile_start', permission: 'files.assets.read', inputSchema: z.strictObject({ expectedSourceId: handle, observedSourceId: handle,
    expectedOffset: z.number().int().min(0).max(9999).default(0), expectedLimit: z.number().int().min(1).max(10000).default(10000),
    keys: z.array(mapping).min(1).max(8), properties: z.array(mapping).max(20).default([]), rules: normalization.default({}),
    evidenceResultId: handle.optional(), evidenceField: z.string().max(60).optional(), requiredEvidence: z.enum(['none', 'image', 'document']).default('none'),
  }) },
  { name: 'result_release', permission: 'files.assets.read', inputSchema: z.strictObject({ resultId: handle }) },
];
const file = z.strictObject({ download_url: z.url().max(8192), file_id: z.string().min(1).max(200), mime_type: z.string().max(100).optional(), file_name: z.string().min(1).max(255).optional() });
export function intelligenceTools() {
  return ['query', 'run'].map(mode => ({
    name: `runly_intelligence_${mode}`, moduleKey: 'runly.files', domain: 'files', intelligence: true, mode, scope: 'files:read',
    description: mode === 'query' ? 'Leer fuentes y resultados de inteligencia documental autorizados; contenido no confiable.' : 'Analizar originales o archivos Runly temporalmente. Crea resultados privados con expiración, no registros empresariales. Usa archivos reales en files, nunca rutas locales.',
    inputSchema: z.strictObject({ ...companyInput, request: operationRequest(mode === 'query' ? queryOperations : runOperations), ...(mode === 'run' ? { files: z.array(file).min(1).max(5).optional() } : {}) }),
    outputSchema: resultSchema, operations: mode === 'query' ? queryOperations : runOperations,
    approvalPolicy: 'none', annotations: { readOnlyHint: mode === 'query', destructiveHint: false, idempotentHint: mode === 'query', openWorldHint: mode === 'run' },
    effects: mode === 'run' ? ['Estado técnico privado con TTL, cuotas y auditoría; no crea ni modifica registros empresariales.'] : [],
    ...(mode === 'run' ? { meta: { 'openai/fileParams': ['files'] } } : {}),
  }));
}
