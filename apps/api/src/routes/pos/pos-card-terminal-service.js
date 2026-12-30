// Charges on card terminals. The provider decides whether there is money; Runly keeps the state of each request and applies
// an approved charge to one sale, once. A request without an answer is never repeated as a new charge: it is asked again with
// its own id, and the provider returns the one it already has.
import { decryptPassword, encryptPassword } from '../../services/smtp-service.js';
import { CardProviderError, createMercadoPagoPoint, isTestReader } from '../../services/mercado-pago-point.js';
import { CommerceError, amount, decimal } from './pos-contracts.js';

const bad = (code, message, status = 409) => new CommerceError(code, message, status);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN = ['PENDING', 'WAITING'];
const PROVIDER = 'MERCADO_PAGO';
// The provider remembers a request id for 24 hours; later, asking again could create a second charge.
const REPLAY_MS = 23 * 3_600_000;
// Money taken without a sale is shown once the cashier had time to close it.
const ORPHAN_MS = 3 * 60_000;

const FAILURE = {
  insufficient_amount: 'La tarjeta no tiene saldo suficiente.', rejected_by_issuer: 'El banco del cliente la rechazó.', card_disabled: 'La tarjeta está desactivada.',
  high_risk: 'El pago se rechazó por seguridad.', amount_limit_exceeded: 'El importe supera el límite de la tarjeta.', bad_filled_card_data: 'Los datos de la tarjeta no son correctos.',
  max_attempts_exceeded: 'Se superó el número de intentos.', required_call_for_authorize: 'El cliente debe autorizar el pago con su banco.',
  already_queued_order_on_terminal: 'La terminal ya tiene otro cobro en espera. Cancélalo en la terminal e intenta de nuevo.',
  forbidden_checking_terminal_owner: 'Esa terminal ya no pertenece a la cuenta conectada.', invalid_credentials: 'Mercado Pago ya no acepta la cuenta conectada. Un administrador debe conectarla de nuevo.',
  too_many_requests: 'Mercado Pago está recibiendo demasiadas solicitudes. Espera un momento.', usage_quota_exceeded: 'Mercado Pago está recibiendo demasiadas solicitudes. Espera un momento.',
};
const failureText = (r) => (r.state === 'DECLINED' ? FAILURE[r.failureCode] ?? 'El pago no se aprobó.' : r.state === 'REVIEW' ? 'No pudimos confirmar este cobro. Revísalo en Mercado Pago.' : null);

/** The code the sale keeps as its authorization: the tail of the provider's operation id (never 12 digits in a row). */
export const chargeCode = (externalId) => String(externalId).replace(/[^0-9a-z]/gi, '').toUpperCase().slice(-10);
const reference = (r) => (r.code ? `${r.code}${r.last4 ? ` ****${r.last4}` : ''}` : null);
const view = (r) => r && ({ id: r.id, kind: r.kind, state: r.state, amount: amount(r.amount), currency: r.currency, last4: r.last4, brand: r.brand, code: r.code, reference: reference(r), message: failureText(r),
  applied: Boolean(r.paymentId), orderId: r.orderId, terminalId: r.terminalId, deviceId: r.deviceId, createdAt: r.createdAt, approvedAt: r.approvedAt });

export function createPosCardTerminalService({ prisma, providerFor = (o) => createMercadoPagoPoint(o), now = () => Date.now() }) {
  const audit = (db, companyId, actorId, entityType, entityId, action, metadata) =>
    db.auditLog.create({ data: { companyId, actorId: actorId ?? null, moduleKey: 'runly.pos', entityType, entityId, action, metadata } });

  function client(account) {
    if (!account?.enabled || !account.encryptedToken) throw bad('CARD_ACCOUNT_REJECTED', 'No hay una cuenta de Mercado Pago conectada.');
    let token;
    try { token = decryptPassword(account.encryptedToken); } catch { throw bad('CARD_ACCOUNT_REJECTED', 'Un administrador debe conectar otra vez la cuenta de Mercado Pago.'); }
    return providerFor({ token });
  }
  const explain = (e) => {
    if (!(e instanceof CardProviderError)) return e;
    if (e.status === 401 || e.status === 403) return bad('CARD_ACCOUNT_REJECTED', FAILURE[e.code] ?? 'Mercado Pago no aceptó la cuenta. Revisa el Access Token.');
    return e.definite ? bad('CARD_PROVIDER_REFUSED', FAILURE[e.code] ?? `Mercado Pago no aceptó la solicitud (${e.code}).`) : bad('CARD_PROVIDER_UNAVAILABLE', 'Mercado Pago no respondió. Intenta de nuevo en un momento.', 503);
  };

  // ---- account and terminals -------------------------------------------------------------------------------------
  async function settings(companyId) {
    const account = await prisma.posCardAccount.findUnique({ where: { companyId_provider: { companyId, provider: PROVIDER } }, include: { readers: { where: { enabled: true }, orderBy: { externalId: 'asc' } } } });
    const connected = Boolean(account?.enabled && account.encryptedToken);
    return { connected, provider: PROVIDER, checkedAt: account?.checkedAt ?? null,
      readers: connected ? account.readers.map((r) => ({ id: r.id, name: r.externalId.split('__')[0].replaceAll('_', ' '), serial: r.externalId.split('__').at(-1), test: isTestReader(r.externalId), integrated: r.mode === 'PDV', terminalId: r.terminalId })) : [] };
  }

  async function saveReaders(tx, account, found) {
    const ids = found.map((f) => f.externalId);
    // A terminal that left the account stops charging and frees its register; its past charges keep it.
    await tx.posCardReader.updateMany({ where: { accountId: account.id, externalId: { notIn: ids } }, data: { enabled: false, terminalId: null } });
    for (const f of found) await tx.posCardReader.upsert({ where: { accountId_externalId: { accountId: account.id, externalId: f.externalId } },
      create: { companyId: account.companyId, accountId: account.id, externalId: f.externalId, mode: f.mode }, update: { mode: f.mode, enabled: true } });
  }

  async function connect(companyId, actorId, body = {}) {
    const token = String(body.accessToken ?? '').trim();
    if (!/^[\x21-\x7e]{20,400}$/.test(token)) throw bad('VALIDATION_ERROR', 'Pega el Access Token completo de Mercado Pago.', 400);
    let found;
    try { found = await providerFor({ token }).listReaders(); } catch (e) { throw explain(e); }
    const where = { companyId_provider: { companyId, provider: PROVIDER } };
    const data = { encryptedToken: encryptPassword(token), enabled: true, checkedAt: new Date(now()) };
    await prisma.$transaction(async (tx) => {
      const account = await tx.posCardAccount.upsert({ where, create: { companyId, provider: PROVIDER, ...data }, update: data });
      await saveReaders(tx, account, found);
      await audit(tx, companyId, actorId, 'pos_card_account', account.id, 'pos.card-account.connect', { provider: PROVIDER, readers: found.length });
    });
    return settings(companyId);
  }

  async function sync(companyId) {
    const account = await prisma.posCardAccount.findUnique({ where: { companyId_provider: { companyId, provider: PROVIDER } } });
    let found;
    try { found = await client(account).listReaders(); } catch (e) { throw explain(e); }
    await prisma.$transaction(async (tx) => { await saveReaders(tx, account, found); await tx.posCardAccount.update({ where: { id: account.id }, data: { checkedAt: new Date(now()) } }); });
    return settings(companyId);
  }

  async function disconnect(companyId, actorId) {
    const account = await prisma.posCardAccount.findUnique({ where: { companyId_provider: { companyId, provider: PROVIDER } } });
    if (!account?.enabled) return settings(companyId);
    if (await prisma.posCardCharge.count({ where: { companyId, OR: [{ state: { in: [...OPEN, 'REVIEW'] } }, { kind: 'CHARGE', state: 'APPROVED', paymentId: null }] } })) {
      throw bad('CARD_CHARGES_PENDING', 'Hay cobros con terminal por resolver. Ciérralos en Conciliación antes de desconectar la cuenta.');
    }
    await prisma.$transaction(async (tx) => {
      await tx.posCardReader.updateMany({ where: { accountId: account.id }, data: { terminalId: null } });
      await tx.posCardAccount.update({ where: { id: account.id }, data: { enabled: false, encryptedToken: null } });
      await audit(tx, companyId, actorId, 'pos_card_account', account.id, 'pos.card-account.disconnect', { provider: PROVIDER });
    });
    return settings(companyId);
  }

  async function assign(companyId, actorId, readerId, terminalId) {
    const row = UUID.test(readerId ?? '') ? await prisma.posCardReader.findFirst({ where: { id: readerId, companyId, enabled: true }, include: { account: true } }) : null;
    if (!row) throw bad('NOT_FOUND', 'Terminal no encontrada.', 404);
    if (terminalId != null && !(UUID.test(terminalId) && await prisma.posTerminal.findFirst({ where: { id: terminalId, companyId, deletesAt: null }, select: { id: true } }))) throw bad('NOT_FOUND', 'Caja no encontrada.', 404);
    if (await prisma.posCardCharge.count({ where: { readerId: row.id, kind: 'CHARGE', state: { in: OPEN } } })) throw bad('CARD_READER_BUSY', 'Esta terminal tiene un cobro en curso.');
    const integrated = terminalId != null;
    if ((row.mode === 'PDV') !== integrated) { try { await client(row.account).setIntegrated(row.externalId, integrated); } catch (e) { throw explain(e); } }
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
    const provider = client(row.reader.account);
    if (row.externalId) {
      try { return await settle(row, await provider.status(row.externalId)); } catch (e) { throw explain(e); }
    }
    if (now() - row.createdAt.getTime() > REPLAY_MS) return move(row, { state: 'REVIEW', failureCode: 'UNCONFIRMED' });
    try { return await settle(row, await provider.charge({ id: row.id, readerExternalId: row.reader.externalId, amount: amount(row.amount) })); } catch (e) {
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
    return { reader: reader && { id: reader.id, name: reader.externalId.split('__')[0].replaceAll('_', ' '), test: isTestReader(reader.externalId) }, charge: view(open) };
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
      if (!(e instanceof CardProviderError) || !e.definite || e.status === 401 || e.status === 403) throw explain(e);
    }
  };
  async function status(where) { return view(await refresh(await load({ ...where, kind: 'CHARGE' }))); }
  /** Asks to cancel. The answer is the provider's: if the customer paid at that moment, it comes back approved. */
  async function cancel(where) {
    let row = await refresh(await load({ ...where, kind: 'CHARGE' }));
    if (OPEN.includes(row.state) && row.externalId) { await cancelAt(row); row = await refresh(row); }
    return view(row);
  }
  async function simulate(where, approved) {
    const row = await load({ ...where, kind: 'CHARGE', state: 'WAITING' });
    if (!isTestReader(row.reader.externalId)) throw bad('FORBIDDEN', 'Solo una terminal de prueba se puede simular.', 403);
    try { await client(row.reader.account).simulate(row.externalId, approved === true); } catch (e) { throw explain(e); }
    return view(row);
  }

  /** Applies an approved charge to one payment, once. By id (web sale) or by the code the register recorded. */
  async function consume(tx, { companyId, chargeId, orderId, deviceId, code, amount: value, paymentId }) {
    // A register's sale already happened when it arrives, so a refund made meanwhile does not undo the match; it is shown apart.
    const where = deviceId ? { deviceId, code } : { id: chargeId, orderId, refunds: { none: { state: { in: ['PENDING', 'APPROVED'] } } } };
    const row = await tx.posCardCharge.findFirst({ where: { companyId, kind: 'CHARGE', state: 'APPROVED', paymentId: null, amount: amount(value), ...where } });
    if (!row) return null;
    const done = await tx.posCardCharge.updateMany({ where: { id: row.id, state: 'APPROVED', paymentId: null }, data: { paymentId, ...(deviceId ? {} : { orderId }) } });
    return done.count === 1 ? { reference: reference(row), batch: `Mercado Pago ${row.externalId}` } : null;
  }

  // ---- refunds and what a person has to look at --------------------------------------------------------------------
  /** Returns money of an approved charge through the provider. The same pending refund is asked again with its own key. */
  async function refund({ companyId, actorId, where, amount: value, note }) {
    const parent = await load({ ...where, companyId, kind: 'CHARGE', state: 'APPROVED' });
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
    if (now() - row.createdAt.getTime() > REPLAY_MS) { await move(row, { state: 'REVIEW', failureCode: 'UNCONFIRMED' }); throw bad('CARD_REFUND_UNCONFIRMED', 'No pudimos confirmar una devolución anterior. Revísala en Mercado Pago y ciérrala en Conciliación.'); }
    let r;
    try { r = await client(parent.reader.account).refund({ id: row.id, externalId: parent.externalId, paymentId: parent.externalPaymentId, amount: amount(v), full: v.eq(parent.amount) }); } catch (e) {
      // Only a first request the provider refused is known to have moved nothing.
      if (e instanceof CardProviderError && e.definite && !loose) await move(row, { state: 'DECLINED', failureCode: e.code });
      throw explain(e);
    }
    const done = await move(row, { state: 'APPROVED', externalId: r.externalId, code: chargeCode(r.externalId ?? row.id), approvedAt: new Date(now()) });
    await audit(prisma, companyId, actorId, 'pos_card_charge', row.id, 'pos.card-refund.create', { amount: amount(v), chargeId: parent.id, code: done.code });
    return view(done);
  }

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
    return (await prisma.posCardCharge.findMany({ where: attention(companyId), orderBy: { createdAt: 'desc' }, take: 200 })).map(view);
  }
  /** A person looked at the provider's account and says what happened with one Runly could not confirm. */
  async function close(companyId, actorId, id, body = {}) {
    const note = String(body.note ?? '').trim().slice(0, 300);
    if (note.length < 4) throw bad('VALIDATION_ERROR', 'Escribe qué viste en Mercado Pago.', 400);
    const row = UUID.test(id ?? '') ? await load({ id, companyId, OR: [{ state: 'REVIEW' }, { state: { in: OPEN }, createdAt: { lt: new Date(now() - 10 * 60_000) } }] }) : null;
    if (!row) throw bad('NOT_FOUND', 'Cobro no encontrado.', 404);
    const next = await prisma.posCardCharge.update({ where: { id: row.id }, data: { state: 'CANCELLED', note, decidedById: actorId } });
    await audit(prisma, companyId, actorId, 'pos_card_charge', row.id, 'pos.card-charge.close', { note, amount: amount(row.amount), from: row.state });
    return view(next);
  }

  return { settings, connect, sync, disconnect, assign, context, start, status, cancel, simulate, consume, refund, refundRecorded, pending, close };
}
