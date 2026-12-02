import test from 'node:test'
import assert from 'node:assert/strict'
import { diffDefinitions } from '../semantic-diff.js'
import { validateModuleDefinition } from '../index.js'
import { revisions } from './fixtures/assets-maintenance-revisions.js'

test('the three demo revisions are valid and their diffs are classified', () => {
  const { v1, v2, v3 } = revisions()
  for (const [name, def] of Object.entries({ v1, v2 })) assert.deepEqual(validateModuleDefinition(def).errors, [], name)
  const d12 = diffDefinitions(v1, v2)
  assert.equal(d12.impact, 'migration')
  assert.ok(d12.summary.byImpact.backfill >= 1, 'the formula change needs a recalculation')
  const has = (d, area, kind, id) => d.changes.some((c) => c.area === area && c.kind === kind && (id === undefined || c.id === id || c.path.endsWith(id)))
  assert.ok(has(d12, 'fields', 'added', 'ubicacion') && has(d12, 'formulas', 'modified', 'costo_mensual') && has(d12, 'actions', 'added', 'reactivar') && has(d12, 'pages', 'added', 'activosmant.ubicaciones'))
  assert.equal(d12.destructive, false)
  assert.equal(d12.version.to, '1.1.0')
  const d23 = diffDefinitions(v2, v3)
  assert.equal(d23.impact, 'destructive')
  assert.ok(d23.changes.some((c) => c.area === 'fields' && c.entity === 'activo' && /costo$/.test(c.path) && c.impact === 'destructive' && c.preflight))
  assert.ok(d23.changes.some((c) => c.area === 'uniques' && c.kind === 'added' && c.preflight))
  assert.ok(d23.changes.some((c) => c.area === 'automations' && c.kind === 'modified'))
  assert.equal(diffDefinitions(v2, v2).impact, 'none')
})

test('a renamed field is a rename (stable id), not a removal plus an addition; page nodes are matched by id', () => {
  const { v2 } = revisions()
  const next = JSON.parse(JSON.stringify(v2))
  const f = next.entities.find((e) => e.key === 'activo').fields.find((x) => x.key === 'ubicacion')
  f.key = 'sitio'
  const page = next.views.find((v) => v.key === 'activosmant.resumen')
  const row = page.schema.root.find((n) => n.id === 'indicadores')
  const moved = row.children.shift()
  page.schema.root.push({ id: 'contenedor', type: 'container', children: [moved] })
  const diff = diffDefinitions(v2, next)
  assert.ok(diff.changes.some((c) => c.kind === 'renamed' && c.from === 'ubicacion' && c.to === 'sitio'))
  assert.ok(!diff.changes.some((c) => c.area === 'fields' && ['added', 'removed'].includes(c.kind)))
  assert.ok(diff.changes.some((c) => c.area === 'components' && c.kind === 'moved' && c.id === moved.id))
  assert.equal(diff.changes.find((c) => c.kind === 'moved').impact, 'visual')
})
