// The outlet and register this person works in, kept per user and company in this browser. The POS menu follows it,
// so every change is announced.
import { selectionKey } from './retailRules.js'

const EVENT = 'runly:pos-selection'
const NONE = { outletId: null, terminalId: null }

export function readSelection(userId, companyId) {
  try {
    const value = JSON.parse(localStorage.getItem(selectionKey(userId, companyId)) ?? 'null')
    return value && typeof value === 'object' ? { outletId: value.outletId ?? null, terminalId: value.terminalId ?? null } : NONE
  } catch {
    return NONE
  }
}

export function writeSelection(userId, companyId, value) {
  try {
    const key = selectionKey(userId, companyId)
    if (value.outletId) localStorage.setItem(key, JSON.stringify(value))
    else localStorage.removeItem(key)
  } catch { /* private mode: selection lasts for this tab only */ }
  window.dispatchEvent(new Event(EVENT))
}

export function subscribeSelection(onChange) {
  window.addEventListener(EVENT, onChange)
  window.addEventListener('storage', onChange)
  return () => { window.removeEventListener(EVENT, onChange); window.removeEventListener('storage', onChange) }
}
