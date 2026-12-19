import { test } from 'node:test'
import assert from 'node:assert/strict'
import { atlasPageToSections, sectionsToAtlasPage } from '../website-document.js'

const source = () => sectionsToAtlasPage({ path: '/', title: 'Anterior 0.11.1', sections: [{ type: 'TextBlock', props: { text: 'Contenido' } }] })
for (const metadata of [{ name: 'Título' }, { locked: true }, { name: 'Título', locked: false }]) {
  test(`W2 export boundary accepts ${Object.keys(metadata).join('+')} without mutating source`, () => {
    const page = source()
    Object.assign(page.blocks['block-1'], metadata)
    const before = structuredClone(page)
    const exported = atlasPageToSections(page)
    assert.deepEqual(exported.sections, [{ type: 'TextBlock', props: { text: 'Contenido' } }])
    assert.deepEqual(page, before)
    assert.deepEqual(atlasPageToSections(sectionsToAtlasPage(exported)), exported)
  })
}
for (const metadata of [{ name: 12 }, { name: null }, { name: 'a'.repeat(81) }, { locked: 1 }, { locked: 'true' }, { other: true }, { name: 'OK', locked: null }]) {
  test(`W2 export boundary rejects ${JSON.stringify(metadata)}`, () => {
    const page = source()
    Object.assign(page.blocks['block-1'], metadata)
    assert.throws(() => atlasPageToSections(page), /INVALID_BLOCK_|BLOCK_NOT_PORTABLE/)
  })
}
test('W2 historical page and depth limit remain compatible', () => {
  assert.equal(atlasPageToSections(source()).title, 'Anterior 0.11.1')
  let section = { type: 'TextBlock', props: { text: 'Hoja' } }
  for (let i = 1; i < 6; i++) section = { type: 'BoxBlock', props: {}, children: { children: [section] } }
  const page = sectionsToAtlasPage({ path: '/', title: 'Límite', sections: [section] })
  assert.equal(atlasPageToSections(page).sections[0].type, 'BoxBlock')
  page.blocks['block-6'].children = { children: ['extra'] }
  page.blocks.extra = { id: 'extra', type: 'TextBlock', props: {} }
  assert.throws(() => atlasPageToSections(page), /INVALID_ATLAS_TREE/)
})
