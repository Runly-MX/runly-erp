import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { registerBrand } from '../pos-register-brand.js';
import { validateLogoPng } from '../pos-receipt-profile-service.js';

const prisma = ({ accentColor = null, logoFileId = null, revision = 1 } = {}) => ({
  posSettings: { findUnique: async () => ({ accentColor }) },
  brandingConfig: { findUnique: async () => ({ logoFileId }) },
  fileAsset: { findUnique: async ({ where }) => ({ id: where.id, bucket: 'b', objectKey: 'k', contentRevision: revision }) },
});
const storage = (bytes, calls = []) => ({ calls, storage: { from: () => ({ download: async () => { calls.push(1); return bytes ? { data: new Blob([bytes]) } : { error: new Error('down') }; } }) } });

test('the logo is made small enough for the register rules, once per file, and the accent keeps AA', async () => {
  const noisy = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#fff', noise: { type: 'gaussian', mean: 120, sigma: 60 } } }).jpeg().toBuffer();
  const admin = storage(noisy), args = { prisma: prisma({ accentColor: '#f97316', logoFileId: 'big' }), supabaseAdmin: admin, companyId: 'c' };
  const brand = await registerBrand(args);
  await registerBrand(args);
  assert.equal(admin.calls.length, 1);
  assert.ok(validateLogoPng(Buffer.from(brand.logoPngBase64, 'base64')).sha256); // the register re-checks these same rules
  assert.deepEqual([brand.accent.fill, brand.accent.on], ['#f97316', '#111827']);
});

test('an SVG or transparent logo works, and nothing configured is an explicit empty', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect x="20" y="20" width="200" height="60" fill="red"/></svg>');
  const { logoPngBase64 } = await registerBrand({ prisma: prisma({ logoFileId: 'svg' }), supabaseAdmin: storage(svg), companyId: 'c' });
  assert.ok(validateLogoPng(Buffer.from(logoPngBase64, 'base64')).sha256);
  assert.deepEqual(await registerBrand({ prisma: prisma(), supabaseAdmin: storage(null), companyId: 'c' }), { accent: null, logoPngBase64: null });
});

test('a storage failure (or an Edge without storage) says nothing, so the register keeps its logo', async () => {
  assert.equal(await registerBrand({ prisma: prisma({ logoFileId: 'gone' }), supabaseAdmin: storage(null), companyId: 'c' }), null);
  assert.equal(await registerBrand({ prisma: prisma(), supabaseAdmin: null, companyId: 'c' }), null);
});
