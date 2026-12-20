// W5 acceptance through the real ERP editor (built against the installed Atlas 0.14.0 candidate) on the disposable lab:
// Aurum store built page by page in the editor (editorial home, collection with a card designed from scratch, saved and
// reused card, second collection with another card, product page, contact/appointment page, blog index and article
// template), data binding with real records (bind, format, unbind, record navigation), publication, anonymous visits,
// live catalog changes, collection -> detail -> variant -> cart, private fields and restore. Chromium or WebKit.
// No payment is made: the cart is the browser cart; checkout is not started.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {chromium,webkit} from 'playwright'

const privateDir=process.env.RUNLY_WEBSITE_PRIVATE_DIR??'.git/agent-sessions/website-w5-private'
const output=resolve(process.env.RUNLY_WEBSITE_REVIEW_DIR??'.artifacts/website-w5-review')
const engine=process.env.WEBSITE_TEST_BROWSER??'chromium',shots=resolve(output,'shots',`editor-${engine}`)
const lab=JSON.parse(readFileSync(`${privateDir}/lab.json`,'utf8')),publicPort=JSON.parse(readFileSync(`${privateDir}/public.json`,'utf8')).port
const demos=JSON.parse(readFileSync(resolve(output,'results/demos.json'))).results
mkdirSync(shots,{recursive:true})
const results=[],serverErrors=[],browserErrors=[],leaks=[],stamp=`${engine.slice(0,2)}${Date.now().toString(36)}`
const login=await fetch(`${lab.urls.api}/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:lab.admin.email,password:lab.admin.password})}).then(r=>r.json())
const token=login.data.access_token
const call=async(method,path,body)=>{
  const response=await fetch(`${lab.urls.api}${path}`,{method,headers:{Authorization:`Bearer ${token}`,'X-Runly-Company-Id':lab.company,...(body&&{'Content-Type':'application/json'}),'Idempotency-Key':`w5-${Date.now()}-${Math.random().toString(36).slice(2)}`},...(body&&{body:JSON.stringify(body)})})
  const json=await response.json();assert.ok(response.ok,`${method} ${path}: ${response.status} ${JSON.stringify(json).slice(0,250)}`);return json.data??json
}
const browser=await ({chromium,webkit}[engine]).launch()
// Variant sku is shopper-facing by contract (variant label fallback); product-level codes and internals must not appear.
const PRIVATE_KEYS=['company_id','cost','barcode','meta_title','meta_description','images','created_by_id']
const watch=target=>{
  target.on('pageerror',error=>browserErrors.push(error.message))
  target.on('response',async response=>{
    if(response.status()>=500)serverErrors.push({status:response.status(),path:new URL(response.url()).pathname})
    if(/\/public\/(catalog|website\/blog)/.test(response.url())&&response.ok()){
      const body=await response.text().catch(()=>'');for(const key of PRIVATE_KEYS)if(body.includes(`"${key}"`))leaks.push({path:new URL(response.url()).pathname,key})
    }
  })
}
const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'es-MX',ignoreHTTPSErrors:true,reducedMotion:'reduce'})
await context.addInitScript(company=>localStorage.setItem('runly-active-company',company),lab.company)
context.setDefaultTimeout(15000)
const page=await context.newPage();watch(page)
const shot=name=>page.screenshot({path:resolve(shots,`${name}.png`)})

async function visitor(width){
  const ctx=await browser.newContext({viewport:{width,height:900},locale:'es-MX'})
  // A context closed while a request is in flight (WebKit) must not fail the run: the page is gone.
  const settle=fn=>async route=>{try{await fn(route)}catch(error){if(!/closed|disposed/i.test(error.message))throw error}}
  await ctx.route(/https?:\/\/[^/]+\.sites\.localhost(?::\d+)?\//,settle(async route=>{
    const req=route.request(),url=new URL(req.url())
    await route.fulfill({response:await route.fetch({url:`http://127.0.0.1:${publicPort}${url.pathname}${url.search}`,headers:{...await req.allHeaders(),host:url.host}})})
  }))
  await ctx.route(url=>url.origin===new URL(lab.urls.kong).origin&&url.pathname.startsWith('/storage/'),settle(async route=>route.fulfill({response:await route.fetch()})))
  const visit=await ctx.newPage();watch(visit);return {ctx,visit}
}
const overflowFree=target=>target.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1)

const editorUrl=(row,pageId)=>`${lab.urls.web}/app/editor/sites/${row.siteId}/pages/${pageId}`
async function openEditor(row,pageId){
  await page.goto(editorUrl(row,pageId))
  await page.getByRole('button',{name:'Insertar sección Portada editorial'}).waitFor({timeout:90000})
}
const selected=()=>page.locator('[data-block-id][data-selected="true"]').first()
const selectedId=()=>selected().getAttribute('data-block-id')
const pick=async id=>{await page.locator(`[data-block-id="${id}"] > .atlas-wb-block__select`).evaluate(node=>{node.click();node.focus()});await page.waitForFunction(id=>document.querySelector(`[data-block-id="${id}"]`)?.dataset.selected==='true',id)}
async function category(name){
  const button=page.locator('.atlas-wb-props').getByRole('button',{name,exact:true})
  if(await button.count()&&await button.getAttribute('aria-expanded')==='false')await button.click()
}
const insert=async label=>{await page.getByRole('button',{name:label,exact:true}).first().click()}
async function save(row,pageId){
  const pending=page.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/draft')&&r.status()===200,{timeout:30000})
  await page.getByRole('button',{name:'Guardar borrador',exact:true}).click();await pending
  return call('GET',`/website/sites/${row.siteId}/pages/${pageId}/draft`)
}
async function publish(row,postTitles=[]){
  await page.getByRole('button',{name:'Publicar lo guardado',exact:true}).click()
  const dialog=page.getByRole('dialog').last()
  for(const title of postTitles)await dialog.getByRole('checkbox',{name:`Publicar la entrada ${title}`,exact:true}).click()
  await dialog.getByRole('button',{name:'Preparar publicación',exact:true}).click()
  await dialog.getByRole('button',{name:'Activar versión',exact:true}).click({timeout:120000})
  await dialog.getByRole('button',{name:'Listo',exact:true}).waitFor({timeout:60000})
  await dialog.getByRole('button',{name:'Listo',exact:true}).click()
  const site=await call('GET',`/website/sites/${row.siteId}`)
  const release=await call('GET',`/website/sites/${row.siteId}/releases/${site.activeReleaseId}`)
  assert.equal(release.manifest.runtime.rendererVersion,'0.14.0')
  return release
}
const blocksOf=draft=>Object.values(draft.document.blocks)
const descendants=(draft,id)=>{const out=[],walk=key=>{for(const child of Object.values(draft.document.blocks[key]?.children??{}).flat()){out.push(draft.document.blocks[child]);walk(child)}};walk(id);return out}
const slotChildren=(draft,id,slot)=>draft.document.blocks[id]?.children?.[slot]??[]
async function bind(id,field,format){
  await pick(id)
  await page.getByLabel('Propiedad',{exact:true}).selectOption(field)
  if(format)await page.getByLabel('Formato',{exact:true}).selectOption(format)
}
const sample=()=>page.locator('.atlas-wb-data__preview').innerText()
async function setField(label,value){const field=page.getByLabel(label,{exact:true}).first();await field.fill(value);await field.press('Tab')}
async function toggle(label){const field=page.getByLabel(label,{exact:true}).first();if(!await field.isChecked())await field.check()}
async function newPage(row,title,slug){return call('POST',`/website/sites/${row.siteId}/pages`,{title,slug,routePath:`/${slug}`})}
// Empties the starter card's root container and returns its id, so a card can be composed inside it.
async function clearCard(row,pageId,collectionId){
  const draft=await save(row,pageId),cardRoot=slotChildren(draft,collectionId,'card')[0]
  for(const child of slotChildren(draft,cardRoot,'children')){await pick(child);await page.keyboard.press('Delete')}
  return cardRoot
}

try{
  await page.goto(`${lab.urls.web}/app/login`)
  await page.locator('#identifier').fill(lab.admin.email);await page.locator('#password').fill(lab.admin.password)
  await page.getByRole('button',{name:/^(Acceder al sistema|Iniciar sesión)$/}).click();await page.waitForURL(url=>!url.pathname.includes('/login'))
  const row=demos.find(r=>r.key==='aurum-shop'),home=row.pages.find(p=>p.routePath==='/')
  const names=row.products.map(p=>p.name),ring=row.products.find(p=>p.variants?.length)
  const pages={}
  for(const [key,title,slug] of [['collection','Colección','coleccion'],['compact','Colección compacta','coleccion-compacta'],['detail','Producto','producto'],['contact','Contacto','contacto-cita'],['blog','Blog','blog'],['article','Artículo','articulo']])pages[key]=await newPage(row,title,`${slug}-${stamp}`)
  const paths=Object.fromEntries(Object.entries(pages).map(([k,p])=>[k,p.routePath]))
  // Two articles for the automatic blog (written in the ERP blog module, published with the site).
  const blogCategory=await call('POST','/website/blog/categories',{siteId:row.siteId,name:`Novedades ${stamp}`,slug:`novedades-${stamp}`})
  const posts=[]
  for(const [title,slug,cat] of [[`Cómo elegir un anillo (${stamp})`,`anillo-${stamp}`,blogCategory.id],[`Cuidado de la plata (${stamp})`,`plata-${stamp}`,null]]){
    const post=await call('POST','/website/blog/posts',{siteId:row.siteId,title,slug,excerpt:`Resumen: ${title}.`,...(cat&&{categoryId:cat})})
    await call('POST',`/website/blog/posts/${post.id}/save-draft`,{builderData:{schemaVersion:1,regions:{main:{children:['t']}},blocks:{t:{id:'t',type:'TextElementBlock',props:{text:`Cuerpo del artículo ${title}`,tag:'p'}}}},expectedRevision:post.revision??0})
    posts.push(post)
  }

  // 1. Collection with a card designed from scratch: free elements inside the card, bound one by one, record navigation.
  const designName=`Tarjeta Aurum ${stamp}`
  {
    await openEditor(row,pages.collection.id)
    await page.getByRole('button',{name:'Secciones',exact:true}).click()
    await insert('Insertar Colección de productos personalizable')
    const root=await selectedId()
    const cardRoot=await clearCard(row,pages.collection.id,root)
    await page.getByRole('button',{name:'Todos',exact:true}).click()
    await pick(cardRoot)
    for(const label of ['Insertar Imagen libre','Insertar Texto libre','Insertar Texto libre','Insertar Texto libre','Insertar Botón libre'])await insert(label)
    let draft=await save(row,pages.collection.id)
    const [image,title,price,brand,button]=slotChildren(draft,cardRoot,'children')
    await bind(image,'image')
    await bind(title,'title')
    await page.locator('.atlas-wb-data__preview strong').waitFor()
    const first=await sample()
    assert.ok(names.some(name=>first.includes(name)),`sample shows a real product (${first})`)
    await page.getByRole('button',{name:'Registro siguiente',exact:true}).click()
    await page.waitForFunction(text=>document.querySelector('.atlas-wb-data__preview')?.innerText!==text,first)
    const second=await sample();assert.ok(second!==first&&names.some(name=>second.includes(name)),'record navigation shows another real product')
    await bind(price,'price','currency')
    assert.match(await sample(),/\$\s?[\d,]+\.\d{2}/,'currency format preview')
    // Bind, then unbind: the element returns to fixed content.
    await bind(brand,'brand');await page.getByRole('button',{name:'Desvincular',exact:true}).click()
    await page.locator('.atlas-wb-data__status[data-bound="false"]').waitFor()
    const unbound=(await save(row,pages.collection.id)).document.blocks[brand].props._bind
    await pick(brand);await page.keyboard.press('Delete')
    await bind(button,'detailLink');await category('Contenido');await setField('Texto','Ver pieza')
    await shot('collection-card-from-scratch')
    // Collection settings: search, sort, category filter, detail page.
    await pick(root);await category('Catálogo');await setField('Página de detalle del producto',paths.detail)
    await category('Búsqueda y filtros');await toggle('Mostrar búsqueda');await toggle('Mostrar orden');await toggle('Filtro por categoría')
    draft=await save(row,pages.collection.id)
    const b=draft.document.blocks
    assert.deepEqual(b[image].props._bind,{field:'image'});assert.deepEqual(b[title].props._bind,{field:'title'})
    assert.deepEqual(b[price].props._bind,{field:'price',format:'currency'});assert.equal(unbound,undefined,'unbound');assert.equal(b[brand],undefined,'unused element removed')
    assert.deepEqual(b[button].props._bind,{field:'detailLink'})
    assert.equal(b[root].props.detailHref,paths.detail);assert.equal(b[root].props.showSearch,true)
    // Save the card in Mis diseños for reuse.
    await pick(cardRoot)
    await page.getByRole('tablist',{name:'Biblioteca',exact:true}).getByRole('tab',{name:'Mis diseños',exact:true}).click()
    await page.getByLabel('Nombre del diseño',{exact:true}).fill(designName)
    await page.getByRole('button',{name:'Guardar selección',exact:true}).click()
    await page.getByRole('button',{name:`Insertar ${designName}`,exact:true}).waitFor()
    // Close and reopen: the bound card comes back.
    await openEditor(row,pages.collection.id)
    await page.locator(`[data-block-id="${title}"][data-atlas-bound]`).waitFor()
    results.push({case:'collection with a card designed from scratch: bind image/title/price/link, currency format, record navigation, unbind, filters, Mis diseños, reopen',result:'passed',revision:draft.revision})
  }

  // 2. Editorial home: split hero plus a collection whose card is the saved design (reuse).
  {
    await openEditor(row,home.id)
    await insert('Insertar sección Portada dividida con cifras')
    const hero=await selectedId()
    await page.keyboard.press('Escape')
    await page.getByRole('button',{name:'Secciones',exact:true}).click()
    await insert('Insertar Colección de productos personalizable')
    const root=await selectedId(),cardRoot=await clearCard(row,home.id,root)
    await pick(root);await category('Catálogo');await setField('Página de detalle del producto',paths.detail)
    await pick(cardRoot)
    await page.getByRole('tablist',{name:'Biblioteca',exact:true}).getByRole('tab',{name:'Mis diseños',exact:true}).click()
    await insert(`Insertar ${designName}`)
    const choice=page.getByRole('button',{name:'Conservar visibilidad e insertar',exact:true})
    if(await choice.isVisible().catch(()=>false))await choice.click()
    await page.waitForFunction(id=>document.querySelectorAll(`[data-block-id="${id}"] [data-atlas-bound]`).length>=4,cardRoot)
    const draft=await save(row,home.id)
    for(const link of descendants(draft,hero).filter(x=>x.type==='ButtonElementBlock'||x.type==='LinkElementBlock')){await pick(link.id);await category('Contenido');await setField('Destino',paths.collection)}
    const saved=await save(row,home.id)
    const bound=descendants(saved,root).map(x=>x.props._bind?.field).filter(Boolean)
    for(const field of ['image','title','price','detailLink'])assert.ok(bound.includes(field),`reused card binds ${field}`)
    await shot('home-editorial')
    results.push({case:'editorial home: split hero, collection reusing the saved card from Mis diseños',result:'passed',revision:saved.revision})
  }

  // 3. Alternative collection with a second card design (compact card section inside the card).
  {
    await openEditor(row,pages.compact.id)
    await page.getByRole('button',{name:'Secciones',exact:true}).click()
    await insert('Insertar Colección de productos personalizable')
    const root=await selectedId(),cardRoot=await clearCard(row,pages.compact.id,root)
    await pick(root);await category('Catálogo');await setField('Página de detalle del producto',paths.detail)
    await page.getByLabel('Orden inicial',{exact:true}).selectOption('price-asc')
    await page.getByRole('button',{name:'Todos',exact:true}).click()
    await pick(cardRoot);await insert('Insertar sección Tarjeta de producto compacta')
    await page.waitForFunction(id=>document.querySelectorAll(`[data-block-id="${id}"] [data-atlas-bound]`).length>=3,cardRoot)
    const draft=await save(row,pages.compact.id)
    assert.ok(descendants(draft,root).some(x=>x.props._bind?.field==='addToCart'),'compact card binds the cart action')
    results.push({case:'second collection with the compact card design, initial sort by price',result:'passed',revision:draft.revision})
  }

  // 4. Product page template: real product preview and record navigation in the canvas.
  {
    await openEditor(row,pages.detail.id)
    await page.getByRole('button',{name:'Secciones',exact:true}).click()
    await insert('Insertar Ficha de producto personalizable')
    const root=await selectedId()
    await page.getByText(/Vista previa con «/).first().waitFor({timeout:30000})
    const draft=await save(row,pages.detail.id)
    const titleId=descendants(draft,root).find(x=>x.props._bind?.field==='title').id
    const h1=page.locator(`[data-block-id="${titleId}"] h1`).first(),before=await h1.innerText()
    assert.ok(names.includes(before.trim()),`canvas shows a real product (${before})`)
    await pick(titleId);await page.getByRole('button',{name:'Registro siguiente',exact:true}).click()
    await page.waitForFunction(([id,text])=>document.querySelector(`[data-block-id="${id}"] h1`)?.innerText!==text,[titleId,before])
    for(const type of ['ProductGalleryBlock','ProductVariantPickerBlock','ProductQuantityBlock','RelatedProductsBlock'])assert.ok(descendants(draft,root).some(x=>x.type===type),type)
    await shot('product-template')
    results.push({case:'product page template with gallery, variants, quantity, related products; real preview record navigation',result:'passed',revision:draft.revision})
  }

  // 5. Contact and appointment request page.
  {
    await openEditor(row,pages.contact.id)
    await insert('Insertar sección Contacto y solicitud de cita')
    const draft=await save(row,pages.contact.id)
    assert.ok(blocksOf(draft).length>3)
    results.push({case:'contact and appointment request section',result:'passed',revision:draft.revision})
  }

  // 6. Blog: automatic index linked to the article template.
  {
    await openEditor(row,pages.blog.id)
    await page.getByRole('button',{name:'Secciones',exact:true}).click()
    await insert('Insertar Índice de blog personalizable')
    const root=await selectedId()
    await category('Contenido');await setField('Plantilla de artículo (vacío: página propia de cada artículo)',paths.article)
    await category('Búsqueda y filtros');await toggle('Filtro por categoría')
    let draft=await save(row,pages.blog.id)
    assert.equal(draft.document.blocks[root].props.detailHref,paths.article)
    await openEditor(row,pages.article.id)
    await page.getByRole('button',{name:'Secciones',exact:true}).click()
    await insert('Insertar Plantilla de artículo')
    await page.getByText(/Vista previa con «/).first().waitFor({timeout:30000})
    draft=await save(row,pages.article.id)
    assert.ok(blocksOf(draft).some(x=>x.type==='PostBodyBlock'))
    results.push({case:'blog index with category filter linked to the article template; article preview with a real post',result:'passed',revision:draft.revision})
  }

  // Publish everything saved (pages and both articles) from the editor.
  const previous=(await call('GET',`/website/sites/${row.siteId}`)).activeReleaseId
  const release=await publish(row,posts.map(p=>p.title))
  const routes=release.manifest.routes.map(r=>r.path)
  for(const path of Object.values(paths))assert.ok(routes.includes(path),`${path} published`)
  const blogRoutes=release.manifest.routes.filter(r=>r.sourceKind==='blog').map(r=>r.slug)
  for(const post of posts)assert.ok(blogRoutes.includes(post.slug),`${post.slug} published`)

  // Anonymous visits.
  const base=`http://${row.hostname}:${publicPort}`
  for(const width of [390,834,1440]){
    const {ctx,visit}=await visitor(width)
    for(const [key,path] of [['home','/'],['collection',paths.collection],['compact',paths.compact],['blog',paths.blog],['contact',paths.contact]]){
      assert.equal((await visit.goto(`${base}${path}`)).status(),200,path);await visit.locator('[data-atlas-page]').waitFor()
      if(key==='collection'||key==='compact'||key==='home'){const grid=visit.locator('section.rdc').first();await grid.locator('li:not(.rdc-skel)').first().waitFor();const text=await grid.innerText();for(const name of names)assert.ok(text.includes(name),`${key} ${width}: ${name}`)}
      if(key==='blog')for(const post of posts)await visit.getByText(post.title).first().waitFor()
      assert.ok(await overflowFree(visit),`${key} ${width}: no horizontal overflow`)
      await visit.screenshot({path:resolve(shots,`${key}-${width}.png`),fullPage:key!=='home'})
    }
    await ctx.close()
  }

  // Collection features and the shopper path: search, sort, detail, variant, quantity, cart.
  {
    const {ctx,visit}=await visitor(1440)
    await visit.goto(`${base}${paths.collection}`);const grid=visit.locator('section.rdc').first();await grid.locator('li:not(.rdc-skel)').first().waitFor()
    await grid.getByRole('searchbox',{name:'Buscar'}).fill(names[1].split(' ')[0]);await grid.getByRole('button',{name:'Buscar',exact:true}).click()
    await visit.waitForFunction(([n])=>document.querySelectorAll('section.rdc li:not(.rdc-skel)').length===1&&document.querySelector('section.rdc li:not(.rdc-skel)').innerText.includes(n),[names[1]])
    await visit.goto(`${base}${paths.compact}`);await visit.locator('section.rdc li:not(.rdc-skel)').first().waitFor()
    const order=await visit.locator('section.rdc li:not(.rdc-skel)').evaluateAll((items,names)=>items.map(li=>names.find(n=>li.innerText.includes(n))),names)
    assert.deepEqual(order,[...row.products].sort((a,b)=>Number(a.price)-Number(b.price)).map(p=>p.name),'initial sort by price')
    await visit.goto(`${base}${paths.collection}`);await visit.locator('section.rdc li:not(.rdc-skel)').first().waitFor()
    await visit.locator('section.rdc li').filter({hasText:ring.name}).getByRole('link').first().click()
    await visit.waitForURL(url=>url.pathname===paths.detail&&url.searchParams.get('p')===ring.slug)
    await visit.locator('h1',{hasText:ring.name}).waitFor()
    const pricier=ring.variants.find(v=>v.option_values?.Talla==='7')
    await visit.getByRole('button',{name:'Talla: 7',exact:true}).click()
    await visit.getByText('$1,500.00').first().waitFor()
    await visit.getByRole('button',{name:'Más',exact:true}).click()
    await visit.getByRole('link',{name:'Agregar al carrito'}).or(visit.getByRole('button',{name:'Agregar al carrito'})).first().click()
    const cart=await visit.evaluate(siteId=>JSON.parse(localStorage.getItem(`runly-cart:${siteId}`)??'[]'),row.siteId)
    const line=cart.find(l=>l.productId===ring.id)
    assert.ok(line,'cart line added');assert.equal(line.variantId,pricier.id);assert.equal(line.qty??line.quantity,2)
    await visit.screenshot({path:resolve(shots,'detail-variant-cart.png'),fullPage:true})
    // Related products: same category, never the product itself.
    const related=await visit.locator('section.rdc').last().innerText().catch(()=>'')
    assert.ok(!related.includes(ring.name),'related excludes the product itself')
    await ctx.close()
    results.push({case:'search, sort, collection -> detail -> variant (price from the variant) -> quantity -> cart line with variant id; no checkout',result:'passed'})
  }

  // Blog index -> article template.
  {
    const {ctx,visit}=await visitor(1440)
    await visit.goto(`${base}${paths.blog}`);await visit.getByText(posts[0].title).first().waitFor()
    await visit.getByRole('button',{name:`Novedades ${stamp}`,exact:true}).click()
    await visit.waitForFunction(t=>!document.body.innerText.includes(t),posts[1].title)
    await visit.locator('section.rdc li').first().getByRole('link').first().click()
    await visit.waitForURL(url=>url.pathname===paths.article&&url.searchParams.get('a')===posts[0].slug)
    await visit.getByText(`Cuerpo del artículo ${posts[0].title}`).waitFor()
    await visit.screenshot({path:resolve(shots,'article.png'),fullPage:true})
    await ctx.close()
    results.push({case:'blog index category filter -> article template renders the published body',result:'passed'})
  }

  // Catalog change propagates without republishing.
  {
    const product=row.products.find(p=>!p.variants?.length),detail=await call('GET',`/catalog/products/${product.id}`)
    await call('PATCH',`/catalog/products/${product.id}`,{price:Number(product.price)+150,expectedVersion:detail.revision})
    const {ctx,visit}=await visitor(1440)
    await visit.goto(`${base}${paths.collection}`);await visit.locator('section.rdc li:not(.rdc-skel)').first().waitFor()
    const expected=new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN'}).format(Number(product.price)+150)
    await visit.locator('section.rdc li').filter({hasText:product.name}).getByText(expected).waitFor()
    await ctx.close()
    results.push({case:'catalog price change visible on the published site without republishing',result:'passed',price:expected})
  }

  // Restore the previous publication and back.
  for(const [target,present] of [[previous,false],[release.id,true]]){
    const current=await call('GET',`/website/sites/${row.siteId}`)
    await call('POST',`/website/sites/${row.siteId}/publication/rollback`,{releaseId:target,expectedPublicationRevision:current.publicationRevision})
    const {ctx,visit}=await visitor(390)
    const status=(await visit.goto(`${base}${paths.detail}`)).status()
    assert.equal(status===200,present,`restore ${present?'keeps':'removes'} the W5 pages (${status})`)
    await ctx.close()
  }
  results.push({case:'restore previous publication and back',result:'passed'})

  assert.deepEqual(leaks,[],'no private catalog fields in public responses')
  assert.deepEqual(serverErrors,[],'5xx responses');assert.deepEqual(browserErrors,[],'browser errors')
}catch(error){
  await page.screenshot({path:resolve(shots,'failure.png'),fullPage:true}).catch(()=>{})
  results.push({result:'failed',error:error.message})
  process.exitCode=1
}finally{
  writeFileSync(resolve(output,`results/editor-${engine}.json`),JSON.stringify({engine,physicalDevice:false,commercialPayments:false,results,serverErrors,browserErrors,leaks},null,2))
  await browser.close()
}
console.log(`W5 editor ${engine}: ${results.filter(r=>r.result==='passed').length} cases passed${process.exitCode?' (with failure)':''}`)
