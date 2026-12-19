// Validate essential authored actions against the captured real-browser rects.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {aurum,nimbus,vertice,blogHome,blogPost} from './fixtures/website-w3/demos.mjs'
const fixture={
  'aurum-control':aurum({imageRef:'file:01900000-0000-7000-8000-000000000001',formId:'01900000-0000-7000-8000-000000000002'}),
  'aurum-shop':aurum({imageRef:'file:01900000-0000-7000-8000-000000000001',formId:'01900000-0000-7000-8000-000000000002',ecommerce:true}),
  nimbus:[nimbus()],vertice:[vertice()],'vertice-hidden':[vertice({hidden:true})],blog:[blogHome(),blogPost()],
}
const overlaps=(a,b)=>Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)>1&&Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)>1
function check(row,document){
  const failures=[],headings=[],actions=[]
  for(const[id,block]of Object.entries(document.blocks)){
    const rect=row.blocks[id];if(!rect||rect.width<=0||rect.height<=0)continue
    if(block.type==='TextElementBlock'&&/^h[1-4]$/.test(block.props.tag)&&!block.props.decorative)headings.push({id,...rect})
    if(['ButtonElementBlock','LinkElementBlock'].includes(block.type)){
      actions.push({id,...rect})
      if(rect.x< -1||rect.x+rect.width>row.clientWidth+1)failures.push(`${id}: action outside logical viewport`)
      // Explicit clipped ancestor boxes must contain the entire action.
      for(const[parentId,parent]of Object.entries(document.blocks))if(['hidden','clip'].includes(parent.props?.overflow)){
        const descendants=new Set(),walk=id=>{if(descendants.has(id))return;descendants.add(id);for(const ids of Object.values(document.blocks[id]?.children??{}))ids.forEach(walk)};walk(parentId)
        const bounds=row.blocks[parentId]
        if(bounds&&descendants.has(id)&&(rect.x<bounds.x-1||rect.y<bounds.y-1||rect.x+rect.width>bounds.x+bounds.width+1||rect.y+rect.height>bounds.y+bounds.height+1))failures.push(`${id}: clipped by ${parentId}`)
      }
    }
  }
  for(const action of actions)for(const heading of headings)if(overlaps(action,heading))failures.push(`${action.id}: overlaps heading ${heading.id}`)
  for(let a=0;a<actions.length;a++)for(let b=a+1;b<actions.length;b++)if(overlaps(actions[a],actions[b]))failures.push(`${actions[a].id}: overlaps action ${actions[b].id}`)
  return {failures,actions:actions.length}
}
const results=[],failures=[]
for(const engine of ['chromium','webkit']){
  const data=JSON.parse(readFileSync(`.artifacts/website-w3-review/results/demos-${engine}.json`))
  for(const row of data.results.filter(row=>row.surface==='public')){
    const document=fixture[row.key].find(document=>document.slug===row.route);assert.ok(document)
    const result=check(row,document);results.push({engine,key:row.key,route:row.route,width:row.width,javascript:row.javascript,actions:result.actions,failures:result.failures})
    failures.push(...result.failures.map(error=>({engine,key:row.key,width:row.width,error})))
  }
}
const row=JSON.parse(readFileSync('.artifacts/website-w3-review/results/demos-chromium.json')).results.find(row=>row.key==='nimbus'&&row.width===390&&row.javascript),negative=structuredClone(row)
negative.blocks['demo-8']={...negative.blocks['demo-7']}
assert.ok(check(negative,fixture.nimbus[0]).failures.some(value=>value.includes('overlaps heading')),'negative gate must detect an overlapping CTA')
writeFileSync('.artifacts/website-w3-review/results/action-geometry.json',JSON.stringify({results,failures,negativeOverlapDetected:true,scope:'Authored heading/action rectangles; dynamic catalog and cart internals are covered by their real interaction test, not this geometric check'},null,2))
assert.deepEqual(failures,[])
console.log(`${results.length} recorded public geometries passed; negative overlapping CTA detected`)
