#!/usr/bin/env node
// Stage 5: automated accessibility audit (axe-core, WCAG 2.0/2.1/2.2 A+AA rules) plus scripted manual checks (overflow, target size 24 px,
// keyboard focus visibility, names) of the Content Intelligence screens in the ISOLATED lab, at 1440/390/320 px, light and dark.
// AXE_PATH points to axe.min.js (kept outside the repo). Automated results do NOT prove WCAG conformance; see the report for the manual part.
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { connect, labEnv, run, sleep, startWorker, stopWorker } from './lab.mjs';

const env = process.env, guard = labEnv(env);
if (!guard.ok || !env.AXE_PATH) { console.error(guard.reason ?? 'AXE_PATH missing'); process.exit(2); }
const out = path.resolve('docs/audits/content-intelligence-stage5'); await mkdir(out, { recursive: true });
const ui = 'http://localhost:5188', lab = await connect(env);
const settings = Object.fromEntries((await readFile(env.CI_CONTENT_ENV_FILE, 'utf8')).split(/\r?\n/).filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const marker = `AXE${Math.floor(1000 + Math.random() * 8999)}K`, name = `A11Y_${marker}.png`;
const png = (await run('docker', ['run', '--rm', '--network', 'none', '--mount', `type=bind,source=${path.resolve('apps/content-worker')},target=/app,readonly`, '--workdir', '/app', '--entrypoint', 'python3', env.CI_CONTENT_WORKER_IMAGE, '-c',
  `import corpus,io,base64,random\nb=io.BytesIO();corpus.render('ETIQUETA\\nSerial ${marker}',48,random.Random(2)).save(b,'PNG');print(base64.b64encode(b.getvalue()).decode())`], { maxBuffer: 8_000_000 })).stdout.trim();
const results = [];
const manual = () => {
  const vis = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const small = [...document.querySelectorAll('button,[role=button],input:not([type=hidden]),select,[role=tab],[role=menuitem]')].filter(vis)
    .map(e => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width < 24 || r.height < 24)
    .map(({ e, r }) => `${e.tagName.toLowerCase()}[${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 30)}] ${Math.round(r.width)}x${Math.round(r.height)}`);
  const unnamed = [...document.querySelectorAll('button,[role=button],a[href],input:not([type=hidden]),select,textarea')].filter(vis).filter(e => !(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.textContent.trim() || e.labels?.length || e.title || e.placeholder)).map(e => e.outerHTML.slice(0, 80));
  return { overflowX: document.documentElement.scrollWidth > innerWidth + 1, smallTargets: small.slice(0, 15), smallCount: small.length, unnamed: unnamed.slice(0, 10) };
};
const focusWalk = async page => {
  const bad = []; let steps = 0;
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press('Tab'); steps++;
    const r = await page.evaluate(() => {
      const e = document.activeElement; if (!e || e === document.body) return null; const s = getComputedStyle(e);
      return { tag: e.tagName.toLowerCase(), label: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 25), visible: (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none' };
    });
    if (r && !r.visible) bad.push(`${r.tag}[${r.label}]`);
  }
  return { steps, noIndicator: [...new Set(bad)].slice(0, 8) };
};
async function audit(page, label) {
  await page.addScriptTag({ path: env.AXE_PATH });
  const axe = await page.evaluate(() => axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } }).then(r => ({
    violations: r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, count: v.nodes.length, sample: v.nodes.slice(0, 2).map(n => n.target.join(' ') + ' :: ' + (n.any[0]?.message ?? n.all[0]?.message ?? n.none[0]?.message ?? '').slice(0, 110)) })),
    passes: r.passes.length, incomplete: r.incomplete.map(i => i.id) })));
  const m = await page.evaluate(manual), f = await focusWalk(page);
  results.push({ label, axe, manual: m, focus: f });
  console.log(label, 'axe:', axe.violations.map(v => `${v.id}(${v.count})`).join(',') || 'none', '| overflowX', m.overflowX, '| small', m.smallCount, '| unnamed', m.unnamed.length, '| no-focus-ring', f.noIndicator.length);
}
let browser;
try {
  await lab.setPolicy({ profile: 'SMART', quality: 'balanced', automaticProcessing: true, historical: false, maxPending: 20 }); await startWorker(lab, env);
  const form = new FormData(); form.set('file', new Blob([Buffer.from(png, 'base64')], { type: 'image/png' }), name); form.set('moduleKey', 'runly.files'); form.set('entityType', 'AtlasFile'); form.set('shareWithCompany', 'false');
  const fileId = (await lab.request('/files/upload', { method: 'POST', body: form })).data.id;
  console.log('file state', (await lab.waitTerminal([fileId], 150))[fileId]);
  browser = await chromium.launch({ headless: true });
  for (const [w, h] of [[1440, 1000], [390, 844], [320, 700]]) for (const dark of [false, true]) {
    const tag = `${w}-${dark ? 'dark' : 'light'}`, context = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: dark ? 'dark' : 'light', hasTouch: w < 500 }), page = await context.newPage();
    if (dark) await context.addInitScript(() => localStorage.setItem('runly-theme', JSON.stringify({ state: { isDark: true }, version: 0 }))); // the app theme is a persisted store, not prefers-color-scheme
    await page.goto(`${ui}/app/login`, { waitUntil: 'domcontentloaded' }); await page.waitForLoadState('networkidle').catch(() => { }); await sleep(2500);
    await page.locator('#identifier').fill(settings.E2E_USER_EMAIL); await page.locator('#password').fill(settings.E2E_USER_PASSWORD);
    await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click();
    await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).waitFor({ state: 'hidden', timeout: 45000 });
    await page.getByText('Todas las aplicaciones', { exact: false }).waitFor({ timeout: 45000 });
    await page.goto(`${ui}/app/m/runly.core/settings`);
    await page.getByRole('heading', { name: /Procesamiento inteligente de archivos · Instancia/ }).waitFor({ timeout: 60000 }); await sleep(1500);
    await audit(page, `admin-${tag}`);
    await page.goto(`${ui}/app/m/runly.files/files?searchIn=ocr&q=${marker}`);
    await page.getByText(name, { exact: false }).first().waitFor({ timeout: 60000 }); await sleep(800);
    await audit(page, `files-search-${tag}`);
    await page.getByText(name, { exact: false }).first().dblclick({ force: true });
    await page.locator('[data-ocr-overlay]').first().waitFor({ timeout: 30000 }); await sleep(800);
    await audit(page, `viewer-${tag}`);
    await page.getByRole('button', { name: 'Texto reconocido', exact: true }).click().catch(() => { }); await sleep(600);
    await audit(page, `viewer-text-${tag}`);
    await context.close();
  }
} finally { await browser?.close(); await stopWorker(lab); await writeFile(path.join(out, 'a11y-audit.json'), JSON.stringify({ at: new Date().toISOString(), axe: '4.10.2', results }, null, 1)); }
