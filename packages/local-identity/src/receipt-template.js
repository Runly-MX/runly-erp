// F05-B: receipt templates (Ticket Designer). A template is DATA: an ordered list of blocks from a closed catalog,
// each with a few declarative properties and an optional condition from a closed set. It never carries code, HTML,
// printer commands, URLs or values: every amount, folio and name comes from the document's immutable snapshot, and
// protected blocks (document type, folio, totals, payments, taxes, notice) cannot be removed, repeated or conditioned.
// ONE algorithm lays a template out as fixed-width lines; the Rust runtime (src-tauri/src/receipt_template.rs) is a
// line-for-line port pinned by tests/receipt_template_vectors.json (scripts/make-receipt-vectors.mjs).
// ADR: docs/RUNLY_COMMERCE_F05B_TICKET_DESIGNER.md.
import { unitSuffix, clean, wrap, center, right, pair, groupAmount, withSymbol, toCents, fromCents, ratePercent, MIN_COLUMNS, MAX_COLUMNS, PAPER } from './receipt-layout.js'

export const TEMPLATE_SCHEMA = 'runly.receipt-template/v1'
/** Document types with a layout engine today; the rest are reserved contracts (validated as NOT available). */
export const TEMPLATE_DOC_TYPES = Object.freeze(['SALE', 'REFUND', 'CASH_CLOSE'])
export const RESERVED_DOC_TYPES = Object.freeze(['QUOTE', 'LAYAWAY', 'KITCHEN', 'LABEL', 'ADMIN'])
export const TEMPLATE_LIMITS = Object.freeze({ blocks: 60, text: 160, bytes: 16 * 1024, name: 80, description: 240 })
export const CONDITIONS = Object.freeze(['ALWAYS', 'HAS_DISCOUNT', 'CASH_PAYMENT', 'IS_COPY', 'NOT_COPY', 'HAS_LOGO'])

const ALIGN = ['L', 'C', 'R'], SIZE = ['N', 'T'], RULE = ['-', '=', '.', '*']
const P = {
  align: (d) => ({ enum: ALIGN, default: d }), size: { enum: SIZE, default: 'N' }, bold: (d) => ({ bool: true, default: d }),
}
const ALL = TEMPLATE_DOC_TYPES, COMMERCIAL = ['SALE', 'REFUND']
// required: per document type it must appear exactly once, with no condition. protected: never repeated or conditioned.
export const BLOCKS = Object.freeze({
  logo: { label: 'Logotipo', docs: ALL, props: {} },
  businessName: { label: 'Nombre comercial', docs: ALL, props: { align: P.align('C'), size: P.size, bold: P.bold(true) } },
  address: { label: 'Dirección', docs: ALL, props: { align: P.align('C') } },
  contact: { label: 'Teléfono', docs: ALL, props: { align: P.align('C') } },
  taxId: { label: 'RFC', docs: ALL, props: { align: P.align('C') } },
  branch: { label: 'Sucursal', docs: ALL, props: { align: P.align('C') } },
  docTitle: { label: 'Tipo de documento', docs: ALL, required: ALL, protected: true, props: { align: P.align('C'), size: P.size } },
  folio: { label: 'Folio', docs: ALL, required: ALL, protected: true, props: {} },
  refundReference: { label: 'Referencia de devolución', docs: COMMERCIAL, required: ['REFUND'], protected: true, props: {} },
  dateTime: { label: 'Fecha y hora', docs: ALL, props: {} },
  register: { label: 'Caja', docs: ALL, props: {} },
  operator: { label: 'Cajero', docs: COMMERCIAL, props: {} },
  items: { label: 'Productos', docs: COMMERCIAL, required: COMMERCIAL, protected: true, props: { showSku: { bool: true, default: false } } },
  closeSummary: { label: 'Resumen de caja', docs: ['CASH_CLOSE'], required: ['CASH_CLOSE'], protected: true, props: {} },
  subtotal: { label: 'Subtotal', docs: COMMERCIAL, props: {} },
  taxes: { label: 'Impuestos', docs: COMMERCIAL, required: COMMERCIAL, protected: true, props: { breakdown: { bool: true, default: false } } },
  total: { label: 'Total', docs: COMMERCIAL, required: COMMERCIAL, protected: true, props: { size: P.size } },
  payments: { label: 'Pagos, efectivo y cambio', docs: COMMERCIAL, required: COMMERCIAL, protected: true, props: {} },
  separator: { label: 'Separador', docs: ALL, props: { char: { enum: RULE, default: '-' } } },
  spacer: { label: 'Espacio', docs: ALL, props: { lines: { int: [1, 3], default: 1 } } },
  text: { label: 'Texto personalizado', docs: ALL, props: { text: { text: true, default: '' }, align: P.align('C'), size: P.size, bold: P.bold(false) } },
  thanks: { label: 'Mensaje de agradecimiento', docs: COMMERCIAL, props: { align: P.align('C') } },
  promo: { label: 'Promoción', docs: COMMERCIAL, props: { align: P.align('C') } },
  policies: { label: 'Políticas comerciales', docs: COMMERCIAL, props: { align: P.align('C') } },
  qr: { label: 'Código QR', docs: ALL, props: { content: { enum: ['FOLIO', 'DOCUMENT_ID'], default: 'FOLIO' } } },
  barcode: { label: 'Código de barras', docs: ALL, props: { content: { enum: ['FOLIO'], default: 'FOLIO' } } },
  notice: { label: 'Leyenda legal', docs: ALL, required: ALL, protected: true, props: {} },
})

// Custom text may not pass itself off as a financial value or a protected label.
const FORGED = /(\d[\d,]*[.,]\d{2}\b)|([$€£]\s*\d)|^\s*(total|subtotal|folio|cambio|recibido|impuesto|iva|copia|venta|devoluci[oó]n|corte|efectivo|descuento|pago)\b/i
const CONTROL = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩﻿]/
const ID = /^[A-Za-z0-9-]{1,40}$/
const KEYS = new Set(['schema', 'documentType', 'paper', 'blocks'])

/**
 * Validates a template body. Returns { ok, errors: [{ code, block?, message }], warnings: [{ code, block?, message }] }.
 * Errors make the body unusable (never published, never installed); warnings are capability notes for the publisher.
 */
export function validateTemplate(body, { canonicalBytes = null } = {}) {
  const errors = [], warnings = []
  const err = (code, message, block) => errors.push({ code, message, ...(block !== undefined ? { block } : {}) })
  const warn = (code, message, block) => warnings.push({ code, message, ...(block !== undefined ? { block } : {}) })
  if (!body || typeof body !== 'object' || Array.isArray(body)) { err('TEMPLATE_INVALID', 'La plantilla no es un objeto.'); return { ok: false, errors, warnings } }
  for (const k of Object.keys(body)) if (!KEYS.has(k)) err('UNKNOWN_FIELD', `Campo no permitido: ${k}.`)
  if (body.schema !== TEMPLATE_SCHEMA) err('SCHEMA_VERSION', 'Versión de esquema no compatible.')
  const doc = body.documentType
  if (RESERVED_DOC_TYPES.includes(doc)) err('DOC_TYPE_NOT_AVAILABLE', 'Ese tipo de documento aún no tiene motor de impresión.')
  else if (!TEMPLATE_DOC_TYPES.includes(doc)) err('DOC_TYPE_INVALID', 'Tipo de documento no válido.')
  if (![58, 80].includes(body.paper)) err('PAPER_INVALID', 'El papel debe ser de 58 u 80 mm.')
  if (canonicalBytes !== null && canonicalBytes > TEMPLATE_LIMITS.bytes) err('TEMPLATE_TOO_LARGE', 'La plantilla excede el tamaño permitido.')
  const blocks = Array.isArray(body.blocks) ? body.blocks : (err('BLOCKS_INVALID', 'La lista de bloques no es válida.'), [])
  if (blocks.length > TEMPLATE_LIMITS.blocks) err('TOO_MANY_BLOCKS', `Máximo ${TEMPLATE_LIMITS.blocks} bloques.`)
  const ids = new Set(), seen = new Map()
  blocks.forEach((b, i) => {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return err('BLOCK_INVALID', 'Bloque no válido.', i)
    for (const k of Object.keys(b)) if (!['id', 'type', 'props', 'when'].includes(k)) err('UNKNOWN_FIELD', `Campo no permitido en bloque: ${k}.`, i)
    if (typeof b.id !== 'string' || !ID.test(b.id) || ids.has(b.id)) err('BLOCK_ID', 'Identificador de bloque no válido o repetido.', i)
    ids.add(b.id)
    const def = BLOCKS[b.type]
    if (!def) return err('UNKNOWN_BLOCK', 'Tipo de bloque desconocido.', i)
    if (TEMPLATE_DOC_TYPES.includes(doc) && !def.docs.includes(doc)) err('BLOCK_NOT_FOR_DOC', `${def.label} no aplica a este documento.`, i)
    seen.set(b.type, (seen.get(b.type) ?? 0) + 1)
    if (b.when !== undefined && !CONDITIONS.includes(b.when)) err('CONDITION_INVALID', 'Condición no válida.', i)
    if (def.protected && b.when !== undefined && b.when !== 'ALWAYS') err('PROTECTED_CONDITION', `${def.label} es obligatorio y no admite condiciones.`, i)
    const props = b.props ?? {}
    if (typeof props !== 'object' || Array.isArray(props)) return err('PROPS_INVALID', 'Propiedades no válidas.', i)
    for (const [k, v] of Object.entries(props)) {
      const spec = def.props[k]
      if (!spec) { err('UNKNOWN_PROP', `Propiedad no permitida: ${k}.`, i); continue }
      if (spec.enum && !spec.enum.includes(v)) err('PROP_INVALID', `Valor no permitido en ${k}.`, i)
      if (spec.bool && typeof v !== 'boolean') err('PROP_INVALID', `${k} debe ser verdadero o falso.`, i)
      if (spec.int && !(Number.isInteger(v) && v >= spec.int[0] && v <= spec.int[1])) err('PROP_INVALID', `${k} fuera de rango.`, i)
      if (spec.text) {
        if (typeof v !== 'string' || !v.trim()) err('TEXT_INVALID', 'El texto no puede estar vacío.', i)
        else if ([...v].length > TEMPLATE_LIMITS.text) err('TEXT_TOO_LONG', `Máximo ${TEMPLATE_LIMITS.text} caracteres.`, i)
        else if (CONTROL.test(v)) err('TEXT_CONTROL', 'El texto contiene caracteres de control.', i)
        else if (FORGED.test(v)) err('TEXT_FORGES_VALUE', 'El texto no puede contener importes ni etiquetas protegidas (total, folio, cambio...).', i)
      }
    }
    if (def.props.text && props.text === undefined) err('TEXT_INVALID', 'El texto no puede estar vacío.', i)
    if (b.type === 'qr') warn('CAP_QR', 'El QR se imprime solo en impresoras ESC/POS con capacidad QR; las demás imprimen el texto.', i)
    if (b.type === 'barcode') warn('CAP_BARCODE', 'El código de barras se imprime solo en ESC/POS con capacidad; las demás imprimen el texto.', i)
    if (props.size === 'T') warn('CAP_TALL', 'La altura doble aplica en ESC/POS y en la vista previa; el controlador de Windows imprime tamaño normal.', i)
    if (b.type === 'logo') warn('CAP_LOGO', 'El logotipo requiere una impresora con impresión de imagen (raster o Windows).', i)
  })
  if (TEMPLATE_DOC_TYPES.includes(doc)) {
    for (const [type, def] of Object.entries(BLOCKS)) {
      const n = seen.get(type) ?? 0
      if (def.required?.includes(doc) && n !== 1) err(n ? 'PROTECTED_REPEATED' : 'REQUIRED_MISSING', `${def.label} es obligatorio y debe aparecer una vez.`)
      else if (def.protected && n > 1) err('PROTECTED_REPEATED', `${def.label} no puede repetirse.`)
    }
  }
  return { ok: errors.length === 0, errors, warnings }
}

const prop = (b, k) => (b.props?.[k] !== undefined ? b.props[k] : BLOCKS[b.type].props[k]?.default)
function holds(when, m) {
  switch (when ?? 'ALWAYS') {
    case 'HAS_DISCOUNT': return (m.lines ?? []).some((l) => { const d = toCents(l.discountAmount); return d !== null && d !== 0n })
    case 'CASH_PAYMENT': return (m.payments ?? []).some((p) => p.tendered != null)
    case 'IS_COPY': return Boolean(m.copy)
    case 'NOT_COPY': return !m.copy
    case 'HAS_LOGO': return Boolean(m.header?.logo)
    default: return true
  }
}

/**
 * Template + receipt model (the same model layoutReceipt reads) -> lines at `columns`. Lines are { t, b } with b a
 * bit set (1 bold, 2 double height), { logo } and { code, kind: 'QR'|'CODE128', t, b } (t is the printed text form).
 * The body must have passed validateTemplate; the caller falls back to layoutReceipt otherwise.
 */
export function layoutTemplate(model, body, columns) {
  const w = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, Number(columns) || PAPER[58].columns))
  const h = model.header ?? {}, cur = model.totals?.currency ?? null, x = model.texts ?? {}
  const out = []
  const push = (lines, b = 0) => { for (const t of lines) out.push({ t, b }) }
  const aligned = (v, a) => wrap(v, w).map((s) => (a === 'L' ? s : a === 'R' ? right(s, w) : center(s, w)))
  const flags = (bold, size) => (bold ? 1 : 0) | (size === 'T' ? 2 : 0)
  for (const blk of body.blocks) {
    if (!holds(blk.when, model)) continue
    const a = prop(blk, 'align')
    switch (blk.type) {
      case 'logo': if (h.logo) out.push({ logo: h.logo }); break
      case 'businessName': push(aligned(h.businessName, a), flags(prop(blk, 'bold'), prop(blk, 'size'))); break
      case 'address': push(aligned(h.address, a)); break
      case 'contact': push(aligned(h.phone, a)); break
      case 'taxId': push(aligned(h.taxId ? `RFC ${h.taxId}` : null, a)); break
      case 'branch': push(aligned(h.outletName, a)); break
      case 'docTitle': {
        const title = { SALE: 'VENTA', REFUND: 'DEVOLUCION', CASH_CLOSE: 'CORTE DE CAJA' }[model.kind] ?? 'DOCUMENTO'
        push(aligned(title, a), flags(true, prop(blk, 'size')))
        // The reprint mark is part of the protected title: no template can hide that a paper is a copy.
        if (model.copy) push([center('*** COPIA ***', w)], 1)
        if (model.copy && model.copyNote) push(wrap(model.copyNote, w).map((s) => center(s, w)))
        break
      }
      case 'folio':
        push(pair('Folio', model.folio?.text ?? '', w), 1)
        if (model.folio?.legacyRef) push(pair('Ref. anterior', model.folio.legacyRef, w))
        break
      case 'refundReference': for (const [label, value] of model.refs ?? []) push(pair(label, value, w)); break
      case 'dateTime': if (model.localTime) push(pair('Fecha', model.localTime, w)); break
      case 'register': if (h.terminalName) push(pair('Caja', h.terminalName, w)); break
      case 'operator': if (h.cashierName) push(pair('Cajero', h.cashierName, w)); break
      case 'items':
        for (const l of model.lines ?? []) {
          push(wrap(`${clean(l.name)}${l.variantLabel ? ` (${clean(l.variantLabel)})` : ''}`, w))
          push(pair(`  ${clean(l.quantity)}${unitSuffix(l.unit)} x ${groupAmount(l.unitPrice)}`, groupAmount(l.totalAmount), w))
          if (prop(blk, 'showSku') && l.sku) push(wrap(`SKU ${clean(l.sku)}`, w - 2).map((s) => `  ${s}`))
          const d = toCents(l.discountAmount)
          if (d !== null && d !== 0n) push(pair('  Descuento', `-${groupAmount(l.discountAmount)}`, w))
        }
        break
      case 'closeSummary': for (const [label, value] of model.rows ?? []) push(pair(label, value, w)); break
      case 'subtotal': push(pair('Subtotal', groupAmount(model.totals?.netBase), w)); break
      case 'taxes': {
        const byRate = new Map()
        for (const l of model.lines ?? []) { const c = toCents(l.taxAmount); if (c !== null && c !== 0n) byRate.set(ratePercent(l.taxRate), (byRate.get(ratePercent(l.taxRate)) ?? 0n) + c) }
        if (prop(blk, 'breakdown') && byRate.size) for (const [rate, c] of [...byRate].sort((p, q) => (p[0] < q[0] ? -1 : p[0] > q[0] ? 1 : 0))) push(pair(`Impuesto ${rate}%`, groupAmount(fromCents(c)), w))
        else push(pair('Impuestos', groupAmount(model.totals?.taxAmount), w))
        break
      }
      case 'total':
        push(pair(`TOTAL${cur ? ` ${cur}` : ''}`, withSymbol(model.totals?.totalAmount, cur), w), flags(true, prop(blk, 'size')))
        for (const [label, value] of model.totals?.extra ?? []) push(pair(label, groupAmount(value), w))
        break
      case 'payments':
        for (const p of model.payments ?? []) {
          push(pair(p.label ?? 'Pago', withSymbol(p.amount, cur), w))
          if (p.tendered != null) push(pair('Recibido', withSymbol(p.tendered, cur), w))
          if (p.change != null) push(pair('Cambio', withSymbol(p.change, cur), w))
        }
        break
      case 'separator': push([prop(blk, 'char').repeat(w)]); break
      case 'spacer': push(Array(prop(blk, 'lines')).fill('')); break
      case 'text': push(aligned(prop(blk, 'text'), a), flags(prop(blk, 'bold'), prop(blk, 'size'))); break
      case 'thanks': push(aligned(x.thanks, a)); break
      case 'promo': push(aligned(x.promo, a)); break
      case 'policies': push(aligned(x.returnPolicy, a)); break
      case 'qr': case 'barcode': {
        const value = clean(prop(blk, 'content') === 'DOCUMENT_ID' ? model.documentId : model.folio?.text)
        // Code 128 carries printable ASCII only; anything else prints as text alone.
        if (value && (blk.type === 'qr' || /^[\x20-\x7e]{1,40}$/.test(value))) for (const t of wrap(value, w).map((s) => center(s, w))) out.push({ code: value, kind: blk.type === 'qr' ? 'QR' : 'CODE128', t, b: 0 })
        break
      }
      case 'notice':
        if (model.notice) push(wrap(model.notice, w).map((s) => center(s, w)))
        if (model.documentId) push(wrap(`Id ${model.documentId}`, w).map((s) => center(s, w)))
        break
      default: break
    }
  }
  return out
}

// ---- Starter designs ------------------------------------------------------------------------------------------------
export const STARTER_DESIGNS = Object.freeze({ clasico: 'Clásico comercial', moderno: 'Moderno', minimalista: 'Minimalista', detallado: 'Detallado' })
const DESIGNS = {
  // Same order and content as layout v1 (layoutReceipt), so an untouched classic prints what Runly printed before.
  clasico: ['logo', 'businessName', 'address', 'contact', 'taxId', 'branch', ['separator'], 'docTitle', 'folio', 'refundReference', 'dateTime', 'register', 'operator', ['separator'],
    'items', 'closeSummary', ['separator', 'C'], 'subtotal', 'taxes', 'total', ['separator', 'C'], 'payments', ['separator', 'C'], 'thanks', 'promo', 'policies', 'notice'],
  moderno: ['logo', ['businessName', { size: 'T' }], 'branch', ['separator', { char: '=' }], 'docTitle', 'folio', 'refundReference', 'dateTime', 'register', ['separator', { char: '=' }],
    'items', 'closeSummary', ['separator', { char: '-' }, 'C'], 'subtotal', 'taxes', ['total', { size: 'T' }], 'payments', ['separator', { char: '=' }], 'thanks', 'qr', 'notice'],
  minimalista: [['businessName', { bold: false }], 'docTitle', 'folio', 'refundReference', 'dateTime', ['spacer'], 'items', 'closeSummary', ['spacer'], 'taxes', 'total', 'payments', ['spacer'], 'notice'],
  detallado: ['logo', 'businessName', 'address', 'contact', 'taxId', 'branch', ['separator'], 'docTitle', 'folio', 'refundReference', 'dateTime', 'register', 'operator', ['separator'],
    ['items', { showSku: true }], 'closeSummary', ['separator', 'C'], 'subtotal', ['taxes', { breakdown: true }], 'total', ['separator', 'C'], 'payments', ['separator', 'C'], 'thanks', 'promo', 'policies', 'barcode', 'notice'],
}
/**
 * Starter body for a design, document type and paper. Blocks that do not apply to the type are dropped ('C' marks a
 * separator that only commercial documents get, as in layout v1). The result is a new draft: later starter updates
 * never touch a template a company already created from it.
 */
export function starterTemplate(design, documentType, paper) {
  const spec = DESIGNS[design]
  if (!spec || !TEMPLATE_DOC_TYPES.includes(documentType) || ![58, 80].includes(paper)) return null
  const blocks = []
  for (const item of spec) {
    const [type, a, b] = Array.isArray(item) ? item : [item]
    const props = typeof a === 'object' ? a : undefined, commercialOnly = a === 'C' || b === 'C'
    if (!BLOCKS[type].docs.includes(documentType) || (commercialOnly && documentType === 'CASH_CLOSE')) continue
    blocks.push({ id: `${type}-${blocks.length + 1}`, type, ...(props ? { props } : {}) })
  }
  return { schema: TEMPLATE_SCHEMA, documentType, paper, blocks }
}

/** A fresh block of `type` with an id unique in `blocks` (editor). */
export function newBlock(type, blocks = []) {
  if (!BLOCKS[type]) return null
  const used = new Set(blocks.map((b) => b.id))
  let n = blocks.length + 1
  while (used.has(`${type}-${n}`)) n += 1
  return { id: `${type}-${n}`, type, ...(type === 'text' ? { props: { text: 'Texto' } } : {}) }
}

// ---- Import / export ------------------------------------------------------------------------------------------------
export const TEMPLATE_EXPORT = 'runly.receipt-template-export/v1'
/** Portable file: name, description and body only. Never permissions, terminals, printers, addresses or ids. */
export function exportTemplate({ name, description = null, body }) {
  return { format: TEMPLATE_EXPORT, name: clean(name).slice(0, TEMPLATE_LIMITS.name), description: description ? clean(description).slice(0, TEMPLATE_LIMITS.description) : null, body }
}
/** Parses an exported file; anything outside the three fields is refused, and the body must validate. */
export function parseTemplateImport(file, opts = {}) {
  if (!file || typeof file !== 'object' || Array.isArray(file) || file.format !== TEMPLATE_EXPORT) return { ok: false, errors: [{ code: 'IMPORT_FORMAT', message: 'El archivo no es una plantilla de Runly.' }] }
  const extra = Object.keys(file).filter((k) => !['format', 'name', 'description', 'body'].includes(k))
  if (extra.length) return { ok: false, errors: [{ code: 'IMPORT_FIELDS', message: `El archivo contiene campos no permitidos: ${extra.join(', ')}.` }] }
  const name = clean(file.name)
  if (!name || [...name].length > TEMPLATE_LIMITS.name) return { ok: false, errors: [{ code: 'IMPORT_NAME', message: 'Nombre no válido.' }] }
  const v = validateTemplate(file.body, opts)
  return v.ok ? { ok: true, name, description: file.description ? clean(file.description).slice(0, TEMPLATE_LIMITS.description) : null, body: file.body, warnings: v.warnings } : { ok: false, errors: v.errors }
}
