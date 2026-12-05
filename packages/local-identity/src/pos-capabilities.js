// POS offline capability matrix (F01-C preparation only: no commercial operation is implemented here).
// mode: how the capability may run; needs: extra local conditions the POS runtime will enforce in F02+.
import { MODES } from './policy.js'

export const POS_CAPABILITY_MATRIX = Object.freeze([
  { capability: 'pos.terminal.use', mode: MODES.OFFLINE_AUTHORIZED, needs: ['provisioned terminal', 'branch in grant'] },
  { capability: 'pos.session.open', mode: MODES.OFFLINE_AUTHORIZED, needs: ['operator PIN', 'opening float recorded'] },
  { capability: 'pos.session.close', mode: MODES.OFFLINE_AUTHORIZED, needs: ['operator PIN', 'sealed close; reconciled on sync'] },
  { capability: 'pos.catalog.read', mode: MODES.OFFLINE_AUTHORIZED, needs: ['read grace applies after expiry'] },
  { capability: 'pos.sale.create', mode: MODES.OFFLINE_AUTHORIZED, needs: ['open session', 'terminal folio series (ADR-05)', 'permanent commercial identity'] },
  { capability: 'pos.discount.apply', mode: MODES.OFFLINE_AUTHORIZED, needs: ['limit per operator in grant', 'supervisor PIN above limit'] },
  { capability: 'pos.return.create', mode: MODES.OFFLINE_AUTHORIZED, needs: ['only sales of the local journal', 'supervisor PIN', 'amount limit'] },
  { capability: 'pos.return.foreign', mode: MODES.ONLINE_ONLY, needs: ['sale from another terminal needs the central record'] },
  { capability: 'pos.history.read', mode: MODES.OFFLINE_AUTHORIZED, needs: ['local journal only', 'retention limit'] },
  { capability: 'pos.print', mode: MODES.OFFLINE_AUTHORIZED, needs: ['reprint audited'] },
  { capability: 'pos.cash.movement', mode: MODES.OFFLINE_AUTHORIZED, needs: ['supervisor PIN', 'amount limit'] },
  { capability: 'pos.reconcile', mode: MODES.ONLINE_ONLY, needs: ['central authority'] },
  { capability: 'pos.price.override', mode: MODES.ONLINE_ONLY, needs: ['not delegated offline in v1'] },
  { capability: 'device.recover', mode: MODES.OFFLINE_AUTHORIZED, needs: ['supervisor', 'export of pending operations only'] },
])
