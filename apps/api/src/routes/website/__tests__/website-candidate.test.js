import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { websiteCandidateCatalogs } from '../candidate-catalogs.js'

test('Website candidate catalogs require explicit local opt-in and cannot run in production', () => {
  assert.equal(websiteCandidateCatalogs({}), null)
  assert.throws(() => websiteCandidateCatalogs({ NODE_ENV: 'production', RUNLY_WEBSITE_CANDIDATE_VERSION: '0.12.1' }), /LOCAL_ONLY/)
  assert.throws(() => websiteCandidateCatalogs({ RUNLY_WEBSITE_CANDIDATE_VERSION: '99.0.0' }), /UNSUPPORTED/)
  const catalog = websiteCandidateCatalogs({ NODE_ENV: 'test', RUNLY_WEBSITE_CANDIDATE_VERSION: '0.12.1' })
  assert.equal(catalog.canonical.blocks.length, 159)
  assert.equal(catalog.erp.blocks.length, 160)
})

test('Publication conformance preserves validated W3 styles under the candidate catalog', () => {
  const source = `import{conformTemplateDocument}from'./apps/api/src/services/website-template-conform.js';const props={text:'Título',textStyle:'heading',mobileTextStyle:'auxiliary'};const d=conformTemplateDocument({blocks:{t:{id:'t',type:'TextElementBlock',props}}});console.log(JSON.stringify(d.blocks.t.props))`
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', source], { cwd: process.cwd(), env: { ...process.env, NODE_ENV: 'test', RUNLY_WEBSITE_CANDIDATE_VERSION: '0.12.1' }, encoding: 'utf8' })
  assert.deepEqual(JSON.parse(output), { text: 'Título', textStyle: 'heading', mobileTextStyle: 'auxiliary' })
})
