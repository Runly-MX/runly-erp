// Charges on card terminals. The provider decides whether there is money; Runly keeps the state of each request and applies
// an approved charge to one sale, once. A request without an answer is never repeated as a new charge: it is asked again with
// its own id, and the provider returns the one it already has.
import { decryptPassword, encryptPassword } from '../../services/smtp-service.js';
import { auditOperator } from '../../services/pos-people.js';
import { CardProviderError, createMercadoPagoPoint, isTestReader } from '../../services/mercado-pago-point.js';
import { createClipPinpad } from '../../services/clip-pinpad.js';
import { CommerceError, amount, decimal } from './pos-contracts.js';

const bad = (code, message, status = 409) => new CommerceError(code, message, status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN = ['PENDING', 'WAITING'];
// Without `refund` the money goes back from the provider's own account; without `replay` a charge is never sent twice.
const PROVIDERS = {
  MERCADO_PAGO: { name: 'Mercado Pago', create: createMercadoPagoPoint, refund: true, replay: true },
  CLIP: { name: 'Clip', create: createClipPinpad, refund: false, replay: false },
};
const REFUNDABLE = Object.keys(PROVIDERS).filter((k) => PROVIDERS[k].refund);
// A request still travelling is left alone this long before asking what became of it.
const IN_FLIGHT_MS = 15_000;
// The provider remembers a request id for 24 hours; later, asking again could create a second charge.
const REPLAY_MS = 23 * 3_600_000;
// Money taken without a sale is shown once the cashier had time to close it.
const ORPHAN_MS = 3 * 60_000;

const FAILURE = {
  insufficient_amount: 'La tarjeta no tiene saldo suficiente.', rejected_by_issuer: 'El banco del cliente la rechazó.', card_disabled: 'La tarjeta está desactivada.',
  high_risk: 'El pago se rechazó por seguridad.', amount_limit_exceeded: 'El importe supera el límite de la tarjeta.', bad_filled_card_data: 'Los datos de la tarjeta no son correctos.',
  max_attempts_exceeded: 'Se superó el número de intentos.', required_call_for_authorize: 'El cliente debe autorizar el pago con su banco.',
  already_queued_order_on_terminal: 'La terminal ya tiene otro cobro en espera. Cancélalo en la terminal e intenta de nuevo.',
  forbidden_checking_terminal_owner: 'Esa terminal ya no pertenece a la cuenta conectada.', invalid_credentials: 'La cuenta conectada ya no se acepta. Un administrador debe conectarla de nuevo.',
  too_many_requests: 'El servicio de la terminal está saturado. Espera un momento.', usage_quota_exceeded: 'El servicio de la terminal está saturado. Espera un momento.',
  reader_unavailable: 'La terminal no está lista. Enciéndela, abre la app PinPad y revisa que no tenga otro cobro.', withdrawn: 'El cobro no llegó a la terminal. Puedes intentar de nuevo.',
};
const provider = (r) => PROVIDERS[r.reader?.account?.provider];
const failureText = (r) => (r.state === 'DECLINED' ? FAILURE[r.failureCode] ?? 'El pago no se aprobó.' : r.state === 'REVIEW' ? `No pudimos confirmar este cobro. Revísalo en ${provider(r)?.name ?? 'la terminal'} antes de cobrar otra vez.`
  : r.failureCode === 'withdrawn' ? FAILURE.withdrawn : r.failureCode === 'cancel_at_terminal' && r.state === 'WAITING' ? 'El cobro ya empezó en la terminal. Cancélalo ahí.' : null);

/** The code the sale keeps as its authorization: the tail of the provider's operation id (never 12 digits in a row). */
export const chargeCode = (externalId) => String(externalId).replace(/[^0-9a-z]/gi, '').toUpperCase().slice(-10);
const reference = (r) => (r.code ? `${r.code}${r.last4 ? ` ****${r.last4}` : ''}` : null);
const view = (r) => r && ({ id: r.id, kind: r.kind, state: r.state, amount: amount(r.amount), currency: r.currency, last4: r.last4, brand: r.brand, code: r.code, reference: reference(r), message: failureText(r),
  provider: provider(r)?.name ?? null, refundable: Boolean(provider(r)?.refund), applied: Boolean(r.paymentId), orderId: r.orderId, terminalId: r.terminalId, deviceId: r.deviceId, createdAt: r.createdAt, approvedAt: r.approvedAt });

export function createPosCardTerminalService({ prisma, providerFor = (o) => PROVIDERS[o.provider].create(o), now = () => Date.now() }) {
  const audit = (db, companyId, actorId, entityType, entityId, action, metadata) =>
    auditOperator(db, { companyId, actorId: actorId ?? null, moduleKey: 'runly.pos', entityType, entityId, action, metadata });

  function client(account) {
    if (!account?.enabled || !account.encryptedToken) throw bad('CARD_ACCOUNT_REJECTED', 'La cuenta de esta terminal no está conectada.');
    let token;
    try { token = decryptPassword(account.encryptedToken); } catch { throw bad('CARD_ACCOUNT_REJECTED', `Un administrador debe conectar otra vez la cuenta de ${PROVIDERS[account.provider].name}.`); }
    return providerFor({ token, provider: account.provider });
  }
  const explain = (e, account) => {
    const { name } = PROVIDERS[account.provider];
    if (!(e instanceof CardProviderError)) return e;
    if (e.status === 401 || e.status === 403) return bad('CARD_ACCOUNT_REJECTED', `${name} no aceptó la cuenta. Revisa la clave que pegaste.`);
    return e.definite ? bad('CARD_PROVIDER_REFUSED', FAILURE[e.code] ?? `${name} no aceptó la solicitud (${e.code}).`) : bad('CARD_PROVIDER_UNAVAILABLE', `${name} no respondió. Intenta de nuevo en un momento.`, 503);
  };

  // ---- account and terminals -------------------------------------------------------------------------------------
  const readerName = (r, p) => (p === 'CLIP' ? 'Clip' : r.externalId.split('__')[0].replaceAll('_', ' '));
  async function settings(companyId) {
    const rows = await prisma.posCardAccount.findMany({ where: { companyId, enabled: true, encryptedToken: { not: null } }, include: { readers: { where: { enabled: true }, orderBy: { externalId: 'asc' } } } });
    return {
      accounts: Object.entries(PROVIDERS).map(([key, { name }]) => { const a = rows.find((x) => x.provider === key); return { provider: key, name, connected: Boolean(a), checkedAt: a?.checkedAt ?? null }; }),
      readers: rows.flatMap((a) => a.readers.map((r) => ({ id: r.id, provider: a.provider, name: readerName(r, a.provider), serial: r.externalId.split('__').at(-1), test: isTestReader(r.externalId), terminalId: r.terminalId }))),
    };
  }

  async function saveReaders(tx, account, found) {
    const ids = found.map((f) => f.externalId);
    // A terminal that left the account stops charging and frees its register; its past charges keep it.
    await tx.posCardReader.updateMany({ where: { accountId: account.id, externalId: { notIn: ids } }, data: { enabled: false, terminalId: null } });
    for (const f of found) await tx.posCardReader.upsert({ where: { accountId_externalId: { accountId: account.id, externalId: f.externalId } },
      create: { companyId: account.companyId, accountId: account.id, externalId: f.externalId, mode: f.mode }, update: { mode: f.mode, enabled: true } });
  }

  async function connect(companyId, actorId, body = {}) {
    const key = Object.hasOwn(PROVIDERS, body.provider ?? '') ? body.provider : null;
    if (!key) throw bad('VALIDATION_ERROR', 'Elige la empresa de tu terminal.', 400);
    const token = String(body.accessToken ?? '').trim().replace(/^basic\s+/i, '');
    if (!/^[\x21-\x7e]{20,400}$/.test(token)) throw bad('VALIDATION_ERROR', `Pega la clave completa de ${PROVIDERS[key].name}.`, 400);
    let found;
    try { found = await providerFor({ token, provider: key }).listReaders(); } catch (e) { throw explain(e, { provider: key }); }
    const where = { companyId_provider: { companyId, provider: key } };
    const data = { encryptedToken: encryptPassword(token), enabled: true, checkedAt: new Date(now()) };
    await prisma.$transaction(async (tx) => {
      const account = await tx.posCardAccount.upsert({ where, create: { companyId, provider: key, ...data }, update: data });
      await saveReaders(tx, account, found);
      await audit(tx, companyId, actorId, 'pos_card_account', account.id, 'pos.card-account.connect', { provider: key, readers: found.length });
    });
    return settings(companyId);
  }

  async function sync(companyId) {
    for (const account of await prisma.posCardAccount.findMany({ where: { companyId, enabled: true, encryptedToken: { not: null } } })) {
      let found;
      try { found = await client(account).listReaders(); } catch (e) { throw explain(e, account); }
      await prisma.$transaction(async (tx) => { await saveReaders(tx, account, found); await tx.posCardAccount.update({ where: { id: account.id }, data: { checkedAt: new Date(now()) } }); });
    }
    return settings(companyId);
  }

  async function disconnect(companyId, actorId, key) {
    const account = await prisma.posCardAccount.findFirst({ where: { companyId, provider: String(key ?? '') } });
    if (!account?.enabled) return settings(companyId);
    if (await prisma.posCardCharge.count({ where: { companyId, reader: { accountId: account.id }, OR: [{ state: { in: [...OPEN, 'REVIEW'] } }, { kind: 'CHARGE', state: 'APPROVED', paymentId: null, refunds: { none: { state: 'APPROVED' } } }] } })) {
      throw bad('CARD_CHARGES_PENDING', 'Hay cobros con terminal por resolver. Ciérralos en Conciliación antes de desconectar la cuenta.');
    }
    await prisma.$transaction(async (tx) => {
      await tx.posCardReader.updateMany({ where: { accountId: account.id }, data: { terminalId: null } });
      await tx.posCardAccount.update({ where: { id: account.id }, data: { enabled: false, encryptedToken: null } });
      await audit(tx, companyId, actorId, 'pos_card_account', account.id, 'pos.card-account.disconnect', { provider: account.provider });
    });
    return settings(companyId);
  }

  async function assign(companyId, actorId, readerId, terminalId) {
    const row = UUID.test(readerId ?? '') ? await prisma.posCardReader.findFirst({ where: { id: readerId, companyId, enabled: true }, include: { account: true } }) : null;
    if (!row) throw bad('NOT_FOUND', 'Terminal no encontrada.', 404);
    if (terminalId != null && !(UUID.test(terminalId) && await prisma.posTerminal.findFirst({ where: { id: terminalId, companyId, deletesAt: null }, select: { id: true } }))) throw bad('NOT_FOUND', 'Caja no encontrada.', 404);
    if (await prisma.posCardCharge.count({ where: { readerId: row.id, kind: 'CHARGE', state: { in: OPEN } } })) throw bad('CARD_READER_BUSY', 'Esta terminal tiene un cobro en curso.');
    const integrated = terminalId != null;
    if ((row.mode === 'PDV') !== integrated) { try { await client(row.account).setIntegrated(row.externalId, integrated); } catch (e) { throw explain(e, row.account); } }
    await prisma.$transaction(async (tx) => {
      if (terminalId) await tx.posCardReader.updateMany({ where: { companyId, terminalId, id: { not: row.id } }, data: { terminalId: null } });
      await tx.posCardReader.update({ where: { id: row.id }, data: { terminalId, mode: integrated ? 'PDV' : 'STANDALONE' } });
      await audit(tx, companyId, actorId, 'pos_card_reader', row.id, 'pos.card-reader.assign', { from: row.terminalId, to: terminalId });
    });
    return settings(companyId);
  }

  // ---- charges ---------------------------------------------------------------------------------------------------
  const full = { reader: { include: { account: true } } };
  const load = async (where) => {
    if (where.id !== undefined && !UUID.test(where.id)) throw bad('NOT_FOUND', 'Cobro no encontrado.', 404);
    const row = await prisma.posCardCharge.findFirst({ where, include: full });
    if (!row) throw bad('NOT_FOUND', 'Cobro no encontrado.', 404);
    return row;
  };
  const move = async (row, data) => {
    // Only an open request (or one a person is reviewing) moves; a final state is never rewritten by a late answer.
    await prisma.posCardCharge.updateMany({ where: { id: row.id, state: { in: [...OPEN, 'REVIEW'] } }, data });
    return prisma.posCardCharge.findUnique({ where: { id: row.id }, include: full });
  };

  async function settle(row, r) {
    const found = { externalId: r.externalId, externalPaymentId: r.paymentId, code: chargeCode(r.externalId), last4: r.last4, brand: r.brand };
    if (r.state === 'WAITING') return move(row, { ...found, state: 'WAITING' });
    if (r.state === 'REFUNDED') return move(row, { ...found, state: 'CANCELLED', failureCode: 'refunded' });
    if (r.state !== 'APPROVED') return move(row, { ...found, state: r.state, failureCode: r.detail });
    const exact = /^\d+(\.\d{1,2})?$/.test(r.amount) && decimal(r.amount).eq(row.amount) && (!r.currency || r.currency === row.currency);
    const next = await move(row, exact ? { ...found, state: 'APPROVED', failureCode: null, approvedAt: new Date(now()) } : { ...found, state: 'REVIEW', failureCode: 'AMOUNT_MISMATCH' });
    if (exact && next.state === 'APPROVED' && row.state !== 'APPROVED') await audit(prisma, row.companyId, row.requestedById, 'pos_card_charge', row.id, 'pos.card-charge.approve', { amount: amount(row.amount), orderId: row.orderId, deviceId: row.deviceId, code: next.code });
    return next;
  }

  /** Asks the provider for the truth. Without an operation id the request itself is repeated with the same key. */
  async function refresh(row, { first = false } = {}) {
    if (row.kind !== 'CHARGE' || ![...OPEN, 'REVIEW'].includes(row.state)) return row;
    const api = client(row.reader.account);
    if (row.externalId) {
      try { return await settle(row, await api.status(row.externalId)); } catch (e) { throw explain(e, row.reader.account); }
    }
    if (now() - row.createdAt.getTime() > REPLAY_MS) return move(row, { state: 'REVIEW', failureCode: 'UNCONFIRMED' });
    if (!first && !provider(row).replay) {
      // Sending it again could charge twice: it is taken back if the terminal has not seen it, otherwise a person looks.
      if (row.state === 'REVIEW' || now() - row.createdAt.getTime() < IN_FLIGHT_MS) return row;
      try { return move(row, await api.withdraw({ id: row.id, readerExternalId: row.reader.externalId }) ? { state: 'CANCELLED', failureCode: 'withdrawn' } : { state: 'REVIEW', failureCode: 'UNCONFIRMED' }); } catch (e) {
        if (e instanceof CardProviderError) return row;
        throw e;
      }
    }
    try { return await settle(row, await api.charge({ id: row.id, readerExternalId: row.reader.externalId, amount: amount(row.amount) })); } catch (e) {
      if (!(e instanceof CardProviderError)) throw e;
      // Refused on the first try: nothing was created. Refused later: the first one may exist, so a person looks.
      if (e.definite && first) return move(row, { state: 'DECLINED', failureCode: e.code });
      if (e.definite && e.status !== 401 && e.status !== 403 && e.status !== 429) return move(row, { state: 'REVIEW', failureCode: 'UNCONFIRMED' });
      return row;
    }
  }

  async function readerOf(companyId, terminalId) {
    const row = UUID.test(terminalId ?? '') ? await prisma.posCardReader.findFirst({ where: { companyId, terminalId, enabled: true, account: { enabled: true, encryptedToken: { not: null } } }, include: { account: true } }) : null;
    return row;
  }
  const subject = ({ companyId, orderId, deviceId, attemptId }) => (deviceId ? { companyId, deviceId, attemptId } : { companyId, orderId });
  /** The request of this sale that still matters: in progress, or approved and neither applied nor returned. `used`: codes the register already has in this sale. */
  const unfinished = (who) => prisma.posCardCharge.findFirst({ where: { ...subject(who), kind: 'CHARGE', OR: [{ state: { in: OPEN } }, { state: 'APPROVED', paymentId: null, refunds: { none: { state: { in: ['PENDING', 'APPROVED'] } } }, ...(who.used?.length ? { code: { notIn: who.used } } : {}) }] }, orderBy: { createdAt: 'desc' }, include: full });

  /** What the charge screen needs before offering the terminal. */
  async function context(who) {
    const [reader, open] = await Promise.all([readerOf(who.companyId, who.terminalId), unfinished(who)]);
    return { reader: reader && { id: reader.id, name: readerName(reader, reader.account.provider), test: isTestReader(reader.externalId) }, charge: view(open) };
  }

  async function start({ companyId, actorId, terminalId, orderId = null, deviceId = null, attemptId = null, used = [], amount: value, currency = 'MXN' }) {
    let v;
    try { v = decimal(value); } catch { v = null; }
    if (!v || !v.isFinite() || v.lte(0) || v.decimalPlaces() > 2 || v.gte(1e10)) throw bad('VALIDATION_ERROR', 'Importe inválido.', 400);
    if (currency !== 'MXN') throw bad('CARD_CURRENCY', 'La terminal solo cobra en pesos mexicanos.');
    const who = { companyId, orderId, deviceId, attemptId };
    const again = await unfinished({ ...who, used });
    if (again) return view(await refresh(again)); // a second click, a reload or another tab: the same charge, never one more
    const reader = await readerOf(companyId, terminalId);
    if (!reader) throw bad('CARD_READER_NOT_ASSIGNED', 'Esta caja no tiene una terminal conectada.');
    const busy = await prisma.posCardCharge.findFirst({ where: { readerId: reader.id, kind: 'CHARGE', state: { in: OPEN } }, include: full });
    if (busy) {
      let left = await refresh(busy);
      // One whose answer never arrived and nobody waits for any more is cancelled so it does not hold the terminal.
      if (OPEN.includes(left.state) && left.externalId && now() - left.createdAt.getTime() > 5 * 60_000) { await cancelAt(left).catch(() => {}); left = await refresh(left); }
      if (OPEN.includes(left.state)) throw bad('CARD_READER_BUSY', 'La terminal está atendiendo otro cobro. Termínalo o cancélalo primero.');
    }
    client(reader.account); // a credential that cannot be read fails here, before a request exists
    let row;
    try {
      row = await prisma.posCardCharge.create({ data: { ...who, readerId: reader.id, terminalId, amount: amount(v), currency, requestedById: actorId ?? null }, include: full });
    } catch (e) {
      if (e?.code === 'P2002') throw bad('CARD_READER_BUSY', 'La terminal está atendiendo otro cobro. Termínalo o cancélalo primero.');
      throw e;
    }
    return view(await refresh(row, { first: true }));
  }

  const cancelAt = async (row) => {
    try { await client(row.reader.account).cancel(row.externalId, `cancel-${row.id}`); } catch (e) {
      // Already paid, cancelled or expired: the status read that follows says which.
      if (!(e instanceof CardProviderError) || !e.definite || e.status === 401 || e.status === 403) throw explain(e, row.reader.account);
    }
  };
  async function status(where) { return view(await refresh(await load({ ...where, kind: 'CHARGE' }))); }
  /** Asks to cancel. The answer is the provider's: if the customer paid at that moment, it comes back approved. */
  async function cancel(where) {
    let row = await refresh(await load({ ...where, kind: 'CHARGE' }));
    if (OPEN.includes(row.state) && row.externalId) { await cancelAt(row); row = await refresh(row); if (row.state === 'WAITING') row = await move(row, { failureCode: 'cancel_at_terminal' }); }
    return view(row);
  }
  async function simulate(where, approved) {
    const row = await load({ ...where, kind: 'CHARGE', state: 'WAITING' });
    if (!isTestReader(row.reader.externalId)) throw bad('FORBIDDEN', 'Solo una terminal de prueba se puede simular.', 403);
    try { await client(row.reader.account).simulate(row.externalId, approved === true); } catch (e) { throw explain(e, row.reader.account); }
    return view(row);
  }

  /** Applies an approved charge to one payment, once. By id (web sale) or by the code the register recorded. */
  async function consume(tx, { companyId, chargeId, orderId, deviceId, code, amount: value, paymentId }) {
    // A register's sale already happened when it arrives, so a refund made meanwhile does not undo the match; it is shown apart.
    const where = deviceId ? { deviceId, code } : { id: chargeId, orderId, refunds: { none: { state: { in: ['PENDING', 'APPROVED'] } } } };
    const row = await tx.posCardCharge.findFirst({ where: { companyId, kind: 'CHARGE', state: 'APPROVED', paymentId: null, amount: amount(value), ...where }, include: full });
    if (!row) return null;
    const done = await tx.posCardCharge.updateMany({ where: { id: row.id, state: 'APPROVED', paymentId: null }, data: { paymentId, ...(deviceId ? {} : { orderId }) } });
    return done.count === 1 ? { reference: reference(row), batch: `${provider(row).name} ${row.externalId}` } : null;
  }

  // ---- refunds and what a person has to look at --------------------------------------------------------------------
  /** Returns money of an approved charge through the provider. The same pending refund is asked again with its own key. */
  async function refund({ companyId, actorId, where, amount: value, note }) {
    const parent = await load({ ...where, companyId, kind: 'CHARGE', state: 'APPROVED' });
    if (!provider(parent).refund) throw bad('CARD_PROVIDER_REFUSED', `${provider(parent).name} no permite devolver desde Runly. Haz la devolución en tu cuenta o terminal de ${provider(parent).name}.`);
    const v = decimal(value ?? parent.amount);
    if (!v.isFinite() || v.lte(0) || v.decimalPlaces() > 2) throw bad('VALIDATION_ERROR', 'Importe inválido.', 400);
    // Returned but not recorded in a refund yet (the answer was lost): it is the same money, not another refund.
    const loose = await prisma.posCardCharge.findFirst({ where: { parentId: parent.id, kind: 'REFUND', refundId: null, state: { in: ['PENDING', 'APPROVED'] } }, orderBy: { createdAt: 'desc' }, include: full });
    if (loose && !decimal(loose.amount).eq(v)) throw bad('CARD_REFUND_PENDING', `Ya se devolvieron ${amount(loose.amount)} de esta tarjeta sin registrar. Registra primero esa devolución por el mismo importe.`);
    if (loose?.state === 'APPROVED') return view(loose);
    let row = loose;
    if (!row) {
      const before = await prisma.posCardCharge.aggregate({ where: { parentId: parent.id, kind: 'REFUND', state: { in: ['PENDING', 'APPROVED'] } }, _sum: { amount: true } });
      if (decimal(before._sum.amount ?? 0).plus(v).gt(parent.amount)) throw bad('VALIDATION_ERROR', 'El importe supera lo que queda por devolver de esta tarjeta.', 400);
      try {
        row = await prisma.posCardCharge.create({ data: { companyId, readerId: parent.readerId, kind: 'REFUND', parentId: parent.id, terminalId: parent.terminalId, orderId: parent.orderId, amount: amount(v), currency: parent.currency, last4: parent.last4, brand: parent.brand, note: note ?? null, requestedById: actorId ?? null }, include: full });
      } catch (e) { if (e?.code === 'P2002') throw bad('CARD_REFUND_PENDING', 'Ya hay una devolución de esta tarjeta en curso.'); throw e; }
    }
    if (now() - row.createdAt.getTime() > REPLAY_MS) { await move(row, { state: 'REVIEW', failureCode: 'UNCONFIRMED' }); throw bad('CARD_REFUND_UNCONFIRMED', 'No pudimos confirmar una devolución anterior. Revísala en tu cuenta y ciérrala en Conciliación.'); }
    let r;
    try { r = await client(parent.reader.account).refund({ id: row.id, externalId: parent.externalId, paymentId: parent.externalPaymentId, amount: amount(v), full: v.eq(parent.amount) }); } catch (e) {
      // Only a first request the provider refused is known to have moved nothing.
      if (e instanceof CardProviderError && e.definite && !loose) await move(row, { state: 'DECLINED', failureCode: e.code });
      throw explain(e, parent.reader.account);
    }
    const done = await move(row, { state: 'APPROVED', externalId: r.externalId, code: chargeCode(r.externalId ?? row.id), approvedAt: new Date(now()) });
    await audit(prisma, companyId, actorId, 'pos_card_charge', row.id, 'pos.card-refund.create', { amount: amount(v), chargeId: parent.id, code: done.code });
    return view(done);
  }

  /** Whether the money of this payment can go back to the card from Runly. */
  const refundable = async (companyId, paymentId) => Boolean(await prisma.posCardCharge.findFirst({ where: { companyId, kind: 'CHARGE', state: 'APPROVED', paymentId, reader: { account: { provider: { in: REFUNDABLE } } } }, select: { id: true } }));

  /** Links the provider refunds of these payments to the refund just recorded (inside its transaction). */
  async function refundRecorded(tx, { companyId, refundId, payments }) {
    for (const p of payments) {
      const parent = await tx.posCardCharge.findFirst({ where: { companyId, kind: 'CHARGE', paymentId: p.paymentId }, select: { id: true } });
      if (parent) await tx.posCardCharge.updateMany({ where: { parentId: parent.id, kind: 'REFUND', state: 'APPROVED', refundId: null, amount: amount(p.amount) }, data: { refundId } });
    }
  }

  const attention = (companyId) => ({ companyId, OR: [{ state: 'REVIEW' }, { kind: 'CHARGE', state: 'APPROVED', paymentId: null, approvedAt: { lt: new Date(now() - ORPHAN_MS) }, refunds: { none: { state: 'APPROVED' } } },
    { kind: 'REFUND', state: 'APPROVED', refundId: null, approvedAt: { lt: new Date(now() - ORPHAN_MS) }, parent: { paymentId: { not: null } } },
    { state: { in: OPEN }, createdAt: { lt: new Date(now() - 10 * 60_000) } }] });
  /** Charges with money or doubt and no sale. Old open ones are asked first, so most of them solve themselves. */
  async function pending(companyId) {
    const stale = await prisma.posCardCharge.findMany({ where: { companyId, kind: 'CHARGE', state: 'WAITING', createdAt: { lt: new Date(now() - 10 * 60_000) } }, include: full, take: 10 });
    await Promise.all(stale.map((r) => refresh(r).catch(() => null)));
    return (await prisma.posCardCharge.findMany({ where: attention(companyId), orderBy: { createdAt: 'desc' }, take: 200, include: full })).map(view);
  }
  /** A person looked at the provider's account and says what happened with one Runly could not confirm. */
  async function close(companyId, actorId, id, body = {}) {
    const note = String(body.note ?? '').trim().slice(0, 300);
    if (note.length < 4) throw bad('VALIDATION_ERROR', 'Escribe qué viste en tu cuenta.', 400);
    const row = UUID.test(id ?? '') ? await load({ id, companyId, OR: [{ state: 'REVIEW' }, { state: { in: OPEN }, createdAt: { lt: new Date(now() - 10 * 60_000) } },
      { kind: 'CHARGE', state: 'APPROVED', paymentId: null, approvedAt: { lt: new Date(now() - ORPHAN_MS) }, reader: { account: { provider: { notIn: REFUNDABLE } } } }] }) : null;
    if (!row) throw bad('NOT_FOUND', 'Cobro no encontrado.', 404);
    // A sale may take it at this very moment: then there is nothing to close.
    const done = await prisma.posCardCharge.updateMany({ where: { id: row.id, state: row.state, paymentId: null }, data: { state: 'CANCELLED', note, decidedById: actorId } });
    if (!done.count) throw bad('INVALID_TRANSITION', 'Este cobro acaba de cambiar. Actualiza la lista.');
    await audit(prisma, companyId, actorId, 'pos_card_charge', row.id, 'pos.card-charge.close', { note, amount: amount(row.amount), from: row.state });
    return view(await load({ id: row.id, companyId }));
  }

  return { settings, connect, sync, disconnect, assign, context, start, status, cancel, simulate, consume, refund, refundable, refundRecorded, pending, close };
}
