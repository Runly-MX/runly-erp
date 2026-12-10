import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dbFingerprint, labIdentity } from '../lab-identity.js';

const DB = 'postgresql://user:secret@db.example.com:5433/postgres';

test('lab identity is off unless a well-formed RUNLY_LAB_ID is set outside production', () => {
  assert.equal(labIdentity({ DATABASE_URL: DB }), null);
  assert.equal(labIdentity({ RUNLY_LAB_ID: 'short', DATABASE_URL: DB }), null);
  assert.equal(labIdentity({ RUNLY_LAB_ID: 'bump-lab-0123456789ab', DATABASE_URL: DB, NODE_ENV: 'production' }), null);
  assert.deepEqual(labIdentity({ RUNLY_LAB_ID: 'bump-lab-0123456789ab', DATABASE_URL: DB }), { id: 'bump-lab-0123456789ab', db: dbFingerprint(DB) });
});

test('the database fingerprint never carries credentials and changes with host, port or database', () => {
  const f = dbFingerprint(DB);
  assert.match(f, /^[0-9a-f]{16}$/);
  assert.equal(dbFingerprint('postgresql://other:pw@db.example.com:5433/postgres'), f, 'user and password do not matter');
  assert.notEqual(dbFingerprint('postgresql://user:secret@db.example.com:5432/postgres'), f);
  assert.notEqual(dbFingerprint('postgresql://user:secret@db.example.com:5433/other'), f);
  assert.notEqual(dbFingerprint('postgresql://user:secret@other.example.com:5433/postgres'), f);
  assert.equal(dbFingerprint(''), null);
  assert.equal(dbFingerprint('not a url'), null);
});
