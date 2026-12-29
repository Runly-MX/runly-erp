// F02-D: company receipt profile (basic ticket customization). One versioned row per company; sale documents copy the
// fields they were issued with (pos-receipt-documents.js), so an edit only affects new documents. Devices pull the
// profile signed by their proof (routes/offline-devices.js) and keep it for offline sales.
import { registerBrand } from './pos-register-brand.js';
import { createHash } from 'node:crypto';
import { layoutReceipt, modelFromServerDocument, receiptHtml } from '@runly/local-identity';
import { createPosCommandService } from './pos-command-service.js';
import { createPosReceiptTemplateService } from './pos-receipt-template-service.js';
import { fail } from './pos-contracts.js';

export const LOGO_MAX_BYTES = 64 * 1024;
export const LOGO_MAX_PX = 576;
const TEXT = { businessName: 80, address: 160, phone: 40, taxId: 20, thanks: 160, promo: 160, returnPolicy: 160 };
const FLAGS = ['showLogo', 'showSku', 'showTaxBreakdown', 'showCashier'];
// Pixel and colour chunks only: text/metadata chunks (tEXt, iTXt, zTXt, eXIf, ...) are refused, nothing executable rides along.
const CHUNKS = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'pHYs', 'sBIT', 'bKGD']);
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Strict PNG check: signature, IHDR first, known chunks only, bounded size, IEND last with nothing after it. */
export function validateLogoPng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 45 || buf.length > LOGO_MAX_BYTES) fail('VALIDATION_ERROR', 'El logotipo debe ser un PNG de hasta 64 KB.', 400);
  if (!buf.subarray(0, 8).equals(SIG)) fail('VALIDATION_ERROR', 'El logotipo debe ser una imagen PNG.', 400);
  let at = 8, first = true, end = false, width = 0, height = 0;
  while (at + 12 <= buf.length) {
    const size = buf.readUInt32BE(at), type = buf.toString('latin1', at + 4, at + 8);
    if (at + 12 + size > buf.length || !CHUNKS.has(type) || (first && type !== 'IHDR')) fail('VALIDATION_ERROR', 'El PNG del logotipo no es válido o contiene metadatos no permitidos.', 400);
    if (type === 'IHDR') { width = buf.readUInt32BE(at + 8); height = buf.readUInt32BE(at + 12); }
    first = false; at += 12 + size;
    if (type === 'IEND') { end = true; break; }
  }
  if (!end || at !== buf.length) fail('VALIDATION_ERROR', 'El PNG del logotipo está incompleto o tiene datos adicionales.', 400);
  if (!width || !height || width > LOGO_MAX_PX || height > LOGO_MAX_PX) fail('VALIDATION_ERROR', `El logotipo debe medir como máximo ${LOGO_MAX_PX} px por lado.`, 400);
  return { width, height, sha256: createHash('sha256').update(buf).digest('hex') };
}

/** Draft/stored profile -> the plain fields a document copies (no logo bytes, no ids). */
export function profileFields(p) {
  if (!p) return null;
  return { version: p.version ?? 0, businessName: p.businessName ?? null, address: p.address ?? null, phone: p.phone ?? null, taxId: p.taxId ?? null,
    thanks: p.thanks ?? null, promo: p.promo ?? null, returnPolicy: p.returnPolicy ?? null, showLogo: p.showLogo !== false, showSku: Boolean(p.showSku),
    showTaxBreakdown: Boolean(p.showTaxBreakdown), showCashier: p.showCashier !== false, paperWidth: p.paperWidth === 80 ? 80 : 58, logoSha256: p.logoSha256 ?? null };
}

function normalize(input) {
  const out = {};
  for (const [k, max] of Object.entries(TEXT)) {
    if (input[k] === undefined) continue;
    const v = input[k] === null ? '' : String(input[k]).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/ {2,}/g, ' ').trim();
    if (v.length > max) fail('VALIDATION_ERROR', `El campo ${k} admite como máximo ${max} caracteres.`, 400);
    out[k] = v || null;
  }
  for (const k of FLAGS) if (input[k] !== undefined) out[k] = input[k] === true;
  if (input.paperWidth !== undefined) {
    if (![58, 80].includes(Number(input.paperWidth))) fail('VALIDATION_ERROR', 'El ancho de papel debe ser 58 u 80 mm.', 400);
    out.paperWidth = Number(input.paperWidth);
  }
  return out;
}

const SAMPLE = { kind: 'SALE', header: { receiptNumber: 1, folioText: 'SUC-C01-00000001', outletName: 'Sucursal', terminalName: 'Caja 1', currency: 'MXN', issuedAt: '2026-01-01T12:00:00.000Z' },
  lines: [{ quantity: '2.000', name: 'Producto de ejemplo', variantLabel: null, sku: 'SKU-0001', unitPrice: '25.00', discountAmount: '0.00', taxAmount: '6.90', totalAmount: '50.00' }],
  payments: [{ name: 'Efectivo', kind: 'CASH', amount: '50.00', tenderedAmount: '100.00', changeAmount: '50.00' }],
  totals: { subtotalAmount: '43.10', taxAmount: '6.90', totalAmount: '50.00', capturedAmount: '50.00', refundedAmount: '0.00', netPaidAmount: '50.00' },
  notice: 'Comprobante comercial. No es un CFDI.' };

export function createPosReceiptProfileService({ prisma, supabaseAdmin = null }) {
  const commands = createPosCommandService({ prisma });
  const dto = (row, companyName) => ({ ...profileFields(row ?? { businessName: companyName, version: 0 }), hasLogo: Boolean(row?.logoPng),
    logoPngBase64: row?.logoPng ? Buffer.from(row.logoPng).toString('base64') : null, updatedAt: row?.updatedAt ?? null });

  async function get({ companyId }) {
    if (!companyId) fail('FORBIDDEN', 'Empresa requerida.', 403);
    const [row, company] = await Promise.all([prisma.posReceiptProfile.findUnique({ where: { companyId } }), prisma.company.findUnique({ where: { id: companyId }, select: { name: true } })]);
    return dto(row, company?.name ?? null);
  }

  /** Optimistic: `version` must be the one the editor loaded (0 when there is no profile yet). */
  async function update({ companyId, actorId, input = {} }) {
    if (!companyId) fail('FORBIDDEN', 'Empresa requerida.', 403);
    const data = normalize(input);
    if (input.logoPngBase64 !== undefined) {
      if (input.logoPngBase64 === null) Object.assign(data, { logoPng: null, logoSha256: null });
      else {
        if (typeof input.logoPngBase64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.logoPngBase64)) fail('VALIDATION_ERROR', 'Logotipo inválido.', 400);
        const buf = Buffer.from(input.logoPngBase64, 'base64');
        Object.assign(data, { logoPng: buf, logoSha256: validateLogoPng(buf).sha256 });
      }
    }
    return prisma.$transaction(async (tx) => {
      await commands.lock(tx, `receipt-profile:${companyId}`);
      const before = await tx.posReceiptProfile.findUnique({ where: { companyId } });
      if (Number(input.version ?? -1) !== (before?.version ?? 0)) fail('VERSION_CONFLICT', 'El perfil del comprobante cambió en otra sesión. Recarga antes de guardar.', 409);
      const row = before
        ? await tx.posReceiptProfile.update({ where: { companyId }, data: { ...data, version: { increment: 1 }, updatedById: actorId } })
        : await tx.posReceiptProfile.create({ data: { companyId, ...data, updatedById: actorId } });
      if (row.logoPng && row.logoSha256) await tx.posReceiptLogoAsset.createMany({ data: [{ companyId, sha256: row.logoSha256, png: row.logoPng }], skipDuplicates: true }); // R04/R05: history by hash, never overwritten
      await commands.audit(tx, { companyId, actorId, entityType: 'PosReceiptProfile', entityId: row.id, action: 'pos.receipt.profile.update',
        before: profileFields(before), after: profileFields(row), metadata: { version: row.version, logoChanged: input.logoPngBase64 !== undefined } });
      return dto(row);
    });
  }

  /** Device view: the profile plus the names the device prints in the header (it has no other source for them offline). */
  async function forDevice({ companyId, outletId, terminalId, need = [], needLogo = [] }) {
    const [row, company, outlet, terminal] = await Promise.all([
      prisma.posReceiptProfile.findUnique({ where: { companyId } }),
      prisma.company.findUnique({ where: { id: companyId }, select: { name: true } }),
      outletId ? prisma.posOutlet.findFirst({ where: { id: outletId, companyId }, select: { name: true } }) : null,
      terminalId ? prisma.posTerminal.findFirst({ where: { id: terminalId, companyId }, select: { name: true } }) : null,
    ]);
    // F05-B: the published template version each document type resolves to for this register (null = layout v1).
    const templates = await createPosReceiptTemplateService({ prisma }).resolve({ companyId, outletId, terminalId, need });
    // R04/R05: only the logo hashes the register asks for (valid hex, this company, max 10); absent ones are simply not returned.
    const wanted = [...new Set(needLogo.filter((h) => /^[0-9a-f]{64}$/.test(h)))].slice(0, 10);
    const logoHistory = wanted.length ? (await prisma.posReceiptLogoAsset.findMany({ where: { companyId, sha256: { in: wanted } } })).map((a) => ({ sha256: a.sha256, pngBase64: Buffer.from(a.png).toString('base64') })) : [];
    const brand = await registerBrand({ prisma, supabaseAdmin, companyId });
    return { profile: { ...dto(row, company?.name ?? null), ...(brand && { brand }), outletName: outlet?.name ?? null, terminalName: terminal?.name ?? null, templates, logoHistory }, serverTime: Date.now() };
  }

  /** Preview of a draft (unsaved) profile on a fixed sample sale, at both paper widths. */
  function preview({ input = {}, logoPngBase64 = null }) {
    const p = profileFields({ ...normalize(input), version: 0 });
    const logo = typeof logoPngBase64 === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(logoPngBase64) ? `data:image/png;base64,${logoPngBase64}` : null;
    const html = (cols) => {
      const lines = layoutReceipt({ ...modelFromServerDocument({ ...SAMPLE, profile: p }, { profile: p }), options: { showLogo: Boolean(logo && p.showLogo), showSku: p.showSku, showTaxBreakdown: false, showCashier: false } }, cols);
      return receiptHtml(logo && p.showLogo ? [{ logo: 'logo' }, ...lines] : lines, { title: 'Vista previa', columns: cols, logoDataUrl: logo });
    };
    return { 58: html(32), 80: html(48) };
  }

  return { get, update, forDevice, preview };
}
