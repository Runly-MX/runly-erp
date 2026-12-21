import test from 'node:test'
import assert from 'node:assert/strict'
import { draftType, sectionForMode, supportsTemplate, SITE_TYPES } from '../websiteMode.js'
import { editableSections } from '../editableSections.js'
import { describeCode } from '../websiteErrors.js'

test('the saved draft wins in both directions, with a legacy fallback', () => {
  assert.equal(draftType(), 'website')
  assert.equal(draftType({ siteType: 'blog' }), 'blog')
  assert.equal(draftType({ siteType: 'website', draftIdentity: { siteType: 'ecommerce' } }), 'ecommerce')
  assert.equal(draftType({ siteType: 'ecommerce', draftIdentity: { siteType: 'landing' } }), 'landing')
  assert.equal(describeCode('store_block_requires_ecommerce').blocker, true)
})

test('template compatibility includes secondary pages, independent of the template name', () => {
  const page = type => ({ page: { blocks: { part: { type } } } })
  const registry = new Set(['TextElementBlock'])
  const template = { pages: [page('TextElementBlock'), page('CartPageBlock')] }
  assert.equal(supportsTemplate(template, registry), false)
  registry.add('CartPageBlock')
  assert.equal(supportsTemplate(template, registry), true)
})

test('template compatibility looks through global composition references to their definitions', () => {
  const registry = new Set(['TextElementBlock'])
  const template = { pages: [{ page: { blocks: { r: { type: 'ComponentRefBlock' } } } }], components: { pie: { page: { blocks: { n: { type: 'NavbarBlock' } } } } } }
  assert.equal(supportsTemplate(template, registry), false)
  registry.add('NavbarBlock')
  assert.equal(supportsTemplate(template, registry), true)
})

for (const { value: type } of SITE_TYPES) {
  test(type + ' exposes the appropriate sections and independent, editable layouts', () => {
    for (const key of ['catalog', 'orders', 'payments']) assert.equal(sectionForMode(key, type), type === 'ecommerce')
    for (const key of ['pages', 'forms', 'settings', 'publishing']) assert.equal(sectionForMode(key, type), true)
    for (const template of editableSections(type, ['/contacto', '/productos'])) {
      const tree = template.build()
      const visited = new Set()
      function visit(id) {
        assert.ok(!visited.has(id))
        visited.add(id)
        const node = tree.blocks[id]
        assert.equal(node.id, id)
        assert.ok(['BoxBlock', 'TextElementBlock', 'ButtonElementBlock'].includes(node.type))
        if (node.type === 'ButtonElementBlock') assert.equal(node.props.href, type === 'ecommerce' ? '/productos' : '/contacto')
        for (const ids of Object.values(node.children)) ids.forEach(visit)
      }
      tree.rootIds.forEach(visit)
      assert.equal(visited.size, Object.keys(tree.blocks).length)
      const root = tree.blocks[tree.rootIds[0]]
      assert.equal(root.props.mobileLayout, 'column')
      root.props.gap = 999
      assert.notEqual(template.build().blocks[root.id].props.gap, 999)
    }
  })
}

test('blank sites never receive links to pages that do not exist', () => {
  for (const template of editableSections('ecommerce')) {
    assert.ok(!Object.values(template.build().blocks).some(block => block.props.href))
  }
})
