import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { mercadoNextTemplate as T } from '../../../../desktop/src/website/runlyTemplates/mercado/index.js'
import { allTemplates } from '../../../../desktop/src/website/runlyTemplates/index.js'
import { describeBuiltInTemplate, checkTemplateCompatibility } from '@runly/studio-interchange/website-template-contract'
import { isEffectProp, isValidEffect } from '../website-block-effects.js'

const catalog = createRequire(import.meta.url)('../../routes/website/block-catalog.json')
const definitions = new Map(catalog.blocks.map((b) => [b.type, b]))
const publicDir = fileURLToPath(new URL('../../../../desktop/public', import.meta.url))
const docs = [
  ...T.pages.map((p) => [`page ${p.routePath}`, p.page]),
  ...Object.entries(T.components).map(([id, c]) => [`component ${id}`, c.page]),
  ...T.compositions.map((c) => [`design ${c.name}`, { blocks: c.fragment.blocks }]),
]
const paths = new Set(T.pages.map((p) => p.routePath))

// Raw documents, before conform: conform drops unknown props silently, so a typo here would vanish instead of failing.
test('Mercado Next uses only props, options and effects the active catalog knows', () => {
  for (const [where, doc] of docs) for (const block of Object.values(doc.blocks)) {
    if (block.type === 'ComponentRefBlock') { assert.ok(T.components[block.props.componentId], `${where}: unknown component ${block.props.componentId}`); continue }
    const def = definitions.get(block.type)
    assert.ok(def, `${where}: block ${block.type} is not in the catalog`)
    for (const [name, value] of Object.entries(block.props)) {
      if (isEffectProp(name)) { assert.ok(isValidEffect(name, value), `${where}: ${block.type}.${name} ${JSON.stringify(value)}`); continue }
      const field = def.fields[name]
      assert.ok(field, `${where}: ${block.type}.${name} is unknown`)
      if (field.type === 'number' && typeof value === 'number') assert.ok((field.min ?? -Infinity) <= value && value <= (field.max ?? Infinity), `${where}: ${block.type}.${name}=${value} outside [${field.min}, ${field.max}]`)
      if (field.type === 'select' && value !== '') assert.ok(field.options.map((o) => o.value ?? o).includes(value), `${where}: ${block.type}.${name}=${value}`)
    }
  }
})

test('one h1 per page (components included) and every internal link and image resolves', () => {
  const blocksOf = (doc) => [...Object.values(doc.blocks), ...Object.values(doc.blocks).filter((b) => b.type === 'ComponentRefBlock').flatMap((b) => Object.values(T.components[b.props.componentId].page.blocks))]
  // Pages whose own commerce block writes the h1 (account portal) or that read it from the record (product, bound title).
  for (const { routePath, page } of T.pages) {
    const h1 = blocksOf(page).filter((b) => b.props.tag === 'h1').length
    assert.equal(h1, routePath === '/cuenta' || routePath === '/gracias' ? 0 : 1, `${routePath}: ${h1} h1`)
  }
  for (const [where, doc] of docs) for (const block of Object.values(doc.blocks)) {
    const href = block.props.href ?? block.props.brandHref
    if (typeof href === 'string' && href.startsWith('/')) assert.ok(paths.has(href.split('?')[0]), `${where}: ${href} is not a template page`)
    if (typeof block.props.links === 'string') for (const line of block.props.links.split('\n')) assert.ok(paths.has(line.split('|')[1].trim().split('?')[0]), `${where}: nav ${line}`)
    for (const src of [block.props.src].filter((s) => typeof s === 'string' && s)) assert.ok(existsSync(`${publicDir}${src}`), `${where}: missing ${src}`)
  }
})

test('contract: installable on ecommerce sites with Atlas 0.15.0, coexisting with the historic Mercado', () => {
  const descriptor = describeBuiltInTemplate(T)
  assert.deepEqual(checkTemplateCompatibility(descriptor, { atlasVersion: '0.15.0', siteType: 'ecommerce' }), [])
  assert.ok(checkTemplateCompatibility(descriptor, { atlasVersion: '0.14.0', siteType: 'ecommerce' }).length > 0)
  assert.ok(allTemplates.some((t) => t.id === 'atlas-mercado') && allTemplates.some((t) => t.id === 'atlas-mercado-next'))
  assert.equal(new Set(allTemplates.map((t) => t.label)).size, allTemplates.length, 'template names are unique in the picker')
  assert.equal(T.pages.length, 16) // categories open /catalogo?category=: no page per demo category
})
