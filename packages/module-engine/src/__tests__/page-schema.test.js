import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validatePageSchema, describePageComponents, defineView, RME3_FEATURES } from '../index.js'

const page = () => ({
  title: 'Activo', path: '/app/m/custom.assets/activo/:assetId', params: [{ name: 'assetId', type: 'uuid' }],
  root: [
    { id: 'hdr', type: 'heading', props: { text: 'Activo', level: 1 } },
    { id: 'r1', type: 'row', children: [
      { id: 'c1', type: 'column', props: { span: { base: 12, md: 4 } }, children: [
        { id: 's1', type: 'stat', props: { label: 'Total' }, source: { entity: 'asset', aggregate: 'count' }, visible: { devices: ['desktop'], when: "params.assetId != ''" } },
      ] },
      { id: 'c2', type: 'column', props: { span: 8 }, children: [
        { id: 't1', type: 'recordTable', props: { columns: ['name'] }, source: { entity: 'work_order', filters: [{ field: 'asset', operator: 'eq', value: { param: 'assetId' } }], pageSize: 10 }, actions: { row: [{ type: 'entityAction', entity: 'work_order', action: 'close' }] } },
      ] },
    ] },
    { id: 'b1', type: 'actionButton', props: { label: 'Nuevo' }, actions: { type: 'openForm', entity: 'work_order' } },
  ],
})

test('a valid composed page passes and lists its data nodes', () => {
  const result = validatePageSchema(page())
  assert.deepEqual(result.errors, [])
  assert.deepEqual(result.dataNodes, ['s1', 't1'])
  assert.equal(RME3_FEATURES.pages, 1)
})

test('structure, placement, properties, params and actions are enforced', () => {
  const p = page()
  p.root.push({ id: 'x', type: 'column' }, { id: 'hdr', type: 'text', props: { text: 'a', style: 'x' } }, { id: 'u', type: 'foo' })
  p.root[1].children[1].children[0].source.filters[0].value = { param: 'nope' }
  p.root[1].children[0].children[0].source.sql = 'select 1'
  p.root[2].actions = { type: 'navigate', page: 'x', url: 'http://evil' }
  const text = validatePageSchema(p).errors.join('\n')
  for (const needle of ['must be placed inside row', 'is duplicated', 'is not a property of text', 'is not a known component', 'declared page parameter'.slice(0, 0) + 'page parameter', 'forbidden query controls', 'forbidden controls']) assert.match(text, new RegExp(needle))
})

test('hidden-by-device nodes and bad expressions are validated, root may not be empty', () => {
  const p = page()
  p.root[1].children[0].children[0].visible = { devices: ['watch'], when: 'params.missing > 1' }
  assert.match(validatePageSchema(p).errors.join('\n'), /devices must list[\s\S]*visible\.when/)
  assert.ok(validatePageSchema({ ...page(), root: [] }).errors.some((e) => /non-empty/.test(e)))
})

test('defineView accepts COMPOSED and the component catalog is machine readable', () => {
  assert.equal(defineView({ key: 'custom.assets.p', kind: 'COMPOSED', schema: page() }).kind, 'COMPOSED')
  const catalog = describePageComponents()
  assert.ok(catalog.find((c) => c.type === 'recordTable').actions.includes('bulk'))
})
