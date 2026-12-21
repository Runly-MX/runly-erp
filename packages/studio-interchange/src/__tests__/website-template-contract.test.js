import test from 'node:test'
import assert from 'node:assert/strict'
import { checkTemplateCompatibility, describeBuiltInTemplate, describeWebsitePackage, TEMPLATE_SITE_MODES } from '../website-template-contract.js'

const doc = (blocks) => ({ blocks })
const builtIn = {
  id: 'atlas-demo', version: '1.2.0', siteModes: ['ecommerce'], builder: { min: '0.15.0' }, label: 'Demo', description: 'x', cover: '/c.webp',
  themeTokens: { font: { heading: "'Cormorant Garamond', serif", sans: "'DM Sans', sans-serif" } },
  pages: [
    { id: 'home', label: 'Inicio', routePath: '/', required: true, page: doc({ a: { type: 'ProductCollectionBlock', props: {} }, b: { type: 'ContactFormBlock', props: { formId: '__runly_contact_form__' } } }) },
    { id: 'blog', label: 'Diario', routePath: '/diario', page: doc({ c: { type: 'PostCollectionBlock', props: { fontFamily: "'Lora', serif" } } }) },
  ],
  compositions: [{ name: 'Hero', kind: 'section', fragment: doc({ d: { type: 'TextElementBlock', props: { _bind: { source: 'product', field: 'title' } } } }) }],
}

test('a built-in template describes with the Hub manifest names: modes, Atlas minimum, pages, bindings, dependencies, forms, fonts', () => {
  const d = describeBuiltInTemplate(builtIn)
  assert.equal(d.origin, 'builtin'); assert.equal(d.version, '1.2.0'); assert.deepEqual(d.siteModes, ['ecommerce']); assert.equal(d.builder.min, '0.15.0')
  assert.deepEqual(d.pages.map((p) => p.path), ['/', '/diario'])
  assert.deepEqual(d.navigation, [{ label: 'Inicio', path: '/' }, { label: 'Diario', path: '/diario' }])
  assert.deepEqual(d.bindings, ['post', 'product']); assert.deepEqual(d.dependencies, ['blog', 'catalog', 'forms'])
  assert.deepEqual(d.forms, ['__runly_contact_form__'])
  assert.deepEqual(d.fonts, ["'Cormorant Garamond', serif", "'DM Sans', sans-serif", "'Lora', serif"])
  assert.deepEqual(d.compositions, [{ name: 'Hero', kind: 'section' }])
})

test('historical built-ins (no contract fields) install anywhere, as before', () => {
  const d = describeBuiltInTemplate({ id: 'atlas-old', label: 'Old', pages: [{ id: 'home', label: 'Inicio', routePath: '/', page: doc({}) }] })
  assert.equal(d.version, null); assert.deepEqual(d.siteModes, TEMPLATE_SITE_MODES)
  assert.deepEqual(checkTemplateCompatibility(d, { atlasVersion: '0.14.0', siteType: 'blog' }), [])
})

test('compatibility: Atlas minimum, site mode and routes', () => {
  const d = describeBuiltInTemplate(builtIn)
  assert.deepEqual(checkTemplateCompatibility(d, { atlasVersion: '0.15.0', siteType: 'ecommerce' }), [])
  assert.deepEqual(checkTemplateCompatibility(d, { atlasVersion: '0.14.0', siteType: 'website' }).map((i) => i.code), ['builder_unsupported', 'site_mode_unsupported'])
  assert.deepEqual(checkTemplateCompatibility(d, { atlasVersion: '0.16.1' }), [])
  const dup = { ...d, pages: [...d.pages, { ...d.pages[0] }] }
  assert.deepEqual(checkTemplateCompatibility(dup).map((i) => i.code), ['pages_invalid'])
})

test('a Developer Hub package describes from its manifest', () => {
  const manifest = { siteKind: 'landing', builder: { name: '@raulbellosom/atlas-web-builder', min: '0.14.0' }, title: 'Nexo', summary: '', assetPolicy: 'packaged', assets: [{}], forms: ['__runly_contact_form__'],
    pages: [{ path: '/', file: 'pages/home.json', title: 'Inicio', isHome: true }] }
  const d = describeWebsitePackage({ manifest, content: { theme: { fonts: { heading: 'Lora' } } } }, { id: 'acme/nexo', version: '2.0.1' })
  assert.equal(d.origin, 'package'); assert.deepEqual(d.siteModes, ['landing']); assert.equal(d.builder.min, '0.14.0')
  assert.deepEqual(d.pages, [{ id: 'home', title: 'Inicio', path: '/', isHome: true, required: true }]); assert.deepEqual(d.fonts, ['Lora'])
  assert.deepEqual(checkTemplateCompatibility(d, { atlasVersion: '0.14.0' }), [])
})
