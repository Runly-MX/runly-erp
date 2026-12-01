#!/usr/bin/env node
// Stage 5.1: real-browser isolation of recognized text in the ISOLATED lab (Chromium + the Vite dev server of the working tree).
// A synthetic user belongs to two companies (A with the lab files, B). The content response is HELD inside the browser while the
// context changes, then released late; the page must never show text from the previous context.
//   S1 company switch with the content request in flight   S2 sign-out with the request in flight
//   S3 quick switch between two files                      S4 access revoked while the viewer stays open
// Nothing is faked in the application: the hold is a network delay on the real API response.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { chromium } from 'playwright';
import { connect, docker, labEnv, run, sleep, startWorker, stopWorker } from './lab.mjs';

const env = process.env, guard = labEnv(env);
if (!guard.ok) { console.error(guard.reason); process.exit(2); }
const out = path.resolve('docs/audits/content-intelligence-stage51'), shots = path.join(out, 'browser'); await mkdir(shots, { recursive: true });
const ui = env.CI_CONTENT_UI_URL ?? 'http://localhost:5188', kong = env.CI_CONTENT_KONG_URL, api = env.CI_CONTENT_API_URL;
const checks = [], check = (name, ok, detail = '') => { checks.push({ name, ok: Boolean(ok), detail: String(detail) }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };
const psql = async sql => (await docker(['exec', env.CI_CONTENT_DB_CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-Atq', '-c', sql])).trim();
const settings = Object.fromEntries((await readFile(env.CI_CONTENT_ENV_FILE, 'utf8')).split(/\r?\n/).filter(l => l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const lab = await connect(env), tag = randomBytes(3).toString('hex'), password = `Bi-${randomBytes(9).toString('base64url')}`;
const companyA = await psql("SELECT id FROM company WHERE slug='laboratorio-de-archivos'"), nameA = await psql("SELECT name FROM company WHERE slug='laboratorio-de-archivos'");
const nameB = `bi company B ${tag}`, created = { users: [], company: null };
const mark = () => `HT${[0, 0, 0, 0].map(() => '23459'[Math.floor(Math.random() * 5)]).join('')}KX`; // no Q/Z/I/O/0/1/6/7/8: OCR-ambiguous glyphs would make a miss look like a defect // no I/1/O/0: OCR-ambiguous glyphs would make a miss look like a defect
const MA = mark(), MA2 = mark(), MB = mark();

const authAdmin = (route, body, method = 'POST') => fetch(`${kong}/auth/v1/admin/${route}`, { method, headers: { apikey: settings.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${settings.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const png = async text => Buffer.from((await run('docker', ['run', '--rm', '--network', 'none', '--mount', `type=bind,source=${path.resolve('apps/content-worker')},target=/app,readonly`, '--workdir', '/app', '--entrypoint', 'python3', env.CI_CONTENT_WORKER_IMAGE, '-c',
  `import corpus,io,base64,random\nb=io.BytesIO();corpus.render(${JSON.stringify(text)},46,random.Random(9)).save(b,'PNG');print(base64.b64encode(b.getvalue()).decode())`], { maxBuffer: 8_000_000 })).stdout.trim(), 'base64');
const until = async (pred, seconds = 120, step = 500) => { for (let t = 0; t < seconds * 1000; t += step) { const v = await pred(); if (v) return v; await sleep(step); } return null; };

let user, browser;
async function userCall(route, options = {}) {
  const r = await fetch(`${api}${route}`, { ...options, headers: { Authorization: `Bearer ${user.token}`, 'X-Runly-Company-Id': options.company ?? companyA, ...options.headers } });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
async function uploadAs(company, bytes, name) {
  const f = new FormData(); f.set('file', new Blob([bytes], { type: 'image/png' }), name); f.set('moduleKey', 'runly.files'); f.set('entityType', 'AtlasFile'); f.set('shareWithCompany', 'true');
  return (await userCall('/files/upload', { method: 'POST', body: f, company })).data.data.id;
}
async function openSession(label) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(String(e).slice(0, 160)));
  await page.goto(`${ui}/app/login`, { waitUntil: 'domcontentloaded' }); await page.waitForLoadState('networkidle').catch(() => { }); await sleep(2000);
  await page.locator('#identifier').fill(user.email); await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click();
  await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).waitFor({ state: 'hidden', timeout: 45000 });
  await page.getByText('Todas las aplicaciones', { exact: false }).waitFor({ timeout: 45000 });
  return { context, page, errors, label };
}
// Holds every /content/files/<id> response until release() is called; the real response is fetched first, so it is genuinely "late".
async function holdContent(page) {
  let release; const gate = new Promise(r => { release = r; }); let held = 0; let armed = true;
  await page.route(/\/content\/files\/[0-9a-f-]{36}(\?.*)?$/, async route => {
    if (!armed || route.request().method() !== 'GET') return route.continue();
    held += 1; const response = await route.fetch().catch(() => null); await gate;
    if (response) await route.fulfill({ response }).catch(() => { }); else await route.abort().catch(() => { });
  });
  return { release: () => release(), held: () => held, disarm: () => { armed = false; } };
}
const bodyText = page => page.evaluate(() => document.body.innerText);
const openFile = async (page, name) => { await page.goto(`${ui}/app/m/runly.files/files?searchIn=ocr&q=${encodeURIComponent(name.split('_')[0])}`); const row = page.getByText(name, { exact: false }).first(); await row.waitFor({ timeout: 60000 }).catch(async e => { await page.screenshot({ path: path.join(shots, `fail-open-${Date.now()}.png`) }); console.log('DEBUG url', page.url(), 'company', await page.locator('button[title]').first().getAttribute('title').catch(() => '?'), 'body', (await bodyText(page)).slice(0, 300).replace(/\s+/g, ' ')); throw e; }); await row.dblclick({ force: true }); };
const showText = async page => { await page.getByRole('button', { name: 'Texto reconocido', exact: true }).click().catch(() => { }); await sleep(500); };

try {
  await lab.setPolicy({ profile: 'SMART', quality: 'balanced', automaticProcessing: true, historical: false, maxPending: 30 });
  await psql("INSERT INTO role(key,name,system,updated_at) SELECT 'bi.member','bi member',false,now() WHERE NOT EXISTS (SELECT 1 FROM role WHERE key='bi.member')");
  await psql("INSERT INTO role_permission(role_id,permission_id) SELECT r.id,p.id FROM role r, permission p WHERE r.key='bi.member' AND p.key IN ('files.assets.read','files.assets.create','files.assets.update','files.access') AND NOT EXISTS (SELECT 1 FROM role_permission x WHERE x.role_id=r.id AND x.permission_id=p.id)");
  created.company = await psql(`INSERT INTO company(name,slug,updated_at) VALUES ('${nameB}','bi-b-${tag}',now()) RETURNING id`);
  const email = `bi-user-${tag}@content.example.test`, auth = await (await authAdmin('users', { email, password, email_confirm: true })).json();
  created.users.push(auth.id);
  const profile = await psql(`INSERT INTO user_profile(auth_user_id,display_name,email,username,updated_at) VALUES ('${auth.id}','Birowser Prueba','${email}','bi-user-${tag}',now()) RETURNING id`);
  const memberA = await psql(`INSERT INTO membership(company_id,user_id,role_id,updated_at) VALUES ('${companyA}','${profile}',(SELECT id FROM role WHERE key='bi.member'),now()) RETURNING id`);
  await psql(`INSERT INTO membership(company_id,user_id,role_id,updated_at) VALUES ('${created.company}','${profile}',(SELECT id FROM role WHERE key='bi.member'),now())`);
  const token = await (await fetch(`${kong}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: settings.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) })).json();
  user = { email, token: token.access_token };
  await psql(`INSERT INTO runly_content.policy(scope,config) SELECT '${created.company}', config FROM runly_content.policy WHERE scope='${companyA}' ON CONFLICT (scope) DO NOTHING`);
  await startWorker(lab, env);
  await until(async () => { const [g, age] = (await psql("SELECT capabilities->>'governor'||':'||extract(epoch FROM now()-heartbeat_at)::int FROM runly_content.worker ORDER BY heartbeat_at DESC LIMIT 1")).split(':'); return g === 'ready' && Number(age) <= 5 && 'ready'; }, 60, 1000);
  const nameFA = `${MA}_empresa_A.png`, nameFA2 = `${MA2}_empresa_A2.png`, nameFB = `${MB}_empresa_B.png`;
  const [fa, fa2, fb] = [await uploadAs(companyA, await png(`EMPRESA A\nSerial ${MA}`), nameFA), await uploadAs(companyA, await png(`EMPRESA A2\nSerial ${MA2}`), nameFA2), await uploadAs(created.company, await png(`EMPRESA B\nSerial ${MB}`), nameFB)];
  await sleep(4000); // a file is queued by the database only when a ready worker heartbeat exists; ask for the rest like a user would
  for (const [id, c] of [[fa, companyA], [fa2, companyA], [fb, created.company]]) if (Number(await psql(`SELECT count(*) FROM runly_content.job WHERE file_id='${id}'`)) === 0) await userCall(`/content/files/${id}/process`, { method: 'POST', company: c, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quality: 'balanced', reprocess: true }) });
  const done = await until(async () => { const s = await Promise.all([[fa, companyA], [fa2, companyA], [fb, created.company]].map(async ([id, c]) => (await userCall(`/content/files/${id}`, { company: c })).data?.data?.state)); return s.every(x => x === 'done') && 'done'; }, 240);
  check('setup: one user in two companies; text recognized for A, A2 and B', done === 'done');
  browser = await chromium.launch({ headless: true });

  // S1: switch company while the OCR response of company A is still in flight.
  {
    const s = await openSession('S1'), hold = await holdContent(s.page);
    await openFile(s.page, nameFA); await until(async () => hold.held() > 0 && 'held', 30, 200);
    check('S1. the content response of company A is in flight (held by the test)', hold.held() > 0, `held=${hold.held()}`);
    await s.page.keyboard.press('Escape'); await sleep(600); // the viewer is a modal: the user closes it, the request stays in flight
    await s.page.locator(`button[title="${nameA}"]`).first().click(); await s.page.getByRole('menuitem', { name: nameB }).click({ timeout: 15000 });
    await s.page.waitForFunction(name => document.querySelector(`button[title="${name}"]`), nameB, { timeout: 30000 });
    hold.release(); await sleep(4000);
    const text = await bodyText(s.page);
    check('S1. after the switch and the late response, nothing from company A is on screen (text, marker, file name)', !text.includes(MA) && !text.includes(nameFA), `url=${new URL(s.page.url()).pathname}`);
    check('S1. the active context is company B', await s.page.locator(`button[title="${nameB}"]`).count() > 0);
    check('S1. no uncaught page errors', s.errors.length === 0, s.errors.join(' | '));
    await s.page.screenshot({ path: path.join(shots, 's1-after-switch.png') }); await s.context.close();
  }

  // S2: sign out while the response is in flight.
  {
    const s = await openSession('S2'), hold = await holdContent(s.page);
    await openFile(s.page, nameFA); await until(async () => hold.held() > 0 && 'held', 30, 200);
    await s.page.keyboard.press('Escape'); await sleep(600);
    await s.page.locator('button.pl-1[aria-haspopup]').first().click(); await s.page.getByRole('menuitem', { name: 'Cerrar sesión' }).click({ timeout: 15000 });
    await s.page.locator('#identifier').waitFor({ timeout: 30000 });
    hold.release(); await sleep(4000);
    const text = await bodyText(s.page), stored = await s.page.evaluate(() => Object.keys(localStorage).filter(k => /auth-token/.test(k) && localStorage.getItem(k)).length);
    check('S2. after sign-out and the late response the login screen shows no recognized text or file name', !text.includes(MA) && !text.includes(nameFA));
    check('S2. no session token is left in the browser storage', stored === 0, `tokens=${stored}`);
    check('S2. no uncaught page errors', s.errors.length === 0, s.errors.join(' | '));
    await s.page.screenshot({ path: path.join(shots, 's2-after-logout.png') }); await s.context.close();
  }

  // S3: open file 1 (response held), switch to file 2, release the old response late: file 2 must stay on screen.
  {
    const s = await openSession('S3'), hold = await holdContent(s.page);
    await openFile(s.page, nameFA); await until(async () => hold.held() > 0 && 'held', 30, 200);
    await s.page.keyboard.press('Escape'); await sleep(500);
    hold.disarm(); await openFile(s.page, nameFA2); await s.page.locator('[data-ocr-overlay]').first().waitFor({ timeout: 30000 }); await showText(s.page);
    hold.release(); await sleep(3000);
    const text = await bodyText(s.page);
    check('S3. the viewer shows the second file and its text', text.includes(MA2), `marker2=${text.includes(MA2)}`);
    check('S3. the late response of the first file does not replace it', !text.includes(MA), `marker1=${text.includes(MA)}`);
    check('S3. no uncaught page errors', s.errors.length === 0, s.errors.join(' | '));
    await s.page.screenshot({ path: path.join(shots, 's3-fast-switch.png') }); await s.context.close();
  }

  // S4: the viewer stays open while the user's access is revoked; the next revalidation must hide the text.
  {
    const s = await openSession('S4');
    await openFile(s.page, nameFA); await s.page.locator('[data-ocr-overlay]').first().waitFor({ timeout: 30000 }); await showText(s.page);
    check('S4. before the revocation the recognized text is visible', (await bodyText(s.page)).includes(MA));
    await psql(`UPDATE membership SET enabled=false WHERE id='${memberA}'`);
    const hidden = await until(async () => { await s.page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); }); return !(await bodyText(s.page)).includes(MA) && 'hidden'; }, 45, 1500);
    check('S4. access revoked while the viewer is open: the text disappears at the next revalidation (<= 45 s)', hidden === 'hidden');
    check('S4. the browser holds no cached copy of the text outside the page (service worker / storage)', await s.page.evaluate(async (m) => { const stores = [JSON.stringify(Object.entries(localStorage)), JSON.stringify(Object.entries(sessionStorage))]; const caches_ = 'caches' in self ? await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => r.url).join(' '))) : []; return ![...stores, ...caches_].some(t => t.includes(m)); }, MA));
    await s.page.screenshot({ path: path.join(shots, 's4-after-revocation.png') }); await s.context.close();
  }
} finally {
  await browser?.close(); await stopWorker(lab); await lab.restore();
  for (const id of created.users) await authAdmin(`users/${id}`, null, 'DELETE').catch(() => { });
  await psql(`DELETE FROM user_profile WHERE email LIKE 'bi-user-${tag}@content.example.test'`).catch(() => { });
  if (created.company) { await psql(`DELETE FROM runly_content.policy WHERE scope='${created.company}'`).catch(() => { }); await psql(`DELETE FROM company WHERE id='${created.company}'`).catch(() => { }); }
  const failed = checks.filter(c => !c.ok);
  await writeFile(path.join(out, 'vertical-browser-isolation.json'), JSON.stringify({ at: new Date().toISOString(), ui, passed: checks.length - failed.length, total: checks.length, checks }, null, 2));
  console.log(`\n${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length) process.exitCode = 1;
}
