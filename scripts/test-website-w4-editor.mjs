// W4 acceptance through the real ERP editor (built against the installed Atlas candidate) on the disposable W3/W4 lab:
// composed sections, deep selection, moving inner elements, restyling, animation, style transfer, undo/redo, per-device
// edits, Mis diseños, save/reopen, private preview, publication, anonymous visits, restoring versions and the dynamic
// product collection bound to the real catalog. Chromium or WebKit (WEBSITE_TEST_BROWSER).
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {chromium,webkit} from 'playwright'

const privateDir=process.env.RUNLY_WEBSITE_PRIVATE_DIR??'.git/agent-sessions/website-w4-private'
const output=resolve(process.env.RUNLY_WEBSITE_REVIEW_DIR??'.artifacts/website-w4-review')
const engine=process.env.WEBSITE_TEST_BROWSER??'chromium',shots=resolve(output,'shots',`editor-${engine}`)
const lab=JSON.parse(readFileSync(`${privateDir}/lab.json`,'utf8')),publicPort=JSON.parse(readFileSync(`${privateDir}/public.json`,'utf8')).port
const demos=JSON.parse(readFileSync(resolve(output,'results/demos.json'))).results
mkdirSync(shots,{recursive:true})
const results=[],serverErrors=[],browserErrors=[]
const login=await fetch(`${lab.urls.api}/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:lab.admin.email,password:lab.admin.password})}).then(r=>r.json())
const token=login.data.access_token
const call=async(method,path,body)=>{
  const response=await fetch(`${lab.urls.api}${path}`,{method,headers:{Authorization:`Bearer ${token}`,'X-Runly-Company-Id':lab.company,...(body&&{'Content-Type':'application/json'}),'Idempotency-Key':`w4-${Date.now()}-${Math.random().toString(36).slice(2)}`},...(body&&{body:JSON.stringify(body)})})
  const json=await response.json();assert.ok(response.ok,`${method} ${path}: ${response.status} ${JSON.stringify(json).slice(0,250)}`);return json.data??json
}
const browser=await ({chromium,webkit}[engine]).launch()
const watch=page=>{
  page.on('pageerror',error=>browserErrors.push(error.message))
  page.on('response',response=>{if(response.status()>=500)serverErrors.push({status:response.status(),path:new URL(response.url()).pathname})})
}
const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'es-MX',ignoreHTTPSErrors:true,reducedMotion:'reduce'})
await context.addInitScript(company=>localStorage.setItem('runly-active-company',company),lab.company)
context.setDefaultTimeout(15000)
const page=await context.newPage();watch(page)
const shot=name=>page.screenshot({path:resolve(shots,`${name}.png`)})

// Anonymous visitor: loopback transport for *.sites.localhost; Host, headers and bodies come from the real lab servers.
async function visitor(width){
  const ctx=await browser.newContext({viewport:{width,height:900}})
  await ctx.route(/https?:\/\/[^/]+\.sites\.localhost(?::\d+)?\//,async route=>{
    const req=route.request(),url=new URL(req.url())
    await route.fulfill({response:await route.fetch({url:`http://127.0.0.1:${publicPort}${url.pathname}${url.search}`,headers:{...await req.allHeaders(),host:url.host}})})
  })
  await ctx.route(url=>url.origin===new URL(lab.urls.kong).origin&&url.pathname.startsWith('/storage/'),async route=>route.fulfill({response:await route.fetch()}))
  const visit=await ctx.newPage();watch(visit);return {ctx,visit}
}
async function scrollThrough(target){
  await target.evaluate(async()=>{for(let y=0;y<document.documentElement.scrollHeight;y+=300){scrollTo(0,y);await new Promise(r=>setTimeout(r,60))}scrollTo(0,0)})
}

const editorUrl=(row,pageId)=>`${lab.urls.web}/app/editor/sites/${row.siteId}/pages/${pageId}`
async function openEditor(row,pageId){
  await page.goto(editorUrl(row,pageId))
  await page.getByRole('button',{name:'Insertar sección Portada editorial'}).waitFor({timeout:90000})
}
const selected=()=>page.locator('[data-block-id][data-selected="true"]').first()
const selectedId=()=>selected().getAttribute('data-block-id')
// Selects a block through its own canvas handle (the same control a keyboard user reaches).
const pick=async id=>{await page.locator(`[data-block-id="${id}"] > .atlas-wb-block__select`).evaluate(node=>{node.click();node.focus()});await page.waitForFunction(id=>document.querySelector(`[data-block-id="${id}"]`)?.dataset.selected==='true',id)}
async function category(name){
  const button=page.locator('.atlas-wb-props').getByRole('button',{name,exact:true})
  if(await button.getAttribute('aria-expanded')==='false')await button.click()
}
async function setRange(label,value){
  await page.getByLabel(label,{exact:true}).evaluate((node,value)=>{const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(node,String(value));node.dispatchEvent(new Event('input',{bubbles:true}));node.dispatchEvent(new Event('change',{bubbles:true}))},value)
}
// Composed sections arrive with placeholder destinations; a user points every button somewhere real before publishing.
async function linkButtons(blocks,hrefs){
  const buttons=blocks.filter(block=>block.type==='ButtonElementBlock'||block.type==='LinkElementBlock')
  assert.ok(buttons.length>=1,'section has actions')
  for(const [index,button] of buttons.entries()){
    await pick(button.id);await category('Contenido')
    const field=page.getByLabel('Destino',{exact:true});await field.fill(hrefs[index%hrefs.length]);await field.press('Tab')
  }
  return buttons
}
async function save(row,pageId){
  const pending=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/draft')&&r.status()===200,{timeout:30000})
  await page.getByRole('button',{name:'Guardar borrador',exact:true}).click();await pending
  return call('GET',`/website/sites/${row.siteId}/pages/${pageId}/draft`)
}
async function publish(row){
  await page.getByRole('button',{name:'Publicar lo guardado',exact:true}).click()
  const dialog=page.getByRole('dialog').last()
  await dialog.getByRole('button',{name:'Preparar publicación',exact:true}).click()
  await dialog.getByRole('button',{name:'Activar versión',exact:true}).click({timeout:120000})
  await dialog.getByRole('button',{name:'Listo',exact:true}).waitFor({timeout:60000})
  await dialog.getByRole('button',{name:'Listo',exact:true}).click()
  const site=await call('GET',`/website/sites/${row.siteId}`)
  const release=await call('GET',`/website/sites/${row.siteId}/releases/${site.activeReleaseId}`)
  assert.equal(release.manifest.runtime.rendererVersion,'0.13.0')
  return release
}
const blocksOf=draft=>Object.values(draft.document.blocks)
const descendants=(draft,id)=>{const out=[],walk=key=>{for(const child of Object.values(draft.document.blocks[key]?.children??{}).flat()){out.push(draft.document.blocks[child]);walk(child)}};walk(id);return out}
async function publicChecks(row,label,check){
  for(const width of [390,834,1440]){
    const {ctx,visit}=await visitor(width)
    const response=await visit.goto(`http://${row.hostname}:${publicPort}/`);assert.equal(response.status(),200)
    await visit.locator('[data-atlas-page]').waitFor();await scrollThrough(visit)
    assert.ok(await visit.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),`${label} ${width}: no horizontal overflow`)
    await check(visit,width)
    await visit.screenshot({path:resolve(shots,`${label}-public-${width}.png`),fullPage:true})
    await ctx.close()
  }
}

try{
  await page.goto(`${lab.urls.web}/app/login`)
  await page.locator('#identifier').fill(lab.admin.email);await page.locator('#password').fill(lab.admin.password)
  await page.getByRole('button',{name:/^(Acceder al sistema|Iniciar sesión)$/}).click();await page.waitForURL(url=>!url.pathname.includes('/login'))

  // Aurum: composed hero, inline text, move an inner element, clip shape, entrance animation, reopen, publish, restore versions.
  {
    const row=demos.find(r=>r.key==='aurum-control'),home=row.pages.find(p=>p.routePath==='/'),before=await call('GET',`/website/sites/${row.siteId}/pages/${home.id}/draft`)
    await openEditor(row,home.id)
    await page.getByRole('button',{name:'Insertar sección Portada editorial'}).click()
    const root=await selectedId()
    const title=page.locator(`[data-block-id="${root}"] h1`).first()
    await title.dblclick();await page.keyboard.press('Control+A');await page.keyboard.insertText('Aurum · Taller W4');await title.evaluate(node=>node.blur())
    const titleId=await title.evaluate(node=>node.closest('[data-block-id]').dataset.blockId)
    await pick(titleId)
    assert.equal(await page.locator('.atlas-wb-props__header-label').innerText(),'Texto libre')
    await page.keyboard.press('Alt+ArrowUp')
    await category('Animaciones')
    await page.locator('.atlas-wb-field',{has:page.getByText('Animación de entrada',{exact:true})}).locator('select').first().selectOption('reveal-up')
    const heroBlocks=descendants(await save(row,home.id),root),imageId=heroBlocks.find(block=>block.type==='ImageElementBlock').id
    const heroButtons=await linkButtons(heroBlocks,['/piezas','/contacto'])
    await pick(imageId);await category('Apariencia')
    await page.getByLabel('Recorte',{exact:true}).selectOption('arch')
    await shot('aurum-editor')
    let draft=await save(row,home.id)
    const parentOf=id=>blocksOf(draft).find(block=>Object.values(block.children??{}).flat().includes(id))
    const siblings=Object.values(parentOf(titleId).children).flat()
    assert.equal(siblings.indexOf(titleId),0,'title moved above the eyebrow')
    assert.equal(draft.document.blocks[titleId].props.text,'Aurum · Taller W4')
    assert.equal(draft.document.blocks[titleId].props._animation.preset,'reveal-up')
    assert.equal(draft.document.blocks[imageId].props.clipShape,'arch')
    for(const button of heroButtons)assert.ok(['/piezas','/contacto'].includes(draft.document.blocks[button.id].props.href),'button destination set')
    assert.equal(draft.document.regions.main.children.length,before.document.regions.main.children.length+1)
    // Reopen: the saved draft comes back exactly.
    await openEditor(row,home.id)
    await page.locator('h1',{hasText:'Aurum · Taller W4'}).first().waitFor()
    // Private preview of the saved site.
    await page.getByRole('button',{name:'Vista previa privada del sitio guardado',exact:true}).click()
    await page.getByRole('link',{name:'Abrir en otra pestaña'}).waitFor({timeout:60000})
    await page.getByRole('button',{name:'Cerrar',exact:true}).last().click()
    const previous=row.releaseId,release=await publish(row)
    await publicChecks(row,'aurum',async visit=>{
      const heading=visit.locator('h1',{hasText:'Aurum · Taller W4'}).first()
      await heading.waitFor();assert.ok(await heading.isVisible())
      const clip=await visit.locator(`[data-atlas-block="${imageId}"]`).first().evaluate(node=>[node,...node.querySelectorAll('*')].map(el=>getComputedStyle(el).clipPath).find(value=>value&&value!=='none'))
      assert.ok(clip,'arch clip applied to the published image')
    })
    // Restore versions from Publicaciones: back to the seed release, then forward to the W4 release.
    for(const [target,present] of [[previous,false],[release.id,true]]){
      await page.goto(`${lab.urls.web}/app/m/runly.website/sites/${row.siteId}/publishing`)
      const [releases,current]=await Promise.all([call('GET',`/website/sites/${row.siteId}/releases`),call('GET',`/website/sites/${row.siteId}`)])
      // Publicaciones lists versions newest first; only the inactive ones offer "Volver a esta versión".
      const inactive=(releases.items??releases.data??releases).filter(item=>item.id!==current.activeReleaseId&&item.state==='ready'&&!item.manifest?.previewOnly),index=inactive.findIndex(item=>item.id===target)
      assert.ok(index>=0,'release listed')
      await page.getByRole('button',{name:/Volver a esta versi/}).first().waitFor()
      const actions=page.getByRole('button',{name:/Volver a esta versi/})
      assert.equal(await actions.count(),inactive.length,'one restore action per inactive version')
      await actions.nth(index).click()
      await page.getByRole('dialog').getByRole('button',{name:'Volver a esta versión',exact:true}).click()
      await page.getByRole('dialog').waitFor({state:'hidden',timeout:60000})
      const site=await call('GET',`/website/sites/${row.siteId}`);assert.equal(site.activeReleaseId,target)
      const {ctx,visit}=await visitor(390);await visit.goto(`http://${row.hostname}:${publicPort}/`);await visit.locator('[data-atlas-page]').waitFor()
      assert.equal(await visit.locator('h1',{hasText:'Aurum · Taller W4'}).count()>0,present,`restored release ${present?'shows':'hides'} the W4 section`)
      await ctx.close()
    }
    results.push({demo:'aurum',case:'composed hero, inline edit, move inner element, clip, entrance animation, reopen, preview, publish, anonymous 390/834/1440, restore both ways',result:'passed',releaseId:release.id,revision:draft.revision})
  }

  // Nimbus: glass hero, hover lift, style transfer with undo/redo, per-device typography, publish.
  {
    const row=demos.find(r=>r.key==='nimbus'),home=row.pages[0]
    await openEditor(row,home.id)
    await page.getByRole('button',{name:'Insertar sección Portada tecnológica con vidrio'}).click()
    const root=await selectedId(),inside=descendants(await save(row,home.id),root)
    const button=inside.find(block=>block.type==='ButtonElementBlock'),heading=inside.find(block=>block.type==='TextElementBlock'&&/^h[12]$/.test(block.props.tag??'')),paragraph=inside.find(block=>block.type==='TextElementBlock'&&!/^h/.test(block.props.tag??'p')&&block.id!==heading.id)
    await linkButtons(inside,['/','mailto:website-demo@example.test'])
    await pick(button.id);await category('Interacciones');await setRange('Elevación al pasar el cursor',8)
    await pick(heading.id);await page.keyboard.press('Control+Alt+KeyC')
    await pick(paragraph.id);await page.keyboard.press('Control+Alt+KeyV')
    await page.keyboard.press('Control+z');await page.keyboard.press('Control+y')
    await page.getByRole('radio',{name:'Móvil',exact:true}).click()
    await pick(heading.id);await category('Tipografía')
    const size=page.getByLabel('Tamaño del texto (px)',{exact:true}).first()
    await size.fill('30');await size.press('Tab')
    await page.getByRole('radio',{name:'Escritorio',exact:true}).click()
    await shot('nimbus-editor')
    const draft=await save(row,home.id),blocks=draft.document.blocks
    assert.equal(blocks[button.id].props._hover.lift,8)
    assert.equal(blocks[paragraph.id].props.fontSize,blocks[heading.id].props.fontSize,'style transfer survived undo/redo')
    assert.equal(blocks[paragraph.id].props.text,paragraph.props.text,'content untouched by style transfer')
    assert.equal(blocks[heading.id].props.mobileFontSize,30)
    const release=await publish(row)
    await publicChecks(row,'nimbus',async(visit,width)=>{
      const node=visit.locator(`[data-atlas-block="${heading.id}"]`).first();await node.waitFor()
      const fontSize=await node.evaluate(el=>parseFloat(getComputedStyle(el.querySelector('h1,h2')??el).fontSize))
      if(width===390)assert.equal(fontSize,30,'phone typography')
      else assert.notEqual(fontSize,30)
    })
    results.push({demo:'nimbus',case:'glass hero, hover lift, Ctrl+Alt+C/V with undo/redo, phone-only font size, publish, anonymous',result:'passed',releaseId:release.id,revision:draft.revision})
  }

  // Vértice: stats section, duplicate, scroll-linked effect, Mis diseños save and reuse, publish.
  {
    const row=demos.find(r=>r.key==='vertice'),home=row.pages[0]
    const designName=`Cifras Vértice W4 ${Date.now().toString(36)}`
    const initial=await call('GET',`/website/sites/${row.siteId}/pages/${home.id}/draft`)
    const scrollRoots=draft=>draft.document.regions.main.children.filter(id=>draft.document.blocks[id].props._scrollProgress?.effect==='fade').length
    await openEditor(row,home.id)
    await page.getByRole('button',{name:'Insertar sección Cifras y estadísticas'}).click()
    const root=await selectedId()
    await category('Animaciones')
    await page.getByLabel('Efecto vinculado al desplazamiento',{exact:true}).selectOption('fade')
    const firstStat=descendants(await save(row,home.id),root).find(block=>block.type==='TextElementBlock')
    await pick(firstStat.id);await page.keyboard.press('Control+d')
    await pick(root)
    await page.getByRole('tablist',{name:'Biblioteca',exact:true}).getByRole('tab',{name:'Mis diseños',exact:true}).click()
    await page.getByLabel('Nombre del diseño',{exact:true}).fill(designName)
    await page.getByRole('button',{name:'Guardar selección',exact:true}).click()
    // With a container selected the editor inserts inside it; clear the selection to add the copy at page level.
    await pick(root);await page.keyboard.press('Escape')
    await page.waitForFunction(()=>!document.querySelector('[data-block-id][data-selected="true"]'))
    await page.getByRole('button',{name:`Insertar ${designName}`,exact:true}).click()
    const choice=page.getByRole('button',{name:'Conservar visibilidad e insertar',exact:true})
    if(await choice.isVisible().catch(()=>false))await choice.click()
    await shot('vertice-editor')
    const draft=await save(row,home.id)
    assert.equal(scrollRoots(draft),scrollRoots(initial)+2,'saved design reinserted with its scroll effect')
    assert.equal(descendants(draft,root).filter(block=>block.type==='TextElementBlock'&&block.props.text===firstStat.props.text).length,2,'duplicate kept')
    const release=await publish(row)
    await publicChecks(row,'vertice',async visit=>{
      assert.equal(await visit.locator('[data-scroll-progress="fade"]').count(),Object.values(draft.document.blocks).filter(block=>block.props._scrollProgress?.effect==='fade').length)
      const hidden=await visit.locator('[data-scroll-progress="fade"]').evaluateAll(nodes=>nodes.filter(node=>Number(getComputedStyle(node).opacity)<0.05&&!CSS.supports('animation-timeline: view()')).length)
      assert.equal(hidden,0,'content stays visible where scroll-driven animation is unsupported')
    })
    results.push({demo:'vertice',case:'stats section, duplicate, scroll-linked effect, save and reuse in Mis diseños, publish, anonymous',result:'passed',releaseId:release.id,revision:draft.revision})
  }

  // Aurum tienda: product collection bound to the real ERP catalog, free card composition, real cart action.
  {
    const row=demos.find(r=>r.key==='aurum-shop'),home=row.pages.find(p=>p.routePath==='/')
    await openEditor(row,home.id)
    await page.getByRole('button',{name:'Secciones',exact:true}).click()
    await page.getByRole('button',{name:'Insertar Colección de productos personalizable',exact:true}).click()
    const root=await selectedId()
    await page.locator(`[data-block-id="${root}"]`).getByText(/Vista de diseño/).first().waitFor()
    await shot('aurum-shop-editor')
    const draft=await save(row,home.id)
    assert.equal(draft.document.blocks[root].type,'ProductCollectionBlock')
    const bound=descendants(draft,root).filter(block=>block.props._bind).map(block=>block.props._bind.field)
    for(const field of ['image','title','price','addToCart'])assert.ok(bound.includes(field),`card binds ${field}`)
    const release=await publish(row)
    const names=row.products.map(product=>product.name)
    await publicChecks(row,'aurum-shop',async(visit,width)=>{
      const grid=visit.getByRole("region",{name:"Colección de productos",exact:true}).first();await grid.locator('li').first().waitFor()
      const text=await grid.innerText()
      for(const name of names)assert.ok(text.includes(name),`${name} rendered from the real catalog`)
      if(width===1440){
        const before=await visit.evaluate(siteId=>JSON.parse(localStorage.getItem(`runly-cart:${siteId}`)??'[]').length,row.siteId)
        await grid.locator('li').filter({hasText:names.at(-1)}).getByRole('button').first().click()
        await grid.getByText('Agregado al carrito').first().waitFor()
        const after=await visit.evaluate(siteId=>JSON.parse(localStorage.getItem(`runly-cart:${siteId}`)??'[]').length,row.siteId)
        assert.equal(after,before+1,'real cart action')
      }
    })
    results.push({demo:'aurum-shop',case:'product collection with bound card, real catalog names, real cart action, publish, anonymous',result:'passed',releaseId:release.id,revision:draft.revision,products:names.length})
  }
  assert.deepEqual(serverErrors,[],'5xx responses');assert.deepEqual(browserErrors,[],'browser errors')
}catch(error){
  await page.screenshot({path:resolve(shots,'failure.png'),fullPage:true}).catch(()=>{})
  results.push({result:'failed',error:error.message})
  process.exitCode=1
}finally{
  writeFileSync(resolve(output,`results/editor-${engine}.json`),JSON.stringify({engine,physicalDevice:false,results,serverErrors,browserErrors},null,2))
  await browser.close()
}
console.log(`W4 editor ${engine}: ${results.filter(r=>r.result==='passed').length} demos passed${process.exitCode?' (with failure)':''}`)
