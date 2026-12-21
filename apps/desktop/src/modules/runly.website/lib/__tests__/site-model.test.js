import test from 'node:test'
import assert from 'node:assert/strict'
import { STATUS, describeSite, publicationKind, resolveCapability, resolveSections, themeStage, visibleSections, SECTION_RULES } from '../siteModel.js'

const allowed = Object.fromEntries(Object.keys(SECTION_RULES).map((id) => [id, { allowed: true }]))
const site = (extra = {}) => ({ id: 's', lifecycle: 'draft', siteType: 'website', ...extra })

test('capability reasons map to a status', () => {
  assert.equal(resolveCapability({ allowed: true }).status, STATUS.available)
  assert.equal(resolveCapability({ allowed: false, reason: { code: 'permission_denied' } }).status, STATUS.blocked)
  assert.equal(resolveCapability({ allowed: false, reason: { code: 'isolation_required' } }).status, STATUS.needsConfig)
  assert.equal(resolveCapability({ allowed: false, reason: { code: 'lifecycle_state' } }).status, STATUS.readOnly)
  assert.equal(resolveCapability({ allowed: false, reason: { code: 'whatever' } }).status, STATUS.unavailable)
})

test('store sections: not applicable outside ecommerce, orders stay as history', () => {
  const r = resolveSections({ site: site(), caps: { sections: allowed } })
  assert.equal(r.catalog.status, STATUS.notApplicable)
  assert.equal(r.orders.status, STATUS.historical)
  assert.equal(resolveSections({ site: site({ siteType: 'ecommerce' }), caps: { sections: allowed } }).catalog.status, STATUS.available)
})

test('an imported ZIP keeps the Atlas draft reachable but never as operative', () => {
  const zipSite = site({ activeReleaseId: 'r', publicationKind: 'dist' })
  assert.equal(publicationKind(zipSite), 'dist')
  const r = resolveSections({ site: zipSite, caps: { sections: allowed } })
  for (const id of ['pages', 'blog', 'appearance', 'forms']) { assert.equal(r[id].status, STATUS.historical); assert.equal(r[id].group, 'draft') }
  assert.equal(r.domains.status, STATUS.available)
  assert.equal(describeSite(zipSite).draftSource, 'atlas')
})

test('an Atlas publication and a template change nothing about the source', () => {
  const r = resolveSections({ site: site({ activeReleaseId: 'r', publicationKind: 'builder' }), caps: { sections: allowed } })
  assert.equal(r.pages.status, STATUS.available)
})

test('permissions block, archived becomes read only, history survives a type change', () => {
  const denied = { ...allowed, forms: { allowed: false, reason: { code: 'permission_denied' } } }
  const r = resolveSections({ site: site({ lifecycle: 'archived', siteType: 'ecommerce' }), caps: { sections: denied } })
  assert.equal(r.forms.status, STATUS.blocked)
  assert.equal(r.pages.status, STATUS.readOnly)
  assert.equal(r.orders.status, STATUS.historical)
  assert.ok(!visibleSections(r, ['forms', 'pages']).includes('forms'))
})

test('theme stage separates saved, chosen in the draft and published', () => {
  assert.equal(themeStage({ themeId: 'a', draftThemeId: 'b', hasRelease: true, themePending: false }), 'saved')
  assert.equal(themeStage({ themeId: 'a', draftThemeId: 'a', hasRelease: false, themePending: false }), 'draft')
  assert.equal(themeStage({ themeId: 'a', draftThemeId: 'a', hasRelease: true, themePending: true }), 'draft')
  assert.equal(themeStage({ themeId: 'a', draftThemeId: 'a', hasRelease: true, themePending: false }), 'published')
})
