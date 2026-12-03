// Runly Home 2.0 lab harness (H0 baseline / H1 comparison). Based on docs/audits/perf-f3/scripts/measure.mjs.
// Usage: node --env-file=.env home-measure.mjs <profile> <runs> <label>
//   profiles: desktop | mid (CPU x4, 1.6 Mbps / 150 ms: a lab approximation, NOT a phone)
//   env: PERF_BASE (default http://localhost:4173, a prod build served by perf-f3/scripts/serve.mjs),
//        PERF_COMPANY_ID, PERF_OUT (dir), E2E_USER_EMAIL / E2E_USER_PASSWORD (never printed)
// Scenario per run: fresh context with an existing session (storage state from one UI login), cold HTTP cache,
// navigate to /app/ and record when Home is visible (greeting h1) and usable (search input + no skeletons in main).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const [, , profile = 'desktop', runs = '3', label = 'run'] = process.argv;
const BASE = process.env.PERF_BASE ?? 'http://localhost:4173';
const COMPANY = process.env.PERF_COMPANY_ID ?? '';
const OUT = process.env.PERF_OUT ?? '.';
const P = { desktop: { cpu: 1, net: null }, mid: { cpu: 4, net: { d: 1.6e6, l: 150 } } }[profile];
if (!P) throw new Error(`unknown profile ${profile}`);
const MOBILE = profile !== 'desktop';
const STATE = path.join(OUT, `state-${label}.json`);
fs.mkdirSync(OUT, { recursive: true });

async function context(browser, storageState) {
  const ctx = await browser.newContext({
    storageState,
    viewport: MOBILE ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    deviceScaleFactor: MOBILE ? 2 : 1, isMobile: MOBILE, hasTouch: MOBILE, locale: 'es-MX',
  });
  await ctx.addInitScript((id) => {
    try { if (id) localStorage.setItem('runly-active-company', id); } catch {}
    window.__perf = { lt: [], lcp: 0, cls: 0, fcp: 0, inp: 0 };
    const obs = (type, fn, extra = {}) => { try { new PerformanceObserver((l) => l.getEntries().forEach(fn)).observe({ type, buffered: true, ...extra }); } catch {} };
    obs('longtask', (e) => window.__perf.lt.push([e.startTime | 0, e.duration | 0]));
    obs('largest-contentful-paint', (e) => { window.__perf.lcp = e.startTime; });
    obs('layout-shift', (e) => { if (!e.hadRecentInput) window.__perf.cls += e.value; });
    obs('paint', (e) => { if (e.name === 'first-contentful-paint') window.__perf.fcp = e.startTime; });
    obs('event', (e) => { if (e.duration > window.__perf.inp) window.__perf.inp = e.duration; }, { durationThreshold: 16 });
  }, COMPANY);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 160)));
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
  await cdp.send('Performance.enable');
  if (P.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: P.cpu });
  if (P.net) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: P.net.l, downloadThroughput: P.net.d / 8, uploadThroughput: P.net.d / 16 });
  const reqs = new Map(); const log = []; let sockets = 0;
  cdp.on('Network.webSocketCreated', () => { sockets++; });
  cdp.on('Network.requestWillBeSent', (e) => reqs.set(e.requestId, { url: e.request.url, t: e.timestamp, type: e.type, method: e.request.method }));
  cdp.on('Network.responseReceived', (e) => { const r = reqs.get(e.requestId); if (r) { r.status = e.response.status; r.raw = Number(e.response.headers['content-length'] || 0); } });
  cdp.on('Network.loadingFinished', (e) => { const r = reqs.get(e.requestId); if (r) { r.bytes = e.encodedDataLength; r.end = e.timestamp; log.push(r); } });
  return { ctx, page, cdp, log, errors, sockets: () => sockets };
}

async function login(page) {
  await page.goto(`${BASE}/app/`, { waitUntil: 'load', timeout: 120000 });
  await page.locator('#identifier').waitFor({ timeout: 120000 });
  await page.locator('#identifier').fill(process.env.E2E_USER_EMAIL);
  await page.locator('input[type="password"]').fill(process.env.E2E_USER_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await page.locator('main h1').first().waitFor({ timeout: 120000 });
}

const strip = (u) => u.replace(BASE, '').replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').split('?')[0].slice(0, 70);

// CDP timestamps are monotonic seconds: offsets are relative to the first request (the document).
function summarize(log) {
  const t0 = Math.min(...log.map((r) => r.t));
  const sum = (a) => a.reduce((s, r) => s + (r.bytes || 0), 0);
  const js = log.filter((r) => r.type === 'Script');
  const api = log.filter((r) => r.type === 'XHR' || r.type === 'Fetch');
  const dup = {};
  api.forEach((r) => { const k = `${r.method} ${strip(r.url)}`; dup[k] = (dup[k] || 0) + 1; });
  const at = (re) => { const r = api.find((x) => re.test(x.url)); return r ? { startMs: Math.round((r.t - t0) * 1000), ms: Math.round((r.end - r.t) * 1000), kb: +((r.bytes || 0) / 1024).toFixed(1) } : null; };
  return {
    requests: log.length, jsFiles: js.length, jsKB: Math.round(sum(js) / 1024), totalKB: Math.round(sum(log) / 1024),
    apiCalls: api.length, apiKB: Math.round(sum(api) / 1024),
    duplicates: Object.entries(dup).filter(([, n]) => n > 1),
    phases: {
      userMe: at(/\/user\/me/), memberships: at(/\/memberships\/me/), runtimeModules: at(/\/runtime\/modules/),
      homeWidgetsPref: at(/preferences\/home\.widgets/), homeWidgets: at(/\/home-widgets/), notifications: at(/\/notifications\/summary/),
      miraiStatus: at(/\/chat\/mirai\/status/), syncPull: at(/\/sync\/pull/),
    },
    api: api.map((r) => ({ u: `${r.method} ${strip(r.url)}`, startMs: Math.round((r.t - t0) * 1000), ms: Math.round((r.end - r.t) * 1000), kb: +((r.bytes || 0) / 1024).toFixed(1) })),
  };
}

// JS grouped by path prefix (assets/, shims/, module bundles...) to explain file counts.
function jsGroups(log) {
  const g = {};
  log.filter((r) => r.type === 'Script').forEach((r) => {
    const k = strip(r.url).split('/').slice(0, 3).join('/');
    g[k] = g[k] || { files: 0, kb: 0 }; g[k].files++; g[k].kb += (r.bytes || 0) / 1024;
  });
  return Object.entries(g).map(([k, v]) => [k, v.files, Math.round(v.kb)]).sort((a, b) => b[1] - a[1]).slice(0, 8);
}

const perf = (page) => page.evaluate(() => {
  const p = window.__perf;
  return { fcp: Math.round(p.fcp), lcp: Math.round(p.lcp), cls: +p.cls.toFixed(3), inpLab: Math.round(p.inp), tbt: p.lt.reduce((s, [, d]) => s + Math.max(0, d - 50), 0), longTasks: p.lt.length, maxLongTask: Math.max(0, ...p.lt.map((x) => x[1])) };
});
const metrics = async (cdp) => {
  await cdp.send('HeapProfiler.collectGarbage');
  const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
  return { heapMB: +(m.JSHeapUsedSize / 1048576).toFixed(1), nodes: m.Nodes, listeners: m.JSEventListeners, scriptSec: +m.ScriptDuration.toFixed(2), taskSec: +m.TaskDuration.toFixed(2) };
};

const browser = await chromium.launch({ args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const results = [];
try {
  if (!fs.existsSync(STATE)) {
    const s = await context(browser);
    await login(s.page);
    await s.ctx.storageState({ path: STATE });
    await s.ctx.close();
  }
  for (let i = 0; i < Number(runs); i++) {
    const s = await context(browser, STATE);
    const wall0 = Date.now();
    await s.page.goto(`${BASE}/app/`, { waitUntil: 'commit', timeout: 120000 });
    await s.page.locator('main h1').first().waitFor({ timeout: 180000 });
    const homeVisibleMs = await s.page.evaluate(() => Math.round(performance.now()));
    await s.page.locator('main input').first().waitFor({ timeout: 180000 });
    await s.page.waitForFunction(() => !document.querySelector('main .animate-pulse'), null, { timeout: 180000, polling: 100 });
    const homeUsableMs = await s.page.evaluate(() => Math.round(performance.now()));
    await s.page.waitForTimeout(6000); // let deferred work (sync/pull at 4 s, widgets) land
    const run = { run: i + 1, homeVisibleMs, homeUsableMs, wallMs: Date.now() - wall0, ...(await perf(s.page)), ...(await metrics(s.cdp)), websockets: s.sockets(), errors: s.errors, ...summarize(s.log), jsTop: jsGroups(s.log) };
    results.push(run);
    console.log(`${label} ${profile} #${run.run}: visible ${homeVisibleMs} ms, usable ${homeUsableMs} ms, LCP ${run.lcp}, TBT ${run.tbt}, req ${run.requests}, api ${run.apiCalls}, js ${run.jsKB} KB`);
    await s.ctx.close();
  }
} finally {
  await browser.close();
  fs.writeFileSync(path.join(OUT, `${label}-${profile}.json`), JSON.stringify(results, null, 2));
}
