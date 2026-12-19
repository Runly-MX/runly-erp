import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {chromium} from 'playwright'
const demos=JSON.parse(readFileSync('.artifacts/website-w3-review/results/demos.json')).results,port=JSON.parse(readFileSync('.git/agent-sessions/website-w3-private/public.json')).port,results=[]
const browser=await chromium.launch()
try{
  for(const reducedMotion of ['reduce','no-preference']){
    const ctx=await browser.newContext({viewport:{width:390,height:844},reducedMotion})
    await ctx.route(/http:\/\/[^/]+\.sites\.localhost(?::\d+)?\//,async route=>{const u=new URL(route.request().url());await route.fulfill({response:await route.fetch({url:`http://127.0.0.1:${port}${u.pathname}${u.search}`,headers:{...await route.request().allHeaders(),host:u.host}})})})
    for(const row of demos.filter(row=>['aurum-control','nimbus','vertice'].includes(row.key))){
      const page=await ctx.newPage();await page.goto(`http://${row.hostname}:${port}/`);await page.locator('[data-atlas-page]').waitFor()
      const action=page.locator('a[data-button-variant="solid"]').first();await action.focus()
      const focused=await action.evaluate(node=>{const css=getComputedStyle(node),rgb=value=>(value.match(/[\d.]+/g)??[]).slice(0,3).map(Number),lum=value=>rgb(value).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0),a=lum(css.color),b=lum(css.backgroundColor),rect=node.getBoundingClientRect();return{focused:document.activeElement===node,outline:css.outlineStyle,outlineWidth:css.outlineWidth,contrast:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),transition:css.transitionDuration,width:rect.width,height:rect.height}})
      assert.equal(focused.focused,true);assert.notEqual(focused.outline,'none');assert.ok(focused.contrast>=4.5)
      await page.keyboard.press('Tab');assert.ok(await page.evaluate(()=>document.activeElement?.tagName==='A'))
      if(reducedMotion==='reduce')assert.equal(focused.transition,'0s')
      results.push({key:row.key,reducedMotion,viewportWidth:390,releaseId:row.releaseId,...focused,result:'passed'})
      await page.close()
    }
    await ctx.close()
  }
}finally{writeFileSync('.artifacts/website-w3-review/results/accessibility.json',JSON.stringify({results,scope:'CTA contrast, focus, keyboard order, reduced motion; not a complete WCAG audit or physical zoom certification'},null,2));await browser.close()}
console.log(`${results.length} focus, contrast and reduced-motion checks passed`)
