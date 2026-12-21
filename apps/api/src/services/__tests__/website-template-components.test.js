import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeComponentDefinitions, retargetComponentRefs, templateComponentDefinitions } from '../website-template-components.js'

const doc = (text) => ({ schemaVersion: 1, id: 'c', slug: '/', title: 'c', visibility: 'public', regions: { main: { id: 'main', children: ['a'] } },
  blocks: { a: { id: 'a', type: 'BoxBlock', name: 'Pie', props: { gap: 8 }, children: { children: ['b'] } }, b: { id: 'b', type: 'TextElementBlock', props: { text } } } })
const footer = templateComponentDefinitions({ footer: { name: 'Pie', page: doc('Hecho a mano') } }).footer

test('template components: a one-root document becomes a portable section', () => {
  assert.deepEqual(footer, { name: 'Pie', section: { type: 'BoxBlock', props: { gap: 8 }, children: { children: [{ type: 'TextElementBlock', props: { text: 'Hecho a mano' } }] } } })
})

test('template components: new ids are added, identical ones reused whatever the key order, existing ones never overwritten', () => {
  const first = mergeComponentDefinitions({}, { footer })
  assert.deepEqual([first.added, first.renamed, first.errors], [['footer'], {}, []])
  // Postgres jsonb returns keys in another order: still the same definition, nothing to install.
  const stored = JSON.parse(JSON.stringify({ footer: { section: footer.section, name: 'Pie' } }))
  assert.deepEqual(mergeComponentDefinitions(stored, { footer }).added, [])
  // The site edited its footer: the template's one installs beside it and the edit survives.
  const edited = { footer: { ...footer, name: 'Mi pie' } }
  const again = mergeComponentDefinitions(edited, { footer })
  assert.deepEqual([again.added, again.renamed, again.components.footer.name], [['footer-2'], { footer: 'footer-2' }, 'Mi pie'])
  // A second reinstall reuses footer-2 instead of piling up copies.
  assert.deepEqual(mergeComponentDefinitions(again.components, { footer }).renamed, { footer: 'footer-2' })
  assert.deepEqual(mergeComponentDefinitions(again.components, { footer }).added, [])
})

test('template components: references follow the chosen ids and missing ones are reported', () => {
  const page = { blocks: { r: { id: 'r', type: 'ComponentRefBlock', props: { componentId: 'footer' } }, x: { id: 'x', type: 'ComponentRefBlock', props: { componentId: 'ghost' } } } }
  assert.deepEqual(retargetComponentRefs(page, { footer: 'footer-2' }, { 'footer-2': footer }), ['ghost'])
  assert.equal(page.blocks.r.props.componentId, 'footer-2')
  assert.equal(mergeComponentDefinitions({}, { Bad: footer }).errors[0].code, 'component_id_invalid')
})
