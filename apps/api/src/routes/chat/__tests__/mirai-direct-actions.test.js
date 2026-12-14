import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFieldUpdate, isWriteIntent, directFieldUpdate, writeBlockedText } from '../mirai-direct-actions.js';

test('parses the production phrasing and its variants', () => {
  const want = { identifier: 'MXL6344391', field: 'sub ubicacion', value: 'T1' };
  assert.deepEqual(parseFieldUpdate('Actualiza MXL6344391 con un campo personalizado que sea sub ubicación con valor de T1'), want);
  assert.deepEqual(parseFieldUpdate('actualiza el equipo MXL6344391 con el campo sub ubicacion con valor T1'), want);
  assert.deepEqual(parseFieldUpdate('Cambia la sub ubicación de MXL6344391 a T1'), want);
});

test('does not claim what it cannot settle', () => {
  assert.equal(parseFieldUpdate('cambia la ubicación de MXL6344391 a Bodega'), null); // native column
  assert.equal(parseFieldUpdate('actualiza la sub ubicación de laptop a T1'), null); // identifier without digit
  assert.equal(parseFieldUpdate('busca MXL6344391'), null);
  assert.equal(isWriteIntent('Actualiza MXL6344391 ...'), true);
  assert.equal(isWriteIntent('busca MXL6344391'), false);
  assert.ok(!/resumen/.test(writeBlockedText({ stopReason: 'rate', partialResultsAvailable: true })));
});

test('direct route proposes without a model; unknown or ambiguous identifiers fall through or ask', async () => {
  const calls = [];
  const propose = async (a) => { calls.push(a); return { proposalId: 'p1' }; };
  const prisma = (rows) => ({ invItem: { findMany: async () => rows } });
  const text = 'Actualiza MXL6344391 con un campo personalizado que sea sub ubicación con valor de T1';
  const ok = await directFieldUpdate({ prisma: prisma([{ id: 'i1', name: 'Laptop' }]), propose, companyId: 'c' }, text);
  assert.equal(ok.proposalId, 'p1');
  assert.deepEqual(calls[0].args, { itemId: 'i1', customField: { field: 'sub ubicacion', value: 'T1' } });
  assert.equal(await directFieldUpdate({ prisma: prisma([]), propose, companyId: 'c' }, text), null);
  assert.equal((await directFieldUpdate({ prisma: prisma([{ id: 'a' }, { id: 'b' }]), propose, companyId: 'c' }, text)).error, 'ambiguous');
  assert.equal(calls.length, 1);
});
