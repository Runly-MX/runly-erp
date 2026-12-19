// Live catalog prices, active-mode isolation, previous orders, and theme inheritance.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {resolve,join,sep} from 'node:path'
import {randomBytes} from 'node:crypto'
import pg from 'pg'
import {chromium} from 'playwright'
const lab=JSON.parse(readFileSync('.git/agent-sessions/website-w3-private/lab.json')),demos=JSON.parse(readFileSync('.artifacts/website-w3-review/results/demos.json')).results
const port=JSON.parse(readFileSync('.git/agent-sessions/website-w3-private/public.json')).port,results=[]
const directory=resolve(lab.directory);assert.ok(directory.startsWith(resolve('.artifacts/studio')+sep))
const secrets=Object.fromEntries(readFileSync(join(directory,'test.env'),'utf8').split(/\r?\n/).filter(line=>line.includes('=')).map(line=>[line.slice(0,line.indexOf('=')),line.slice(line.indexOf('=')+1)]))
const compose=JSON.parse(readFileSync(join(directory,'compose.json'))),binding=compose.services['supabase-db'].ports.find(p=>p.target===5432&&p.host_ip==='127.0.0.1')
const pool=new pg.Pool({host:'127.0.0.1',port:Number(binding.published),user:'postgres',password:secrets.SUPABASE_POSTGRES_PASSWORD,database:'postgres'})
// website.site.read deliberately aliases historical order read access. The
// negative actor therefore has pages.read only, without that inherited grant.
await pool.query("DELETE FROM role_permission rp USING role r, permission p WHERE rp.role_id=r.id AND rp.permission_id=p.id AND r.company_id=$1 AND r.key='website-lab-reader' AND p.key='website.site.read'",[lab.company])
async function tokenFor(actor){const response=await fetch(`${lab.urls.api}/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:actor.email,password:actor.password})});assert.ok(response.ok);return (await response.json()).data.access_token}
const token=await tokenFor(lab.admin),reader=await tokenFor(lab.reader)
async function request(method,path,body,authorization=token){const response=await fetch(`${lab.urls.api}${path}`,{method,headers:{Authorization:`Bearer ${authorization}`,'X-Runly-Company-Id':lab.company,'Content-Type':'application/json','Idempotency-Key':`w3-state-${randomBytes(16).toString('hex')}`},...(body&&{body:JSON.stringify(body)})});const json=await response.json();assert.ok(response.status<500,`unexpected 5xx: ${path}`);return {status:response.status,data:json.data??json}}
async function call(method,path,body){const r=await request(method,path,body);assert.ok(r.status<400,`${method} ${path}: ${r.status} ${JSON.stringify(r.data).slice(0,250)}`);return r.data}
async function publish(siteId,pageIds=[],postIds=[]){const site=await call('GET',`/website/sites/${siteId}`),release=await call('POST',`/website/sites/${siteId}/releases`,{kind:'builder',baseReleaseId:site.activeReleaseId??null,expectedDraftRevision:site.draftRevision,expectedPublicationRevision:site.publicationRevision,changes:{publishPageIds:pageIds,publishPostIds:postIds,includeThemeAndMenus:true}});await call('POST',`/website/sites/${siteId}/publication/activate`,{releaseId:release.id,expectedDraftRevision:release.draftRevision,expectedPublicationRevision:release.publicationRevision,manifestHash:release.manifestHash});return release}
async function rollback(siteId,releaseId){const site=await call('GET',`/website/sites/${siteId}`);await call('POST',`/website/sites/${siteId}/publication/rollback`,{releaseId,expectedPublicationRevision:site.publicationRevision})}
async function mode(siteId,siteType){const site=await call('GET',`/website/sites/${siteId}`);await call('PATCH',`/website/sites/${siteId}`,{identity:{siteType},expectedRevision:site.draftRevision})}
const browser=await chromium.launch(),ctx=await browser.newContext({viewport:{width:834,height:1000},reducedMotion:'reduce'})
await ctx.route(/http:\/\/[^/]+\.sites\.localhost(?::\d+)?\//,async route=>{const u=new URL(route.request().url());await route.fulfill({response:await route.fetch({url:`http://127.0.0.1:${port}${u.pathname}${u.search}`,headers:{...await route.request().allHeaders(),host:u.host}})})})
await ctx.route(url=>url.origin===new URL(lab.urls.kong).origin&&url.pathname.startsWith('/storage/'),async route=>route.fulfill({response:await route.fetch()}))
const page=await ctx.newPage()
const visit=async row=>{await page.goto(`http://${row.hostname}:${port}/`);await page.waitForFunction(()=>Boolean(window.RUNLY_CONFIG));return page.evaluate(()=>window.RUNLY_CONFIG)}
async function catalog(row){const config=await visit(row);return page.evaluate(async cfg=>{const r=await fetch('/public/catalog/products',{headers:{'X-Runly-Company':cfg.company,'X-Runly-Website-Site':cfg.siteId}});return {status:r.status,body:await r.json()}},config)}
let orderId,styleSiteId
try{
  const shop=demos.find(row=>row.key==='aurum-shop'),product=await call('GET',`/catalog/products/${shop.products[0].id}`),before=Number(product.price)
  try{
    await call('PATCH',`/catalog/products/${product.id}`,{price:before+200,expectedVersion:product.revision})
    await page.goto(`http://${shop.hostname}:${port}/producto?p=${encodeURIComponent(product.slug)}`)
    await page.getByRole('button',{name:'6',exact:true}).click()
    await page.getByText('$1,400.00',{exact:true}).first().waitFor()
    const config=await page.evaluate(()=>window.RUNLY_CONFIG)
    const detail=await page.evaluate(async({config,slug})=>fetch(`/public/catalog/products/${slug}`,{headers:{'X-Runly-Company':config.company,'X-Runly-Website-Site':config.siteId}}).then(r=>r.json()),{config,slug:product.slug})
    assert.equal(Number(detail.data.price),before+200);assert.equal(Number(detail.data.variants[0].price),before+200);assert.equal(Number(detail.data.variants[1].price),1500)
    results.push({case:'catalog price change reaches product and inherited variant',before,after:Number(detail.data.price),explicitVariant:1500,result:'passed',charges:false})
  }finally{const current=await call('GET',`/catalog/products/${product.id}`);await call('PATCH',`/catalog/products/${product.id}`,{price:before,expectedVersion:current.revision})}
  const blog=demos.find(row=>row.key==='blog')
  const blogSite=await call('GET',`/website/sites/${blog.siteId}`)
  await call('PUT',`/website/sites/${blog.siteId}/catalog/products/${product.id}`,{included:true,expectedRevision:blogSite.draftRevision})
  orderId=(await pool.query("INSERT INTO website_order(company_id,site_id,order_number,status,currency,subtotal_amount,total_amount,customer_name,updated_at) VALUES($1,$2,1,'cancelled','mxn',1200,1200,'Pedido ficticio anterior W3',now()) RETURNING id",[lab.company,blog.siteId])).rows[0].id
  try{
    assert.equal((await catalog(blog)).body.data.length,0)
    await mode(blog.siteId,'ecommerce')
    assert.equal((await catalog(blog)).body.data.length,0,'draft mode cannot expose catalog')
    const ecommerce=await publish(blog.siteId,blog.pages.map(page=>page.id))
    assert.equal((await catalog(blog)).body.data.length,1)
    await rollback(blog.siteId,blog.releaseId)
    assert.equal((await catalog(blog)).body.data.length,0,'rollback restores active Blog boundary')
    const previous=await call('GET',`/website/sites/${blog.siteId}/orders/${orderId}`)
    assert.equal(previous.id,orderId)
    assert.equal((await request('GET',`/website/sites/${blog.siteId}/orders/${orderId}`,undefined,reader)).status,403)
    assert.equal((await request('GET','/catalog/products',undefined,reader)).status,403)
    results.push({case:'Blog -> draft commerce -> active commerce -> rollback Blog; previous orders and permissions',result:'passed',originalReleaseId:blog.releaseId,ecommerceReleaseId:ecommerce.id,order:{synthetic:true,status:'cancelled'},charges:false})
  }finally{await rollback(blog.siteId,blog.releaseId);await mode(blog.siteId,'blog');await pool.query('DELETE FROM website_order WHERE id=$1',[orderId]);orderId=null}
  const site=await call('POST','/website/sites',{name:'Herencia W3 de laboratorio',siteType:'website'});styleSiteId=site.id
  const domain=await call('POST',`/website/sites/${site.id}/domains`,{slug:`w3-style-${Date.now().toString(36)}`});await call('POST',`/website/sites/${site.id}/domains/${domain.hostname}/activate`,{})
  const created=await call('POST',`/website/sites/${site.id}/pages`,{title:'Herencia',slug:'inicio',routePath:'/'})
  const blocks={root:{id:'root',type:'BoxBlock',props:{paddingTop:32,paddingLeft:24,paddingRight:24,paddingBottom:32,gap:20},children:{children:['heading','local-heading','inherited','local']}},heading:{id:'heading',type:'TextElementBlock',props:{text:'Título compartido',tag:'h1',textStyle:'heading'}},'local-heading':{id:'local-heading',type:'TextElementBlock',props:{text:'Excepción local',tag:'h2',textStyle:'heading',fontSize:37}},inherited:{id:'inherited',type:'ButtonElementBlock',props:{label:'Primario heredado',href:'mailto:website-demo@example.test',buttonVariant:'solid'}},local:{id:'local',type:'ButtonElementBlock',props:{label:'Color local',href:'mailto:website-demo@example.test',buttonVariant:'solid',backgroundColor:'#6a3f31'}}}
  const document={schemaVersion:1,id:'style-proof',title:'Herencia',slug:'/',visibility:'public',regions:{main:{id:'main',children:['root']}},blocks,seo:{}},draft=await call('GET',`/website/sites/${site.id}/pages/${created.id}/draft`)
  const saved=await call('PUT',`/website/sites/${site.id}/pages/${created.id}/draft`,{document,expectedRevision:draft.revision})
  const theme=primary=>({color:{primary,primaryFg:'#ffffff',bg:'#ffffff',fg:'#1f2937'},fontSize:{'3xl':primary==='#334455'?'48px':'64px'},fluid:{enabled:true,minViewport:360,maxViewport:1440}})
  const sample=async()=>{await page.evaluate(()=>document.fonts.ready);return page.evaluate(()=>Object.fromEntries(['heading','local-heading','inherited','local'].map(id=>{const css=getComputedStyle(document.querySelector(`[data-atlas-block="${id}"]`));return[id,{fontSize:css.fontSize,background:css.backgroundColor}]})))}
  const row={hostname:domain.hostname}
  const assignedTheme=await call('POST','/website/theme',{siteId:site.id,tokens:theme('#334455')})
  const currentSite=await call('GET',`/website/sites/${site.id}`)
  await call('PATCH',`/website/sites/${site.id}`,{identity:{themeId:assignedTheme.id},expectedRevision:currentSite.draftRevision})
  const first=await publish(site.id,[created.id]);await visit(row);const initial=await sample()
  await call('POST','/website/theme',{siteId:site.id,tokens:theme('#315b50')});const second=await publish(site.id,[created.id]);await visit(row);const changed=await sample()
  assert.notEqual(changed.inherited.background,initial.inherited.background);assert.notEqual(changed.heading.fontSize,initial.heading.fontSize)
  assert.equal(changed.local.background,initial.local.background);assert.equal(changed['local-heading'].fontSize,'37px')
  await rollback(site.id,first.id);await visit(row);assert.deepEqual(await sample(),initial)
  assert.deepEqual((await call('GET',`/website/sites/${site.id}/pages/${created.id}/draft`)).document,saved.document)
  results.push({case:'global primary and fluid heading inherit; local exceptions survive; rollback restores',result:'passed',revision:saved.revision,releases:[first.id,second.id],initial,changed})
}finally{if(orderId)await pool.query('DELETE FROM website_order WHERE id=$1',[orderId]);writeFileSync('.artifacts/website-w3-review/results/state.json',JSON.stringify({results,styleSiteId,charges:false},null,2));await browser.close();await pool.end()}
console.log(`${results.length} live state checks passed`)
