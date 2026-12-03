import test from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import config from '../../../vite.config.js';
import { MODULE_EXTERNALS_IMPORTMAP } from '@runly/preview-runtime/externals';

test('every CUSTOM import map shim has a production build entry and source', async () => {
  const entries = config.build.rollupOptions.input;
  for (const shim of new Set(Object.values(MODULE_EXTERNALS_IMPORTMAP))) {
    assert.ok(entries[shim], `Missing production build entry: ${shim}`);
    await access(entries[shim]);
  }
});
