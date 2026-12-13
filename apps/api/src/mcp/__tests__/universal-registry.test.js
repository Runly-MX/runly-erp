import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createUniversalRegistry } from '../../services/intelligence/capability-registry.js';
import { createCapabilityRegistry } from '../registry.js';

test('universal registry requires authorization, isolates descriptions and versions trusted schemas', () => {
  const r = createUniversalRegistry();
  const d = { id: 'test.read', moduleKey: 'custom.test', permission: 'test.read', scope: 'test:read',
    operation: 'read', inputSchema: { type: 'object', properties: { serial: { type: 'string' } } }, outputSchema: { type: 'object' },
    entities: [{ key: 'item', fields: { serial: { type: 'string' } } }], limits: { maxPageSize: 50 } };
  r.register(d);
  assert.throws(() => r.register(d));
  assert.throws(() => r.list({ moduleKey: 'custom.test' }));
  const ctx = { moduleKey: 'custom.test', can: p => p === 'test.read', scopes: ['test:read'] };
  assert.deepEqual(r.list({ ...ctx, scopes: [] }), []);
  assert.deepEqual(r.list({ ...ctx, can: () => false }), []);
  const compact = r.list(ctx)[0];
  assert.equal(compact.inputSchema, undefined);
  assert.match(compact.contractHash, /^[a-f0-9]{64}$/);
  const full = r.list({ ...ctx, detail: true })[0];
  full.inputSchema.properties.serial.type = 'number';
  assert.equal(r.list({ ...ctx, detail: true })[0].inputSchema.properties.serial.type, 'string');
  assert.equal(r.list({ ...ctx, available: new Set() }).length, 0);
  const reordered = createUniversalRegistry();
  reordered.register({ ...d, inputSchema: { properties: { serial: { type: 'string' } }, type: 'object' } });
  assert.equal(reordered.list(ctx)[0].contractHash, compact.contractHash);
});

test('all existing transport tools remain and inventory is described without execution', () => {
  const r = createCapabilityRegistry({ prisma: {} });
  assert.equal(r.tools.filter(t => !t.intelligence && t.domain !== 'inventory' && !['runly_files_prepare', 'runly_files_commit'].includes(t.name)).length, 67);
  const baseline = JSON.parse(readFileSync(new URL('./legacy-tool-names.json', import.meta.url), 'utf8'));
  assert.deepEqual(r.tools.filter(t => baseline.names.includes(t.name)).map(t => t.name).sort(), baseline.names);
  assert.equal(r.tools.length, 74);
  const capabilities = r.universal.list({ moduleKey: 'runly.inventory', can: () => true, scopes: ['inventory:read'] });
  assert.equal(capabilities.filter(c => c.transportTool !== 'runly_inventory_query').length, 4);
  assert.ok(capabilities.some(c => c.operation === 'inventory_deep_search'));
  assert.ok(capabilities.every(c => c.approvalPolicy === 'none' && c.effectivePermission));
});
