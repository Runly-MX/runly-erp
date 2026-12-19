// Same immutable revision across the actual ERP editor and real public servers.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {randomBytes} from 'node:crypto'
import {chromium} from 'playwright'
const lab=JSON.parse(readFileSync('.git/agent-sessions/website-w3-private/lab.json')),demos=JSON.parse(readFileSync('.artifacts/website-w3-review/results/demos.json')).results
const port=JSON.parse(readFileSync('.git/agent-sessions/website-w3-private/public.json')).port,results=[],failures=[],serverErrors=[]
const output=resolve('.artifacts/website-w3-review'),shots=resolve(output,'shots/surfaces');mkdirSync(shots,{recursive:true})
const browser=await chromium.launch(),ctx=await browser.newContext({viewport:{width:1800,height:1100},ignoreHTTPSErrors:true,reducedMotion:'reduce'})
await ctx.addInitScript(company=>localStorage.setItem('runly-active-company',company),lab.company)
await ctx.route(/https?:\/\/[^/]+\.(?:sites\.localhost|preview\.website-lab\.test)(?::\d+)?\//,async route=>{const req=route.request(),url=new URL(req.url());await route.fulfill({response:await route.fetch({url:`${url.protocol==='https:'?'https://127.0.0.1':`http://127.0.0.1:${port}`}${url.pathname}${url.search}`,headers:{...await req.allHeaders(),host:url.host}})})})
await ctx.route(url=>url.origin===new URL(lab.urls.kong).origin && url.pathname.startsWith('/storage/'),async route=>route.fulfill({response:await route.fetch()}))
ctx.on('page',page=>page.on('response',response=>{if(response.status()>=500)serverErrors.push({status:response.status(),path:new URL(response.url()).pathname})}))
const login=await fetch(`${lab.urls.api}/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:lab.admin.email,password:lab.admin.password})}).then(response=>response.json())
async function call(method,path,body){const response=await fetch(`${lab.urls.api}${path}`,{method,headers:{Authorization:`Bearer ${login.data.access_token}`,'X-Runly-Company-Id':lab.company,'Content-Type':'application/json','Idempotency-Key':`w3-surfaces-${randomBytes(16).toString('hex')}`},...(body&&{body:JSON.stringify(body)})});const json=await response.json();assert.ok(response.ok,`${response.status}: ${JSON.stringify(json).slice(0,200)}`);return json.data??json}
async function measure(surface){
  await surface.evaluate(()=>document.fonts.ready)
  await surface.evaluate(()=>Promise.all([...document.images].map(img=>img.decode().catch(()=>{}))))
  return surface.evaluate(()=>{
    const root=document.querySelector('.atlas-wb-canvas__frame,[data-atlas-page]'),origin=root.getBoundingClientRect()
    return {width:origin.width,viewport:innerWidth,blocks:Object.fromEntries([...root.querySelectorAll('[data-atlas-block]')].map(node=>{const r=node.getBoundingClientRect(),css=getComputedStyle(node),copy=node.cloneNode(true);copy.querySelectorAll('.atlas-wb-block__select,.atlas-wb-block__label,button[aria-label^="Seleccionar"]').forEach(n=>n.remove());return[node.dataset.atlasBlock,{x:r.x-origin.x,y:r.y-origin.y,width:r.width,height:r.height,text:copy.textContent,fontSize:css.fontSize,color:css.color,background:css.backgroundColor}]}))}
  })
}
const editor=await ctx.newPage(),visitor=await ctx.newPage(),privatePage=await ctx.newPage()
try{
  await editor.goto(`${lab.urls.web}/app/login`);await editor.locator('#identifier').fill(lab.admin.email);await editor.locator('#password').fill(lab.admin.password)
  await editor.getByRole('button',{name:/^(Acceder al sistema|Iniciar sesión)$/}).click();await editor.waitForURL(url=>!url.pathname.includes('/login'))
  for(const row of demos.filter(row=>['aurum-control','nimbus','vertice'].includes(row.key))){
    const saved=await call('GET',`/website/sites/${row.siteId}/pages/${row.pages[0].id}/draft`)
    assert.equal(saved.revision,row.pages[0].revision)
    const preview=await call('POST',`/website/sites/${row.siteId}/previews`,{releaseId:row.releaseId})
    try{
      await privatePage.goto(preview.url);await privatePage.locator('[data-atlas-page]').waitFor({timeout:60000})
      await editor.goto(`${lab.urls.web}/app/m/runly.website/sites/${row.siteId}/pages/${row.pages[0].id}/editor`)
      await editor.locator('.atlas-wb-canvas__frame').waitFor({timeout:60000})
      await editor.getByRole('button',{name:'Concentración',exact:true}).click()
      await editor.getByRole('combobox',{name:'Zoom del lienzo',exact:true}).selectOption('1')
      for(const width of [390,834,1440]){
        const input=editor.getByRole('spinbutton',{name:'Ancho lógico del sitio (px)'})
        await input.fill(String(width));await input.press('Tab')
        await editor.waitForFunction(w=>Math.abs(document.querySelector('.atlas-wb-canvas__frame').getBoundingClientRect().width-w)<1,width)
        await editor.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
        const canvas=await measure(editor)
        await editor.getByRole('button',{name:'Vista previa del editor',exact:true}).click()
        const frame=editor.frameLocator(`iframe[title="Vista previa del editor · ${width} px"]`)
        await frame.locator('[data-atlas-page]').waitFor()
        const previewFrame=editor.frames().find(frame=>frame!==editor.mainFrame()),editorPreview=await measure(previewFrame)
        await editor.locator(`iframe[title="Vista previa del editor · ${width} px"]`).screenshot({path:resolve(shots,`${row.key}-${width}-editor-preview.png`)})
        await editor.getByRole('button',{name:'Vista previa del editor',exact:true}).click()
        await visitor.setViewportSize({width,height:1100});await visitor.goto(`http://${row.hostname}:${port}/`);await visitor.locator('[data-atlas-page]').waitFor()
        await privatePage.setViewportSize({width,height:1100})
        const publicResult=await measure(visitor),privateResult=await measure(privatePage),differences=[]
        for(const [surface,value] of Object.entries({canvas,editorPreview,private:privateResult}))for(const [id,expected] of Object.entries(publicResult.blocks)){
          const actual=value.blocks[id]
          if(!actual){differences.push(`${surface}/${id}: missing`);continue}
          for(const prop of ['x','y','width','height'])if(Math.abs(expected[prop]-actual[prop])>1)differences.push(`${surface}/${id}/${prop}: ${actual[prop]} != ${expected[prop]}`)
          if(surface!=='canvas'&&expected.text!==actual.text)differences.push(`${surface}/${id}: text mismatch`)
        }
        for(const [surface,value] of Object.entries({canvas,editorPreview,private:privateResult,public:publicResult}))assert.ok(Math.abs(value.width-width)<1,`${surface}: logical width`)
        await privatePage.screenshot({path:resolve(shots,`${row.key}-${width}-private.png`),fullPage:true})
        results.push({key:row.key,width,route:'/',revision:saved.revision,releaseId:row.releaseId,rendererVersion:row.rendererVersion,javascript:true,physicalDevice:false,canvas,editorPreview,private:privateResult,public:publicResult,differences})
        failures.push(...differences.map(error=>({key:row.key,width,error})))
      }
    }finally{await call('DELETE',`/website/sites/${row.siteId}/previews/${preview.id}`)}
  }
  assert.deepEqual(serverErrors,[]);assert.deepEqual(failures,[])
}finally{writeFileSync(resolve(output,'results/surfaces.json'),JSON.stringify({results,failures,serverErrors},null,2));await browser.close()}
console.log(`${results.length} same-revision surface comparisons passed`)
