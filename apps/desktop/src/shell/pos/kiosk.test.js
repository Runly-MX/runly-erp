import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_LOCK_AFTER_MS, MIN_LOCK_AFTER_MS, canExitKiosk, disableKiosk, enableKiosk, lockKiosk, readKiosk, shouldLock, unlockKiosk, writeKiosk } from './kiosk.js'
import { buildPosShellNav, isShellPathAllowed } from './posShellNav.js'

const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) } }

describe('POS kiosk (F06b)', () => {
  it('stays locked across a reload and never locks a shell that is not in kiosk mode', () => {
    const storage = memory()
    let state = readKiosk(storage)
    assert.deepEqual(state, { enabled: false, locked: false, lockAfterMs: DEFAULT_LOCK_AFTER_MS })
    assert.equal(lockKiosk(state).locked, false)
    state = writeKiosk(lockKiosk(enableKiosk(state)), storage)
    assert.equal(readKiosk(storage).locked, true)
    state = writeKiosk(unlockKiosk(state), storage)
    assert.equal(readKiosk(storage).locked, false)
    assert.deepEqual(readKiosk(writeKiosk(disableKiosk(state), memory())), readKiosk(memory()))
  })

  it('idle lock needs kiosk on, not already locked and the full timeout; the timeout has a floor', () => {
    const storage = memory()
    storage.setItem('runly-pos-kiosk', JSON.stringify({ enabled: true, lockAfterMs: 1 }))
    const state = readKiosk(storage)
    assert.equal(state.lockAfterMs, MIN_LOCK_AFTER_MS)
    assert.equal(shouldLock({ state, lastActivityAt: 0, now: MIN_LOCK_AFTER_MS - 1 }), false)
    assert.equal(shouldLock({ state, lastActivityAt: 0, now: MIN_LOCK_AFTER_MS }), true)
    assert.equal(shouldLock({ state: { ...state, locked: true }, lastActivityAt: 0, now: 1e9 }), false)
    assert.equal(shouldLock({ state: { ...state, enabled: false }, lastActivityAt: 0, now: 1e9 }), false)
  })

  it('corrupt storage degrades to kiosk off; only the POS administrator may leave', () => {
    const storage = memory(); storage.setItem('runly-pos-kiosk', '{oops')
    assert.equal(readKiosk(storage).enabled, false)
    assert.equal(canExitKiosk((key) => key === 'pos.settings.manage'), true)
    assert.equal(canExitKiosk((key) => key === 'pos.caja.read'), false)
    assert.equal(canExitKiosk(undefined), false)
  })

  it('the shell menu keeps to the commercial modules and groups by section', () => {
    const moduleMap = new Map([
      ['runly.pos', { navigation: [
        { label: 'Caja', path: '/pos/caja' }, { label: 'Comandero', path: '/app/m/runly.pos/pos/comandero' },
        { label: 'Analítica', path: '/pos/analitica' }, { label: 'Administración', path: '/pos/admin' },
        { label: 'Intruso', path: '/app/m/runly.identity/identity/users' }] }],
      ['runly.catalog', { navigation: [{ label: 'Productos', path: '/' }] }],
      ['runly.identity', { navigation: [{ label: 'Usuarios', path: '/app/m/runly.identity/identity/users' }] }],
    ])
    const nav = buildPosShellNav(moduleMap)
    assert.equal(nav[0].path, '/app/m/runly.pos/pos/caja')
    assert.deepEqual(nav.map((n) => [n.label, n.section]), [['Caja', 'Ventas'], ['Comandero', 'Restaurante'], ['Analítica', 'Reportes'], ['Administración', 'Configuración'], ['Productos', 'Productos']])
    assert.equal(isShellPathAllowed('/app/m/runly.pos/pos/caja'), true)
    assert.equal(isShellPathAllowed('/app/m/runly.catalog'), true)
    for (const p of ['/app/m/runly.identity/identity/users', '/app/home', '/app/m/runly.pos-evil', '/app/profile']) assert.equal(isShellPathAllowed(p), false, p)
  })
})
