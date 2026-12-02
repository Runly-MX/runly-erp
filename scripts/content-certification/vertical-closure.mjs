#!/usr/bin/env node
// One joint acceptance run against an ALREADY running, reserved Content lab. Never starts/stops ERP services.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { docker, labEnv, run, sleep } from './lab.mjs';
import { verifyLabFidelity } from './lab-fidelity.mjs';

export const PLAN = {
  mode: 'prepared-not-executed',
  formats: ['JPEG', 'PNG', 'WebP', 'TIFF', 'PDF digital', 'PDF escaneado', 'PDF híbrido', 'DOCX', 'XLSX', 'PPTX', 'TXT', 'CSV', 'Markdown', 'JSON', 'XML', 'SVG'],
  realPhotos: 5,
  steps: ['preflight existing reserved lab and exact worker', 'upload all inputs with processing OFF', 'enable historical once', 'verify every stored page and reference', 'combined metadata/content and OCR search', 'browser photo/PDF viewer and text', 'delete only own fixtures and restore policies'],
  requirements: ['CI_CONTENT_* from certification runbook', 'CI_CONTENT_SHARED_APPROVED=1', 'CI_CONTENT_RUNNING_WORKER', 'CI_CONTENT_UI_URL (loopback)', 'CI_CONTENT_PHOTO_MANIFEST (private, five authorized originals + known terms)'],
};

export function validatePhotos(value, base) {
  assert.equal(value?.photos?.length, 5, 'Exactly five previously authorized photos are required');
  const photos = value.photos.map((p, i) => {
    assert.ok(typeof p.path === 'string' && p.path.length, `Photo ${i + 1}: missing path`);
    assert.match(p.mimeType ?? '', /^image\/(jpeg|png|webp|tiff)$/);
    assert.ok(Array.isArray(p.terms) && p.terms.length && p.terms.length <= 20);
    assert.ok(p.terms.every(t => typeof t === 'string' && t.trim().length >= 3 && t.length <= 100));
    return { path: path.resolve(base, p.path), mime: p.mimeType, terms: p.terms, kind: `real-photo-${i + 1}`, sources: ['ocr'] };
  });
  assert.equal(new Set(photos.map(p => p.path)).size, 5, 'Photos must be distinct originals');
  return photos;
}

const sha = data => createHash('sha256').update(data).digest('hex');
const parseEnv = text => Object.fromEntries(text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l && !l.startsWith('#') && l.includes('=')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const loopback = value => ['localhost', '127.0.0.1'].includes(new URL(value).hostname);

export async function execute(env = process.env) {
  const guard = labEnv(env);
  assert.ok(guard.ok, guard.reason);
  assert.equal(env.CI_CONTENT_SHARED_APPROVED, '1', 'Reserve the shared lab before running');
  assert.ok(env.CI_CONTENT_RUNNING_WORKER?.startsWith('runly-content-'), 'An existing content worker is required');
  assert.ok(env.CI_CONTENT_UI_URL && loopback(env.CI_CONTENT_UI_URL), 'Loopback UI is required');
  assert.ok(env.CI_CONTENT_PHOTO_MANIFEST, 'Private photo manifest is required; never substitute synthetic photos');
  assert.notEqual(env.CI_CONTENT_SKIP_FIDELITY, '1', 'Fidelity gates cannot be skipped');
  assert.notEqual(env.CI_CONTENT_ALLOW_DIRTY, '1', 'Commit verified changes before the joint run');
  const manifestPath = path.resolve(env.CI_CONTENT_PHOTO_MANIFEST);
  const photos = validatePhotos(JSON.parse(await readFile(manifestPath, 'utf8')), path.dirname(manifestPath));
  let photoBytes = 0;
  const hashes = new Set();
  for (const photo of photos) {
    const size = (await stat(photo.path)).size;
    assert.ok(size > 0 && size <= 10 * 1024 ** 2, 'Photo exceeds Files upload limits');
    photoBytes += size;
    photo.data = await readFile(photo.path);
    hashes.add(sha(photo.data));
  }
  assert.equal(hashes.size, 5, 'The five originals must have distinct contents');
  assert.ok(photoBytes <= 50 * 1024 ** 2);
  for (const name of [env.CI_CONTENT_API_CONTAINER, env.CI_CONTENT_DB_CONTAINER, env.CI_CONTENT_STORAGE_CONTAINER, env.CI_CONTENT_RUNNING_WORKER]) {
    assert.equal((await docker(['inspect', name, '--format', '{{.State.Running}}'])).trim(), 'true', 'Required shared service is stopped; do not start a new lab');
  }
  await verifyLabFidelity(env);
  const workerHash = (await docker(['exec', env.CI_CONTENT_RUNNING_WORKER, 'sha256sum', '/app/worker.py'])).split(/\s+/)[0];
  assert.equal(workerHash, sha(await readFile('apps/content-worker/worker.py')));
  const settings = parseEnv(await readFile(env.CI_CONTENT_ENV_FILE, 'utf8'));
  assert.ok(settings.E2E_USER_EMAIL?.endsWith('.example.test'), 'Synthetic lab account required');
  assert.ok(settings.SUPABASE_SERVICE_ROLE_KEY, 'Existing lab Storage cleanup credential is required');
  const stateFile = env.CI_CONTENT_BROWSER_STATE ?? '.artifacts/content-intelligence/stage2-erp/browser-state.json';
  const state = JSON.parse(await readFile(stateFile, 'utf8'));
  const local = state.origins[0].localStorage;
  const tokenRow = local.find(r => r.name === 'sb-localhost-auth-token');
  const company = local.find(r => r.name === 'runly-active-company').value;
  let session = JSON.parse(tokenRow.value);
  const refreshed = await fetch(`${env.CI_CONTENT_KONG_URL}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: settings.SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: session.refresh_token }), signal: AbortSignal.timeout(20000) });
  assert.ok(refreshed.ok, 'Lab session refresh failed');
  session = await refreshed.json(); tokenRow.value = JSON.stringify(session);
  await writeFile(stateFile, JSON.stringify(state));
  const request = async (route, options = {}) => {
    const response = await fetch(`${env.CI_CONTENT_API_URL}${route}`, { ...options, headers: { Authorization: `Bearer ${session.access_token}`, 'X-Runly-Company-Id': company, ...options.headers }, signal: AbortSignal.timeout(20000) });
    assert.ok(response.ok, `Lab API failed: ${options.method ?? 'GET'} ${route.split('?')[0]} (${response.status})`);
    return response.json();
  };
  const json = (body, method = 'POST') => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const sql = async query => (await docker(['exec', env.CI_CONTENT_DB_CONTAINER, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', env.CI_CONTENT_DB_NAME ?? 'postgres', '-At', '-c', query])).trim();
  const scopes = ['instance', 'company'];
  const original = await Promise.all(scopes.map(async s => (await request(`/content/admin/${s}`)).data));
  assert.ok(original[0].workers.some(w => w.connected && Number(w.capabilities?.protocol) >= 2), 'Existing worker must be connected');
  assert.ok(original.every(s => !s.backfill.some(b => ['running', 'paused'].includes(b.state) && b.kind === 'historical')), 'Another historical run must finish first');
  assert.equal(Number(await sql("SELECT count(*) FROM runly_content.job WHERE state IN ('pending','processing')")), 0, 'Shared queue must be idle');
  assert.equal(Number(await sql("SELECT count(*) FROM runly_content.backfill WHERE kind='historical' AND state IN ('running','paused')")), 0, 'Another historical scan must finish first');
  const setPolicy = async patch => { for (const [i, scope] of scopes.entries()) await request(`/content/admin/${scope}`, json({ ...original[i].config, ...patch }, 'PUT')); };
  const fixtureArgs = ['run', '--rm', '--pull', 'never', '--network', 'none', '--read-only', '--memory', '512m', '--cpus', '1', '--pids-limit', '64', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--log-opt', 'max-size=10m', '--log-opt', 'max-file=3', '--tmpfs', '/tmp:size=134217728,mode=1777,noexec,nosuid,nodev', '--label', 'project=runly', '--label', 'owner=content-format-closure', '--label', 'purpose=synthetic-inputs', '--label', `commit=${env.CI_CONTENT_EXPECTED_SHA ?? 'HEAD'}`, '--label', `expires=${new Date(Date.now() + 3600000).toISOString()}`, '--mount', `type=bind,source=${path.resolve('apps/content-worker')},target=/tests,readonly`, '--workdir', '/tests', '--env', 'PYTHONDONTWRITEBYTECODE=1', '--entrypoint', 'python3', env.CI_CONTENT_WORKER_IMAGE, 'verify_formats.py', '--emit-fixtures'];
  const fixtures = JSON.parse((await run('docker', fixtureArgs, { maxBuffer: 8 * 1024 ** 2, timeout: 30000 })).stdout).map(f => ({ ...f, data: Buffer.from(f.data, 'base64') }));
  const cases = [...fixtures, ...photos];
  const tag = `closure-${Date.now()}`;
  const uploaded = [], checks = [];
  const outDir = path.resolve('.artifacts/content-intelligence/format-closure');
  await mkdir(outDir, { recursive: true });
  let browser, historyStarted = false, failure;
  try {
    await setPolicy({ profile: 'OFF' });
    const fromDate = new Date().toISOString();
    for (const [i, c] of cases.entries()) {
      const extension = c.name ? path.extname(c.name) : { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/tiff': '.tiff' }[c.mime];
      const name = `${tag}-${i + 1}${extension}`;
      const form = new FormData();
      form.set('file', new Blob([c.data], { type: c.mime }), name);
      form.set('moduleKey', 'runly.files'); form.set('entityType', 'AtlasFile'); form.set('shareWithCompany', 'false');
      const asset = (await request('/files/upload', { method: 'POST', body: form })).data;
      assert.match(asset.id, /^[a-f0-9-]{36}$/i);
      assert.equal(asset.bucket, 'runly-files');
      assert.match(asset.objectKey, /^modules\/[a-z0-9/_-]+\.[a-z0-9]+$/i);
      uploaded.push({ id: asset.id, name, objectKey: asset.objectKey, case: c });
      assert.equal((await request(`/content/files/${asset.id}`)).data.state, 'disabled');
    }
    const toDate = new Date().toISOString();
    // The continuous "new" scanner may already exist: disable automatic intake so only the bounded historical scan claims these inputs.
    await setPolicy({ profile: 'SMART', paused: false, searchEnabled: true, historical: true, automaticProcessing: false, autoOcr: true, imageOcr: true, pdfOcr: true, digitalExtraction: true, allowedMimeTypes: [], schedule: { timeZone: 'America/Mexico_City', windows: [] }, quality: 'balanced', languages: ['spa', 'eng'], concurrency: 1, maxPending: 30, dailyProcessingSeconds: 3600 });
    await request('/content/admin/backfill', json({ action: 'start', filters: { mode: 'never', fromDate, toDate } }));
    historyStarted = true;
    const deadline = Date.now() + 600000;
    for (const item of uploaded) {
      let result;
      do {
        result = (await request(`/content/files/${item.id}`)).data;
        if (['done', 'partial', 'empty', 'failed', 'unsupported', 'cancelled'].includes(result.state)) break;
        assert.ok(Date.now() < deadline, 'Joint processing exceeded ten minutes');
        await sleep(1000);
      } while (true);
      assert.equal(result.state, 'done', `${item.case.kind}: terminal state`);
      // Load each unit: the API may omit coordinates above its initial word budget.
      const pages = [];
      for (const p of result.pages) pages.push((await request(`/content/files/${item.id}?unit=${p.unit}`)).data.pages.find(u => u.unit === p.unit));
      const text = pages.map(p => p.text).join('\n');
      for (const term of item.case.terms) assert.ok(text.includes(term), `${item.case.kind}: missing expected content`);
      for (const term of item.case.absent ?? []) assert.ok(!text.includes(term), `${item.case.kind}: invented embedded-image content`);
      assert.deepEqual(pages.map(p => p.source), item.case.sources);
      if (item.case.references) assert.deepEqual(pages.map(p => p.reference), item.case.references);
      checks.push({ format: item.case.kind, ok: true, seconds: Number(result.elapsedMs) / 1000, references: pages.map(p => p.reference) });
      const hits = (await request(`/content/search?q=${encodeURIComponent(item.case.terms.at(-1))}&searchIn=all`)).data;
      assert.ok(hits.some(hit => hit.id === item.id), `${item.case.kind}: content index miss`);
    }
    const common = (await request('/content/search?q=ALCANCEFORMATOS&searchIn=all')).data;
    assert.ok(uploaded.slice(0, 16).every(f => common.some(hit => hit.id === f.id)), 'One search must combine digital documents and OCR images');
    const ocr = (await request('/content/search?q=ALCANCEFORMATOS&searchIn=ocr')).data;
    assert.ok(uploaded.filter(f => f.case.sources.includes('ocr') && f.case.name).every(f => ocr.some(hit => hit.id === f.id)));
    let history;
    do {
      history = (await request('/content/admin/company')).data.backfill.find(b => b.kind === 'historical');
      if (history?.state === 'done') break;
      assert.ok(Date.now() < deadline, 'Historical discovery did not finish');
      await sleep(1000);
    } while (true);
    const ids = uploaded.map(f => `'${f.id}'`).join(',');
    assert.equal(Number(await sql(`SELECT count(*) FROM runly_content.job WHERE file_id IN (${ids}) AND priority>=40`)), uploaded.length, 'Every input must have been processed through history');
    const { chromium } = await import('playwright');
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    await page.goto(`${env.CI_CONTENT_UI_URL}/app/login`);
    await page.locator('#identifier').fill(settings.E2E_USER_EMAIL);
    await page.locator('#password').fill(settings.E2E_USER_PASSWORD);
    await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click();
    await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).waitFor({ state: 'hidden', timeout: 45000 });
    // Existing viewer acceptance, now in this same run; Office references are checked by the real API above.
    for (const item of uploaded.filter(f => ['PNG', 'PDF escaneado'].includes(f.case.kind) || f.case.kind.startsWith('real-photo-'))) {
      const term = item.case.terms.at(-1);
      await page.goto(`${env.CI_CONTENT_UI_URL}/app/m/runly.files/files?searchIn=ocr&q=${encodeURIComponent(term)}`);
      await page.getByText(item.name, { exact: false }).first().dblclick({ force: true, timeout: 60000 });
      await page.locator('rect[data-match="active"]').first().waitFor({ timeout: 30000 });
      await page.getByRole('button', { name: 'Texto reconocido', exact: true }).click();
      await page.getByRole('region', { name: 'Texto del archivo' }).waitFor({ timeout: 10000 });
      checks.push({ viewer: item.case.kind, ok: true });
    }
    checks.push({ combinedSearch: true, historical: true, api: true });
  } catch (error) { failure = error; }
  finally {
    const cleanupErrors = [];
    const clean = async (label, task) => { try { await task(); } catch { cleanupErrors.push(label); } };
    if (browser) await clean('browser close', () => browser.close());
    if (historyStarted) await clean('cancel own historical scan', () => request('/content/admin/backfill', json({ action: 'cancel' })));
    await clean('pause processing for cleanup', () => setPolicy({ profile: 'OFF' }));
    for (const item of uploaded) {
      await clean(`delete own input ${item.case.kind}`, async () => {
        await request(`/files/${item.id}`, { method: 'DELETE' });
        // Office deletion deliberately retains recovery objects. This reserved-lab fixture has no versions or editor session.
        // Remove only this run's disabled, unversioned Office upload; never relax production retention.
        if (['DOCX', 'XLSX', 'PPTX'].includes(item.case.kind)) {
          const rows = JSON.parse(await sql(`SELECT coalesce(json_agg(f),'[]') FROM (SELECT id,bucket,object_key FROM file_asset f WHERE id='${item.id}' AND NOT enabled AND original_name='${item.name}' AND module_key='runly.files' AND office_lock IS NULL AND NOT EXISTS(SELECT 1 FROM file_asset_version v WHERE v.file_id=f.id)) f`));
          assert.equal(rows.length, 1, 'Office fixture was edited or has recovery versions; preserve and report it');
          assert.equal(rows[0].bucket, 'runly-files');
        }
        // The product may retain Office objects or report a Storage delete failure only in its logs.
        // Independently clean and verify this run's exact uploaded key, even when the FileAsset row was removed.
        const response = await fetch(`${env.CI_CONTENT_KONG_URL}/storage/v1/object/runly-files`, { method: 'DELETE', headers: { Authorization: `Bearer ${settings.SUPABASE_SERVICE_ROLE_KEY}`, apikey: settings.SUPABASE_SERVICE_ROLE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: [item.objectKey] }), signal: AbortSignal.timeout(20000) });
        assert.ok(response.ok, 'Fixture Storage cleanup failed');
        if (['DOCX', 'XLSX', 'PPTX'].includes(item.case.kind)) await sql(`DELETE FROM file_asset WHERE id='${item.id}' AND NOT enabled AND office_lock IS NULL`);
        assert.equal(Number(await sql(`SELECT count(*) FROM file_asset WHERE id='${item.id}'`)), 0, 'Fixture row remains');
        assert.equal(Number(await sql(`SELECT count(*) FROM storage.objects WHERE bucket_id='runly-files' AND name='${item.objectKey}'`)), 0, 'Fixture Storage object remains');
      });
    }
    for (const [i, scope] of scopes.entries()) await clean(`restore ${scope} policy`, () => request(`/content/admin/${scope}`, json(original[i].config, 'PUT')));
    // Private evidence contains only labels and counters, never photo text or original paths.
    await writeFile(path.join(outDir, 'joint-result.json'), JSON.stringify({ mode: 'real-api-and-browser', ok: !failure && !cleanupErrors.length, checks, uploadedBytes: cases.reduce((n, c) => n + c.data.length, 0), cleanupErrors, remainingOwnedIds: cleanupErrors.length ? uploaded.map(f => f.id) : [], failure: failure ? 'Acceptance failed; inspect the local assertion without publishing private input' : null }, null, 2));
    if (cleanupErrors.length) throw Error(`Cleanup incomplete: ${cleanupErrors.join(', ')}. See private joint-result.json`);
  }
  if (failure) throw failure;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.includes('--run')) await execute();
  else console.log(JSON.stringify(PLAN, null, 2));
}
