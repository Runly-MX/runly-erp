import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

export async function browserChecks({playwright,webUrl,apiUrl,s,fixture,review}) {
  const results=[];
  const engine=process.argv.find(x=>x.startsWith('--engine='))?.split('=')[1];
  for(const name of engine?[engine]:['firefox','webkit','chromium']){
    const browser=await playwright[name].launch({headless:true});
    try{
      const context=await browser.newContext({viewport:{width:1366,height:950}}),page=await context.newPage(),pageErrors=[];
      page.on('pageerror',e=>{pageErrors.push(e.message);console.log('ENGINE_ERROR',name,e.message);});
      page.on('response',r=>{if(r.status()>=400)console.log('ENGINE_HTTP',name,r.status(),new URL(r.url()).pathname);});
      const config={RUNLY_API_URL:apiUrl,SUPABASE_URL:s.supabaseUrl,SUPABASE_ANON_KEY:s.env.SUPABASE_ANON_KEY};
      await page.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
      await page.goto(`${webUrl}/app/`);
      await page.locator('#identifier').fill(fixture.users[0].email);await page.locator('#password').fill(fixture.users[0].password);
      await page.getByRole('button',{name:'Iniciar sesión',exact:true}).click();await page.getByText('¿Qué quieres hacer hoy?',{exact:true}).waitFor({timeout:90000});
      await page.goto(`${webUrl}/app/m/runly.core/settings/ai`);await page.getByText('Estado efectivo · Instancia',{exact:true}).waitFor();
      const originalExpiry=name==='firefox'?await page.evaluate(()=>{for(const key of Object.keys(localStorage)){try{const v=JSON.parse(localStorage.getItem(key));if(v?.access_token)return JSON.parse(atob(v.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).exp;}catch{}}return null;}):null;
      const checks=[];
      for(const theme of ['light','dark'])for(const width of [320,375,390,430,768,1024,1366,1920]){
        await page.setViewportSize({width,height:950});await page.evaluate(t=>document.documentElement.classList.toggle('dark',t==='dark'),theme);
        await delay(350);
        const closeMenu=page.getByRole('button',{name:'Cerrar menu',exact:true});if(await closeMenu.isVisible()&&await closeMenu.evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;}))await closeMenu.click();
        const strip=page.getByRole('radiogroup',{name:'Sección',exact:true});
        await strip.getByRole('radio',{name:'Diagnóstico',exact:true}).click();await strip.getByRole('radio',{name:'Resumen',exact:true}).click();
        assert.ok(await strip.evaluate(el=>{const r=el.getBoundingClientRect(),a=el.querySelector('[aria-checked=true]').getBoundingClientRect();return a.left>=r.left-1&&a.right<=r.right+1;}));
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));checks.push({width,theme,activeVisible:true,noRootOverflow:true});
      }
      await page.setViewportSize({width:1366,height:950});
      const radio=page.getByRole('radiogroup',{name:'Sección',exact:true}).getByRole('radio',{name:'Resumen',exact:true});await radio.focus();await page.keyboard.press('ArrowRight');
      assert.equal(await page.getByRole('radiogroup',{name:'Sección',exact:true}).getByRole('radio',{name:'Proveedores',exact:true}).getAttribute('aria-checked'),'true');
      await page.keyboard.press('End');assert.equal(await page.getByRole('radio',{name:'Diagnóstico',exact:true}).getAttribute('aria-checked'),'true');
      await page.keyboard.press('Home');assert.equal(await page.getByRole('radio',{name:'Resumen',exact:true}).getAttribute('aria-checked'),'true');
      await page.getByRole('radiogroup',{name:'Sección',exact:true}).getByRole('radio',{name:'Diagnóstico',exact:true}).click();
      await page.getByRole('button',{name:'Simular sin consumir créditos',exact:true}).click();await page.getByRole('heading',{name:'Decisión explicada',exact:true}).waitFor();
      await page.getByText('Selección',{exact:true}).locator('..').evaluate(e=>e.scrollIntoView({block:'center'}));
      await page.screenshot({path:resolve(review,`23-${name}-dark-decision.png`)});
      let sessionRenewal=null;
      if(name==='firefox'){
        assert.ok(originalExpiry);await delay(Math.max(0,originalExpiry*1000+11000-Date.now()));
        sessionRenewal=await page.evaluate(async({apiUrl,originalExpiry})=>{for(const key of Object.keys(localStorage)){let v;try{v=JSON.parse(localStorage.getItem(key));}catch{continue;}if(v?.access_token){const exp=JSON.parse(atob(v.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).exp;const r=await fetch(`${apiUrl}/user/me`,{headers:{Authorization:`Bearer ${v.access_token}`}});return {status:r.status,renewed:exp>originalExpiry};}}return {status:0,renewed:false};},{apiUrl,originalExpiry});
        assert.equal(sessionRenewal.status,200);assert.equal(sessionRenewal.renewed,true);console.log('PASS Firefox real session automatically renews beyond original60-second expiry');
      }
      results.push({browser:name,checks,keyboardArrow:true,keyboardHomeEnd:true,diagnosticOutcome:true,realLogin:true,pageErrors,sessionRenewal});console.log('PASS real production browser',name,checks.length,'viewport/theme combinations');
      if(name==='chromium'){
        const isolated=await browser.newContext({viewport:{width:1366,height:950}}),switcher=await isolated.newPage(),both=fixture.users.find(u=>u.label==='both');
        await switcher.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
        await switcher.goto(`${webUrl}/app/`);await switcher.locator('#identifier').fill(both.email);await switcher.locator('#password').fill(both.password);await switcher.getByRole('button',{name:'Iniciar sesión',exact:true}).click();await switcher.getByText('¿Qué quieres hacer hoy?',{exact:true}).waitFor({timeout:90000});
        for(const [company,total] of [['A','100'],['B','7']]){
          const target=`MirAI laboratorio ${company}`;
          const current=switcher.locator('button[title^="MirAI laboratorio"]');
          if(await current.getAttribute('title')!==target){await current.click();await switcher.getByRole('menuitem',{name:new RegExp(target)}).click();}
          try{await switcher.waitForFunction(t=>document.querySelector('button[title^="MirAI laboratorio"]')?.title===t&&!new URL(location.href).searchParams.has('c'),target);}
          catch(error){console.log('COMPANY_SWITCH_DIAGNOSTIC',company,await current.getAttribute('title'),new URL(switcher.url()).pathname+new URL(switcher.url()).search,(await switcher.locator('body').innerText()).slice(-2400));throw error;}
          if(company==='B')await switcher.getByText('100',{exact:true}).waitFor({state:'hidden'});
          await switcher.getByRole('combobox',{name:'Buscar o ir a cualquier parte de Runly',exact:true}).fill('cuántos switches tengo');await switcher.getByRole('listbox',{name:'Resultados',exact:true}).getByRole('option').first().click();await switcher.getByText(total,{exact:true}).first().waitFor();
        }
        await switcher.screenshot({path:resolve(review,'26-company-switch-b.png')});
        results.push({browser:name,realDualMembershipUiSwitch:true,categoryCounts:{A:100,B:7},previousCompanyResultCleared:true});await isolated.close();
        console.log('PASS native company switch fromA toB clears prior results and resolves authorized category counts100/7');
      }
    }catch(error){for(const context of browser.contexts())for(const p of context.pages())console.log('BROWSER_FAILURE',name,new URL(p.url()).pathname,(await p.locator('body').innerText()).slice(-2500));throw error;}
    finally{await browser.close();}
  }
  await writeFile('docs/mirai-3/evidence/mi01e-browsers.json',JSON.stringify({results,limitation:'Desktop browser engines only; WebKit is not physical Safari or an iPhone. No Realtime server.'},null,2)+'\n');
}
