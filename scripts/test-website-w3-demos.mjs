import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {chromium,webkit} from 'playwright'

const engine=process.env.WEBSITE_TEST_BROWSER??'chromium',lab=JSON.parse(readFileSync((process.env.RUNLY_WEBSITE_PRIVATE_DIR??'.git/agent-sessions/website-w3-private')+'/lab.json'))
const demos=JSON.parse(readFileSync((process.env.RUNLY_WEBSITE_REVIEW_DIR??'.artifacts/website-w3-review')+'/results/demos.json')).results
const keys=process.env.WEBSITE_DEMO_KEYS?.split(',').filter(Boolean)
const selectedDemos=keys?demos.filter(row=>keys.includes(row.key)):demos
const suffix=keys?`-${keys.join('-')}`:''
const publicPort=JSON.parse(readFileSync((process.env.RUNLY_WEBSITE_PRIVATE_DIR??'.git/agent-sessions/website-w3-private')+'/public.json')).port
const output=resolve((process.env.RUNLY_WEBSITE_REVIEW_DIR??'.artifacts/website-w3-review')),shots=resolve(output,'shots',engine),results=[],failures=[],serverErrors=[],browserErrors=[]
mkdirSync(shots,{recursive:true})
const browser=await ({chromium,webkit}[engine]).launch()
async function context(options={}){
  const ctx=await browser.newContext({viewport:{width:1440,height:1000},ignoreHTTPSErrors:true,reducedMotion:'reduce',...options})
  ctx.setDefaultTimeout(8000)
  // Loopback-only transport mapping replaces external DNS; response bodies,
  // security headers and Host are still produced by the real lab servers.
  await ctx.route(/https?:\/\/[^/]+\.(?:sites\.localhost|preview\.website-lab\.test)(?::\d+)?\//,async route=>{
    const req=route.request(),url=new URL(req.url()),preview=url.protocol==='https:'
    const response=await route.fetch({url:`${preview?'https://127.0.0.1':`http://127.0.0.1:${publicPort}`}${url.pathname}${url.search}`,headers:{...await req.allHeaders(),host:url.host}})
    await route.fulfill({response})
  })
await ctx.route(url=>url.origin===new URL(lab.urls.kong).origin && url.pathname.startsWith('/storage/'),async route=>route.fulfill({response:await route.fetch()}))
  ctx.on('page',page=>{
    page.on('pageerror',error=>browserErrors.push(error.message))
    page.on('response',response=>{if(response.status()>=500)serverErrors.push({status:response.status(),path:new URL(response.url()).pathname})})
  })
  return ctx
}
const base=row=>`http://${row.hostname}:${publicPort}`
async function settle(page){
  await page.evaluate(()=>document.fonts.ready)
  for(const image of await page.locator('img').all()){await image.scrollIntoViewIfNeeded();await image.evaluate(async node=>{try{await node.decode()}catch{/* metrics reports failed image */}})}
  await page.evaluate(()=>scrollTo(0,0))
}
function metrics(){
  const documentRoot=document.documentElement,rect=node=>{const r=node.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height}}
  const root=document.querySelector('.atlas-wb-canvas__frame')??document.querySelector('[data-atlas-page]')??document.body,origin=root.getBoundingClientRect()
  const hidden=node=>node.closest('[aria-hidden="true"]')||getComputedStyle(node).display==='none'||!node.getBoundingClientRect().width
  const clipped=[]
  for(const title of root.querySelectorAll('h1,h2,h3')){
    if(hidden(title))continue
    const range=document.createRange();range.selectNodeContents(title)
    for(const fragment of range.getClientRects()){
      if(fragment.left<origin.left-1||fragment.right>origin.right+1)clipped.push(title.textContent)
      for(let parent=title;parent&&parent!==root.parentElement;parent=parent.parentElement){const css=getComputedStyle(parent),r=parent.getBoundingClientRect();if(['hidden','clip'].includes(css.overflowX)&&(fragment.left<r.left-1||fragment.right>r.right+1)||['hidden','clip'].includes(css.overflowY)&&(fragment.top<r.top-1||fragment.bottom>r.bottom+1))clipped.push(title.textContent)}
    }
  }
  const blocks=Object.fromEntries([...root.querySelectorAll('[data-atlas-block]')].map(node=>{const r=rect(node);return[node.dataset.atlasBlock,{x:r.x-origin.x,y:r.y-origin.y,width:r.width,height:r.height,text:node.textContent}]}))
  return{clientWidth:documentRoot.clientWidth,scrollWidth:documentRoot.scrollWidth,innerWidth,rootWidth:origin.width,rootHeight:origin.height,headings:[...root.querySelectorAll('h1,h2')].filter(node=>!hidden(node)).map(node=>node.textContent),clipped:[...new Set(clipped)],brokenImages:[...root.querySelectorAll('img')].filter(node=>!node.complete||!node.naturalWidth).map(node=>node.alt),emptyActions:[...root.querySelectorAll('a[href="#"]')].map(node=>node.textContent),blocks,visibleText:document.body.innerText.slice(0,12000)}
}
async function checked(label,run){try{return await run()}catch(error){failures.push({case:label,error:error.message});return null}}
try{
  for(const javaScriptEnabled of [true,false]){
    const ctx=await context({javaScriptEnabled}),page=await ctx.newPage()
    for(const row of selectedDemos){
      const routes=[...row.pages.map(page=>({path:page.routePath,title:page.title})),...(row.postId?[{path:'/blog/primera-nota',title:'Una primera nota'}]:[])]
      for(const route of routes)for(const width of [320,390,768,834,1024,1280,1440])await checked(`${row.key}${route.path}/${width}/js=${javaScriptEnabled}`,async()=>{
        const routePath=route.path==='/producto'?`${route.path}?p=${encodeURIComponent(row.products[0].slug)}`:route.path
        await page.setViewportSize({width,height:1000});const response=await page.goto(base(row)+routePath)
        assert.equal(response.status(),200)
        await page.locator('[data-atlas-page]').waitFor()
        // Dynamic regions (catalog collections) announce loading with aria-busy; measure after they settle.
        if(javaScriptEnabled)await page.waitForFunction(()=>!document.querySelector('[aria-busy="true"]'))
        if(javaScriptEnabled&&row.key==='aurum-shop'&&route.path==='/productos')await page.getByText('Anillo Forma',{exact:true}).first().waitFor()
        if(javaScriptEnabled&&row.key==='blog'&&route.path==='/')await page.getByText('Una primera nota',{exact:true}).first().waitFor()
        await settle(page);const measured=await page.evaluate(metrics)
        results.push({surface:'public',key:row.key,route:route.path,width,javascript:javaScriptEnabled,releaseId:row.releaseId,revision:row.pages.find(page=>page.routePath===route.path)?.revision??1,rendererVersion:row.rendererVersion,...measured})
        assert.ok(measured.scrollWidth<=measured.clientWidth+1,`document overflow ${measured.scrollWidth}/${measured.clientWidth}`)
        assert.deepEqual(measured.clipped,[],'clipped heading')
        assert.deepEqual(measured.brokenImages,[],'images failed to load')
        assert.deepEqual(measured.emptyActions,[],'empty demonstration action')
        if(row.key==='vertice'&&width<640)assert.ok(measured.visibleText.includes('Diagnóstico')&&measured.visibleText.includes('Procesos')&&measured.visibleText.includes('Seguimiento'))
        if(row.key==='vertice-hidden'&&width<640)assert.ok(!measured.headings.includes('Servicios'))
        if(!javaScriptEnabled&&route.path==='/productos')assert.ok(measured.visibleText.includes('Activa JavaScript'),'explicit dynamic catalog fallback')
        if(javaScriptEnabled&&route.path==='/'&&[390,834,1440].includes(width))await page.screenshot({path:resolve(shots,`${row.key}-${width}-public.png`),fullPage:true})
        if(!javaScriptEnabled&&route.path==='/productos'&&width===390)await page.screenshot({path:resolve(shots,'aurum-shop-390-no-javascript.png'),fullPage:true})
      })
    }
    await ctx.close()
  }
  // Anonymous commerce interaction: actual catalog -> variant -> browser cart.
  if(engine==='chromium'&&(!keys||keys.includes('aurum-shop')))await checked('catalog-variant-cart',async()=>{
    const row=demos.find(row=>row.key==='aurum-shop'),ctx=await context(),page=await ctx.newPage()
    await page.goto(base(row)+'/productos');await page.getByRole('link',{name:/Anillo Forma/}).first().click()
    await page.getByRole('heading',{name:'Anillo Forma',exact:true}).waitFor()
    await page.getByRole('button',{name:'7',exact:true}).click()
    await page.getByRole('button',{name:'Agregar al carrito',exact:true}).click()
    await page.getByRole('link',{name:'Ver carrito',exact:true}).click()
    await page.getByText('Anillo Forma',{exact:true}).first().waitFor()
    const cart=await page.evaluate(siteId=>JSON.parse(localStorage.getItem(`runly-cart:${siteId}`)??'[]'),row.siteId)
    assert.equal(cart.length,1);assert.equal(cart[0].variantId,row.products[0].variants[1].id)
    assert.equal(Number(cart[0].price),1500)
    await page.screenshot({path:resolve(shots,'aurum-cart-variant.png'),fullPage:true})
    results.push({surface:'commerce',case:'catalog -> product -> variant -> cart',siteId:row.siteId,variantId:cart[0].variantId,price:Number(cart[0].price),paymentsExecuted:false})
    await ctx.close()
  })
  assert.deepEqual(serverErrors,[],'5xx in tested routes');assert.deepEqual(browserErrors,[],'browser errors');assert.deepEqual(failures,[],'demo acceptance failures')
}finally{
  writeFileSync(resolve(output,`results/demos-${engine}${suffix}.json`),JSON.stringify({engine,physicalDevice:false,transport:'loopback reverse proxy preserving Host and real response bodies',results,failures,serverErrors,browserErrors},null,2))
  await browser.close()
}
console.log(`${engine}: ${results.length} real-demo checks passed`)
