import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homeMessageSchema, homeTurnSchema } from '@runly/validators';
import { decodeCursor, encodeCursor, messageOf, receiptOf, replyForQuery, summaryOf } from '../service.js';

const plan = { v: 1, module: 'runly.inventory', entity: 'item', op: 'group', groupBy: 'location', filters: { brand: 'b1' } };
const source = { module: 'runly.inventory', entity: 'item', label: 'Inventario', noun: ['equipo', 'equipos'] };

test('cursor round-trips and rejects tampering', () => {
  const at = new Date('2026-12-06T10:00:00.000Z');
  const id = '01938c5e-0000-7000-8000-000000000001';
  assert.deepEqual(decodeCursor(encodeCursor(at, id)), { at, id });
  assert.equal(decodeCursor(null), null);
  assert.throws(() => decodeCursor(Buffer.from('x|y').toString('base64url')), /Cursor/);
});

test('a result keeps counts only, never rows or group labels', () => {
  const result = { kind: 'groups', total: 128, groupTotal: 12, dimensionLabel: 'Ubicación', groups: [{ label: 'Bodega', count: 40 }], rows: [{ id: 'x', serial: 'SECRET' }] };
  const reply = replyForQuery({ status: 'ok', plan, source, result }, new Date('2026-12-06T10:00:00Z'));
  assert.equal(reply.body, 'Inventario: 128 equipos por ubicación (12 grupos)');
  assert.deepEqual(reply.home.receipt, { kind: 'groups', total: 128, groupCount: 12, at: '2026-12-06T10:00:00.000Z' });
  assert.ok(!JSON.stringify(reply.home).includes('SECRET') && !JSON.stringify(reply.home).includes('Bodega'));
  assert.ok(homeMessageSchema.safeParse(reply.home).success);
});

test('summaries read naturally for number, list and singular', () => {
  assert.equal(summaryOf({ source, result: { kind: 'number', total: 1 } }), 'Inventario: 1 equipo');
  assert.equal(summaryOf({ source, result: { kind: 'list', total: 3 } }), 'Inventario: 3 equipos (lista)');
  assert.deepEqual(receiptOf({ kind: 'number', total: 5, value: 2.5 }, new Date(0)), { kind: 'number', total: 5, value: 2.5, at: '1970-01-01T00:00:00.000Z' });
});

test('a clarification is a valid typed message', () => {
  const reply = replyForQuery({ status: 'needs_input', plan, source, ambiguities: [{ term: 'cisco', reason: 'several', options: [{ filterKey: 'brand', id: 'b1', dimension: 'Marca', label: 'Cisco' }] }], unmatched: ['bodeguita'] });
  assert.equal(reply.home.kind, 'clarify');
  assert.ok(homeMessageSchema.safeParse(reply.home).success);
});

test('the contract refuses HTML-ish or unknown payloads and client-written server kinds', () => {
  assert.equal(homeMessageSchema.safeParse({ v: 1, origin: 'runly', kind: 'html', html: '<script>' }).success, false);
  assert.equal(homeMessageSchema.safeParse({ v: 1, origin: 'runly', kind: 'text', html: '<b>' }).success, false);
  const turn = { clientKey: 'k-12345678', text: 'hola', user: { kind: 'text' } };
  assert.ok(homeTurnSchema.safeParse(turn).success);
  assert.equal(homeTurnSchema.safeParse({ ...turn, reply: { kind: 'result', body: '' } }).success, false);
  assert.equal(homeTurnSchema.safeParse({ ...turn, clientKey: 'bad key!' }).success, false);
});

test('stored rows render safely: damaged payloads become unsupported, MirAI replies stay text', () => {
  const row = { id: 'm1', sender_type: 'assistant', body: 'x', created_at: new Date(0) };
  assert.equal(messageOf({ ...row, metadata: { home: { v: 1, kind: 'nope' } } }).home.kind, 'unsupported');
  assert.deepEqual(messageOf({ ...row, metadata: {} }).home, { v: 1, origin: 'mirai', kind: 'text' });
  assert.equal(messageOf({ ...row, sender_type: 'user', metadata: { home: { v: 1, origin: 'user', kind: 'text' } } }).role, 'user');
});

test('Block B kinds: attachments, query intent, OCR reference; record cards never carry the record name', async () => {
  const { userMessageOf } = await import('../service.js');
  const files = [{ refId: 'att-12345678', name: 'inventario.xlsx', fileKind: 'sheet', bytes: 2048 }];
  const turn = homeTurnSchema.parse({ clientKey: 'k-12345678', user: { kind: 'attachments', files } });
  assert.ok(homeMessageSchema.safeParse(userMessageOf(turn.user)).success);
  const q = homeTurnSchema.parse({ clientKey: 'k-12345679', text: 'exporta a excel', user: { kind: 'query', plan, action: 'export', format: 'xlsx' } });
  assert.deepEqual([userMessageOf(q.user).action, userMessageOf(q.user).format], ['export', 'xlsx']);
  assert.equal(homeTurnSchema.safeParse({ clientKey: 'k-12345670', user: { kind: 'attachments', files: [{ ...files[0], cells: [['x']] }] } }).success, false, 'no cells');
  assert.ok(homeMessageSchema.safeParse({ v: 1, origin: 'runly', kind: 'document', attachmentRefId: 'att-12345678', jobId: '01938c5e-0000-7000-8000-000000000001', expiresAt: null }).success);
  assert.equal(homeMessageSchema.safeParse({ v: 1, origin: 'runly', kind: 'document', attachmentRefId: 'att-12345678', text: 'texto OCR' }).success, false, 'no recognized text');
  const record = { v: 1, origin: 'runly', kind: 'record', entityType: 'inventory_item', recordId: '01938c5e-0000-7000-8000-000000000002' };
  assert.ok(homeMessageSchema.safeParse(record).success);
  assert.equal(homeMessageSchema.safeParse({ ...record, label: 'Cámara secreta' }).success, false);
});

test('an explicit MirAI turn is refused before anything is stored: no provider 503, no permission 403', async () => {
  const { createHomeConversationsService } = await import('../service.js');
  const writes = [];
  const prisma = { $queryRaw: async () => [], $executeRaw: async () => { writes.push(1); return 0; }, $transaction: async () => { writes.push(1); } };
  const ctx = { companyId: '01938c5e-0000-7000-8000-00000000000a', actorProfileId: '01938c5e-0000-7000-8000-00000000000b', actorAuthUserId: 'auth-1' };
  const turn = { clientKey: 'turn-m0000001', text: '@MirAI hola', user: { kind: 'mirai' } };
  const make = (mirai, user) => createHomeConversationsService({ prisma, getQueryService: async () => null, getMirai: () => mirai, resolveUserContext: async () => user });
  await assert.rejects(make({ isConfigured: () => false }, { isAdmin: true }).turn('new', turn, ctx), (e) => e.status === 503);
  await assert.rejects(make({ isConfigured: () => true }, { isAdmin: false, permissionSet: new Set(['inventory.read']) }).turn('new', { ...turn, clientKey: 'turn-m0000002' }, ctx), (e) => e.status === 403);
  assert.equal(writes.length, 0);
});

test('Block E search turn: recipe only on both sides, no hits or snippets accepted', async () => {
  const { userMessageOf, searchRecipeOf, searchReplyBody } = await import('../service.js');
  const turn = homeTurnSchema.parse({ clientKey: 'k-s0000001', text: 'busca ABC123', user: { kind: 'search', q: 'ABC123', scope: 'content', fileKind: 'image' } });
  const stored = userMessageOf(turn.user);
  assert.deepEqual(stored, { v: 1, origin: 'user', kind: 'search', q: 'ABC123', scope: 'content', fileKind: 'image' });
  assert.ok(homeMessageSchema.safeParse({ v: 1, origin: 'runly', ...searchRecipeOf(turn.user) }).success);
  assert.equal(searchReplyBody(turn.user), 'Búsqueda de «ABC123» en el contenido de archivos');
  assert.equal(homeMessageSchema.safeParse({ v: 1, origin: 'runly', kind: 'search', q: 'x', scope: 'all', fileKind: null, hits: [{ snippet: 'secreto' }] }).success, false, 'no hits stored');
  assert.equal(homeTurnSchema.safeParse({ clientKey: 'k-s0000002', user: { kind: 'search', q: '', scope: 'all' } }).success, false);
  assert.equal(homeTurnSchema.safeParse({ clientKey: 'k-s0000003', user: { kind: 'search', q: 'x', scope: 'everywhere' } }).success, false);
  assert.equal(homeTurnSchema.parse({ clientKey: 'k-s0000004', user: { kind: 'search', q: 'cisco' } }).user.scope, 'all');
});

test('an on-demand conversation is removed only when nothing was stored in it', async () => {
  const { dropEmptyConversation } = await import('../service.js');
  const run = async (n, failTx = false) => {
    const sql = [];
    const tx = { $queryRaw: async () => [{ n }], $executeRaw: async (strings) => { sql.push(strings.join('?')); } };
    const prisma = { $transaction: async (fn) => { if (failTx) throw new Error('db'); return fn(tx); } };
    await dropEmptyConversation(prisma, '01938c5e-0000-7000-8000-000000000001');
    return sql;
  };
  const empty = await run(0);
  assert.equal(empty.length, 2); assert.match(empty[1], /DELETE FROM chat_conversations/);
  assert.deepEqual(await run(2), [], 'a message or a proposal keeps it');
  assert.deepEqual(await run(0, true), [], 'a database error is swallowed, never masking the turn error');
});
