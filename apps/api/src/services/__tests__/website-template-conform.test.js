import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { conformTemplateDocument, nearestOption } from '../website-template-conform.js'
import { allTemplates } from '../../../../desktop/src/website/runlyTemplates/index.js'
import { normalizeWebsiteDocument } from '../website-draft-service.js'
import { isEffectProp, isValidEffect } from '../website-block-effects.js'

const definitions = new Map(createRequire(import.meta.url)('../../routes/website/block-catalog.json').blocks.map((b) => [b.type, b]))

test('nearestOption snaps across units and ignores unparsable input', () => {
  assert.equal(nearestOption('72', ['48', '56', '64', '80']), '64')
  assert.equal(nearestOption('90vh', ['', '200px', '360px', '480px', '600px', '100vh']), '100vh')
  assert.equal(nearestOption('60ch', ['', '40ch', '65ch', '768px']), '65ch')
  assert.equal(nearestOption('abc', ['1', '2']), null)
})

// Same rule the release service enforces on publish (website-release-service.js).
test('every built-in template page passes the publish rules for block props once conformed', () => {
  let checked = 0
  // Pages and the global compositions they reference (a reference is expanded when publishing, so its definition is what gets checked).
  for (const template of allTemplates) for (const page of [...template.pages, ...Object.entries(template.components ?? {}).map(([id, c]) => ({ id, page: c.page }))]) {
    const document = conformTemplateDocument(normalizeWebsiteDocument(page.page, { strict: true }))
    for (const block of Object.values(document.blocks)) {
      if (block.type === 'ComponentRefBlock') continue
      const definition = definitions.get(block.type)
      for (const [name, value] of Object.entries(block.props ?? {})) {
        if (isEffectProp(name)) { assert.ok(isValidEffect(name, value), `${template.id}/${page.id} ${block.type}.${name} is not a valid effect`); continue }
        const field = definition.fields[name]
        assert.ok(field, `${template.id}/${page.id} ${block.type}.${name} is unknown`)
        if (value == null || JSON.stringify(value) === JSON.stringify(definition.defaultProps?.[name])) continue
        if (field.type === 'select') assert.ok(field.options.includes(value), `${template.id}/${page.id} ${block.type}.${name}=${value}`)
        checked += 1
      }
    }
  }
  assert.ok(checked > 100)
})

test('theme color references keep their fallback hex for catalogs without themeColors', async () => {
  const { resolveThemeColorRefs } = await import('../website-template-conform.js')
  assert.deepEqual(resolveThemeColorRefs({ color: 'var(--atlas-color-accent, #B8956A)', _hover: { textColor: 'var(--atlas-color-fg,#1C1814)' }, label: 'var(--x)' }),
    { color: '#B8956A', _hover: { textColor: '#1C1814' }, label: 'var(--x)' })
})

test('effect keys the active catalog does not know are dropped, the rest of the effect stays', async () => {
  const { knownEffectKeys } = await import('../website-template-conform.js')
  const universal = { _bind: { type: 'object', keys: { field: {}, source: {} } } }
  assert.deepEqual(knownEffectKeys('_bind', { field: 'title', link: true }, universal), { field: 'title' })
  assert.deepEqual(knownEffectKeys('_opacity', 0.5, universal), 0.5)
})
