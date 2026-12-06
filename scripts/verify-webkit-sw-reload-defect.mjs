// Evidence script (Home 2.2 closure): Playwright WebKit (WinCairo) hangs on the 2nd-3rd reload of a page that only registers a service
// worker and calls getRegistration/pushManager/ready, with no Runly code at all. The same hang appears in the published Home 2.1.
// Not a Runly defect; this script reproduces it standalone. Expected here: "HANG" within a few reloads.
//   node scripts/verify-webkit-sw-reload-defect.mjs
import { createServer } from 'node:http'
import { webkit } from 'playwright'
const sw = 'self.addEventListener("install",e=>e.waitUntil(self.skipWaiting()));self.addEventListener("activate",e=>e.waitUntil(clients.claim()));'
const s = createServer((q, r) => { if (q.url === '/sw.js') { r.setHeader('Content-Type', 'text/javascript'); return r.end(sw) } r.setHeader('Content-Type', 'text/html'); r.end('<!doctype html><title>t</title><body><h1>hola</h1><script>navigator.serviceWorker.register("/sw.js",{scope:"/"});navigator.serviceWorker.addEventListener("message",()=>{});navigator.serviceWorker.getRegistration("/").then(r=>r&&r.pushManager&&r.pushManager.getSubscription&&r.pushManager.getSubscription().catch(()=>{}));navigator.serviceWorker.ready.then(()=>{})</script>') })
await new Promise((d) => s.listen(5495, '127.0.0.1', d))
const b = await webkit.launch(); const page = await (await b.newContext()).newPage(); await page.goto('http://127.0.0.1:5495/')
for (let i = 1; i <= 15; i += 1) {
  const r = await Promise.race([page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 }).then(() => 'ok', () => 'ERR'), new Promise((x) => setTimeout(() => x('HANG'), 25000))])
  await new Promise((x) => setTimeout(x, 2500))
  const p = await Promise.race([page.evaluate(() => document.title).then(() => 'alive', () => 'err'), new Promise((x) => setTimeout(() => x('HANG'), 10000))])
  console.log('sw-api-trivial reload', i, r, p); if (r !== 'ok' || p !== 'alive') break
}
await b.close(); process.exit(0)
