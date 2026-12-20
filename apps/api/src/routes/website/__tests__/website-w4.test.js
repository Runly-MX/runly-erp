import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { websiteCandidateCatalogs } from '../candidate-catalogs.js'

// Runs a snippet under an explicit catalog profile (the catalog is chosen at module load).
const run = (source, version) => {
  const env = { ...process.env, NODE_ENV: 'test' }
  if (version) env.RUNLY_WEBSITE_CANDIDATE_VERSION = version; else delete env.RUNLY_WEBSITE_CANDIDATE_VERSION
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', source], { cwd: process.cwd(), encoding: 'utf8', env }))
}
const effects = `import{isValidEffect}from'./apps/api/src/services/website-block-effects.js';const cases=[['_kenburns',{zoom:1.1}],['_pressed',{scale:0.97,brightness:100}],['_animation',{preset:'fade-in',distance:20,once:false}],['_zIndex',''],['_scrollProgress',{effect:'fade',intensity:0.5}],['_bind',{field:'price'}],['_bind',{field:'cost'}],['_hover',{lift:4,backgroundColor:'#000000',focus:true}],['_onActivate','x']];console.log(JSON.stringify(cases.map(([k,v])=>isValidEffect(k,v))))`

test('W4 candidate catalogs add the new elements, the collection and the binding contract', () => {
  const { canonical, erp } = websiteCandidateCatalogs({ NODE_ENV: 'test', RUNLY_WEBSITE_CANDIDATE_VERSION: '0.13.0' })
  // Ticketing and the product collection read ERP data, so only the ERP variant lists them; canonical equals the Hub's byte for byte.
  assert.deepEqual(erp.blocks.filter((block) => !canonical.blocks.some((other) => other.type === block.type)).map((block) => block.type), ['TicketingEventBlock', 'ProductCollectionBlock'])
  for (const type of ['VideoElementBlock', 'ShapeElementBlock', 'DividerElementBlock']) assert.ok(canonical.blocks.some((block) => block.type === type), type)
  assert.deepEqual(erp.blocks.find((block) => block.type === 'ProductCollectionBlock').slots, ['card'])
  assert.deepEqual(erp.capabilities, { motion: 2, responsive: 1, binding: 1 })
  assert.ok(erp.universalProps._bind && erp.universalProps._scrollProgress)
  // The W3 candidate stays available and unchanged.
  assert.equal(websiteCandidateCatalogs({ NODE_ENV: 'test', RUNLY_WEBSITE_CANDIDATE_VERSION: '0.12.1' }).erp.blocks.length, 160)
})

test('publication accepts every effect of the active catalog table and keeps legacy acceptance', () => {
  // Normal pin: Ken Burns, pressed and intensity (0.10+) publish; W4 keys do not exist for that renderer.
  assert.deepEqual(run(effects), [true, true, true, true, false, false, false, false, false])
  // 0.13.0 candidate: W4 keys validate strictly; unknown bind fields and runtime-only keys never pass.
  assert.deepEqual(run(effects, '0.13.0'), [true, true, true, true, true, true, false, true, false])
})

test('conformance keeps W4 styles, effects and bindings under the candidate catalog', () => {
  const source = `import{conformTemplateDocument}from'./apps/api/src/services/website-template-conform.js';const props={text:'T',shadowBlur:20,shadowInset:true,clipShape:'blob',gradientMid:'#ff0000',alignSelf:'center',mobileGridColumnSpan:2,_bind:{field:'title'},_scrollProgress:{effect:'fade',intensity:0.4}};const d=conformTemplateDocument({blocks:{t:{id:'t',type:'TextElementBlock',props},c:{id:'c',type:'ProductCollectionBlock',props:{columns:3,limit:6},children:{card:['t']}}}});console.log(JSON.stringify([d.blocks.t.props,d.blocks.c.props]))`
  const [text, collection] = run(source, '0.13.0')
  assert.deepEqual(text, { text: 'T', shadowBlur: 20, shadowInset: true, clipShape: 'blob', gradientMid: '#ff0000', alignSelf: 'center', mobileGridColumnSpan: 2, _bind: { field: 'title' }, _scrollProgress: { effect: 'fade', intensity: 0.4 } })
  assert.deepEqual(collection, { columns: 3, limit: 6 })
})
